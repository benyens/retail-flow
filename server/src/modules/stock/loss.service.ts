import type { PrismaClient, StockLossReason } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDayStart, nextDay } from "../reports/report.service.js";

export class LossNotFoundError extends Error {
  readonly statusCode = 404;
}
export class LossConflictError extends Error {
  readonly statusCode = 409;
}

export const REASON_LABEL: Record<StockLossReason, string> = {
  EXPIRED: "Vencido", DAMAGED: "Dañado o roto", THEFT: "Robo o pérdida", INTERNAL_USE: "Consumo interno", OTHER: "Otro",
};
const label = (v: { name: string; product: { name: string } }) => (v.name && v.name !== "Única" && v.name !== v.product.name ? `${v.product.name} · ${v.name}` : v.product.name);
const qty = (n: number) => n.toLocaleString("es-CL", { maximumFractionDigits: 3 });

export interface LossInput {
  branchId: string;
  reason: StockLossReason;
  notes?: string;
  lines: { variantId: string; quantity: number }[];
}

/**
 * Mermas: bajan el stock (sin dejarlo negativo, con `updateMany … quantity >= q` como las
 * ventas), dejan un movimiento ADJUSTMENT `StockLoss` y una fila por producto con el costo de ese
 * momento. Anular devuelve el stock con otro movimiento y saca la merma del reporte.
 */
export class LossService {
  constructor(private readonly prisma: PrismaClient) {}

  async register(input: LossInput, actorId: string) {
    const ids = input.lines.map((l) => l.variantId);
    if (new Set(ids).size !== ids.length) throw new LossConflictError("Hay un producto repetido: junta las cantidades en una sola línea");
    return this.prisma.$transaction(async (tx) => {
      const variants = await tx.variant.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, lastPurchaseCost: true, product: { select: { name: true } } } });
      const byId = new Map(variants.map((v) => [v.id, v]));
      const movementLines: { variantId: string; quantity: number; previousStock: number; newStock: number }[] = [];
      for (const line of input.lines) {
        const v = byId.get(line.variantId);
        if (!v) throw new LossNotFoundError("Producto no encontrado");
        const taken = await tx.stock.updateMany({
          where: { branchId: input.branchId, variantId: line.variantId, quantity: { gte: line.quantity } },
          data: { quantity: { decrement: line.quantity } },
        });
        if (taken.count === 0) {
          const stock = await tx.stock.findUnique({ where: { branchId_variantId: { branchId: input.branchId, variantId: line.variantId } } });
          throw new LossConflictError(`De ${label(v)} hay ${qty(Number(stock?.quantity ?? 0))} en el local: no se pueden dar de baja ${qty(line.quantity)}`);
        }
        const after = await tx.stock.findUniqueOrThrow({ where: { branchId_variantId: { branchId: input.branchId, variantId: line.variantId } } });
        movementLines.push({ variantId: line.variantId, quantity: -line.quantity, previousStock: Number(after.quantity) + line.quantity, newStock: Number(after.quantity) });
      }
      const notes = input.notes?.trim() || null;
      const movement = await tx.inventoryMovement.create({
        data: {
          branchId: input.branchId, type: "ADJUSTMENT", referenceType: "StockLoss", createdBy: actorId,
          notes: `Merma: ${REASON_LABEL[input.reason]}${notes ? ` (${notes})` : ""}`,
          lines: { create: movementLines },
        },
      });
      await tx.stockLoss.createMany({
        data: input.lines.map((l) => ({
          branchId: input.branchId, variantId: l.variantId, quantity: l.quantity, reason: input.reason,
          unitCost: byId.get(l.variantId)!.lastPurchaseCost, notes, movementId: movement.id, createdBy: actorId,
        })),
      });
      await AuditService.log(tx, {
        userId: actorId, action: "REGISTER_STOCK_LOSS", entityType: "InventoryMovement", entityId: movement.id,
        afterData: { branchId: input.branchId, reason: input.reason, notes, lines: input.lines },
      });
      return { movementId: movement.id, count: input.lines.length };
    });
  }

  /** Anula una merma registrada por error: devuelve el stock y queda fuera del reporte. */
  async void(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const loss = await tx.stockLoss.findUnique({ where: { id }, include: { variant: { select: { name: true, product: { select: { name: true } } } } } });
      if (!loss) throw new LossNotFoundError("Merma no encontrada");
      if (loss.lotId) throw new LossConflictError("Esta baja viene de Vencimientos: corrígela ajustando el lote o con un ajuste de stock");
      const marked = await tx.stockLoss.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedBy: actorId } });
      if (marked.count === 0) throw new LossConflictError("Esta merma ya estaba anulada");
      const q = Number(loss.quantity);
      const after = await tx.stock.update({
        where: { branchId_variantId: { branchId: loss.branchId, variantId: loss.variantId } },
        data: { quantity: { increment: q } },
      });
      await tx.inventoryMovement.create({
        data: {
          branchId: loss.branchId, type: "ADJUSTMENT", referenceId: id, referenceType: "StockLossVoid", createdBy: actorId,
          notes: `Anula merma de ${label(loss.variant)}`,
          lines: { create: [{ variantId: loss.variantId, quantity: q, previousStock: Number(after.quantity) - q, newStock: Number(after.quantity) }] },
        },
      });
      await AuditService.log(tx, {
        userId: actorId, action: "VOID_STOCK_LOSS", entityType: "StockLoss", entityId: id,
        beforeData: { voided: false }, afterData: { voided: true, quantity: q, stock: Number(after.quantity) },
      });
      return { id, stock: Number(after.quantity) };
    });
  }

  /** Mermas del período (días en horario de Chile) de los locales pedidos: totales, por motivo, por producto y detalle. */
  async report(branchIds: string[], from: string, to: string, reason?: StockLossReason) {
    const rows = await this.prisma.stockLoss.findMany({
      where: { branchId: { in: branchIds }, createdAt: { gte: chileDayStart(from), lt: chileDayStart(nextDay(to)) }, ...(reason ? { reason } : {}) },
      include: { branch: { select: { name: true } }, variant: { select: { sku: true, name: true, product: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
    });
    const users = new Map((await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.flatMap((r) => [r.createdBy, r.voidedBy ?? ""]))] } }, select: { id: true, name: true },
    })).map((u) => [u.id, u.name]));
    const items = rows.map((r) => {
      const quantity = Number(r.quantity), unitCost = r.unitCost == null ? null : Number(r.unitCost);
      return {
        id: r.id, branchId: r.branchId, branchName: r.branch.name, variantId: r.variantId, sku: r.variant.sku, productName: label(r.variant),
        quantity, reason: r.reason, unitCost, value: unitCost == null ? null : Math.round(quantity * unitCost),
        notes: r.notes ?? undefined, fromLot: !!r.lotId, createdAt: r.createdAt.toISOString(), createdByName: users.get(r.createdBy) ?? "",
        voidedAt: r.voidedAt?.toISOString(), voidedByName: r.voidedBy ? users.get(r.voidedBy) ?? "" : undefined,
      };
    });
    const active = items.filter((i) => !i.voidedAt);
    const sum = (list: typeof active) => ({
      count: list.length,
      units: Math.round(list.reduce((t, i) => t + i.quantity, 0) * 1000) / 1000,
      value: list.reduce((t, i) => t + (i.value ?? 0), 0),
      withoutCost: list.filter((i) => i.value == null).length,
    });
    const byReason = (Object.keys(REASON_LABEL) as StockLossReason[])
      .map((r) => ({ reason: r, ...sum(active.filter((i) => i.reason === r)) }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.value - a.value);
    const products = new Map<string, { variantId: string; productName: string; sku: string; units: number; value: number }>();
    for (const i of active) {
      const p = products.get(i.variantId) ?? { variantId: i.variantId, productName: i.productName, sku: i.sku, units: 0, value: 0 };
      p.units = Math.round((p.units + i.quantity) * 1000) / 1000; p.value += i.value ?? 0;
      products.set(i.variantId, p);
    }
    return {
      from, to, totals: sum(active), byReason,
      byProduct: [...products.values()].sort((a, b) => b.value - a.value || b.units - a.units).slice(0, 15),
      items: items.slice(0, 500),
    };
  }
}
