import type { Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay } from "../reports/report.service.js";

export class LotNotFoundError extends Error {
  readonly statusCode = 404;
  constructor() { super("El lote no existe"); }
}
export class LotConflictError extends Error {
  readonly statusCode = 409;
}

export type LotStatus = "review" | "expired" | "open" | "all";

const DAY = 86_400_000;
const CLOSED = "El lote ya está cerrado (dado de baja o sin aviso)";
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const atDay = (day: string) => new Date(`${day}T00:00:00Z`);
const label = (v: { name: string; product: { name: string } }) => (v.name && v.name !== "Única" ? `${v.product.name} · ${v.name}` : v.product.name);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

const include = {
  variant: { select: { name: true, sku: true, barcode: true, lastPurchaseCost: true, product: { select: { name: true } } } },
  branch: { select: { name: true } },
  purchaseInvoice: { select: { invoiceNumber: true, supplier: { select: { name: true } } } },
} satisfies Prisma.StockLotInclude;

/**
 * Lotes con vencimiento. No se descuentan en cada venta: lo que queda de cada lote se estima
 * repartiendo el stock actual del local entre los lotes del producto, empezando por el más
 * nuevo (lo que entró primero se vendió primero). Un lote anotado o ajustado a mano cuenta
 * como recién revisado (`checkedAt`): se cree lo que dijo la persona. Lo que el stock no
 * alcanza a cubrir se da por vendido.
 */
export class LotService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * `review`: con stock estimado, vencidos o que vencen en `days` días. `expired`: solo vencidos.
   * `open`: todos los abiertos con stock estimado. `all`: abiertos aunque se den por vendidos.
   */
  async list(branchIds: string[], status: LotStatus = "review", days = 30) {
    const lots = await this.prisma.stockLot.findMany({
      where: { branchId: { in: branchIds }, closedAt: null }, include, orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }], take: 5000,
    });
    if (!lots.length) return [];
    const stocks = await this.prisma.stock.findMany({
      where: { branchId: { in: [...new Set(lots.map((l) => l.branchId))] }, variantId: { in: [...new Set(lots.map((l) => l.variantId))] } },
      select: { branchId: true, variantId: true, quantity: true },
    });
    const stockOf = new Map(stocks.map((s) => [`${s.branchId}|${s.variantId}`, Math.max(0, Number(s.quantity))]));
    const groups = new Map<string, typeof lots>();
    for (const l of lots) {
      const key = `${l.branchId}|${l.variantId}`;
      groups.set(key, [...(groups.get(key) ?? []), l]);
    }
    const remaining = new Map<string, number>();
    for (const [key, group] of groups) {
      let left = stockOf.get(key) ?? 0;
      const seen = (l: (typeof group)[number]) => (l.checkedAt ?? l.createdAt).getTime();
      const newestFirst = [...group].sort((a, b) => seen(b) - seen(a) || b.expiryDate.getTime() - a.expiryDate.getTime());
      for (const l of newestFirst) {
        const r = round3(Math.min(Number(l.quantity), left));
        remaining.set(l.id, r);
        left = round3(left - r);
      }
    }
    const today = atDay(chileDay(new Date())).getTime();
    const rows = lots.map((l) => {
      const estimated = remaining.get(l.id) ?? 0;
      const cost = l.variant.lastPurchaseCost == null ? null : Number(l.variant.lastPurchaseCost);
      return {
        id: l.id, branchId: l.branchId, branchName: l.branch.name, variantId: l.variantId, name: label(l.variant),
        sku: l.variant.sku, barcode: l.variant.barcode ?? undefined,
        expiryDate: ymd(l.expiryDate), daysLeft: Math.round((l.expiryDate.getTime() - today) / DAY),
        receivedQuantity: Number(l.receivedQuantity), quantity: Number(l.quantity), estimatedRemaining: estimated,
        stock: stockOf.get(`${l.branchId}|${l.variantId}`) ?? 0,
        unitCost: cost ?? undefined, valueAtRisk: cost == null ? undefined : Math.round(estimated * cost),
        source: l.purchaseInvoiceId ? ("PURCHASE" as const) : ("MANUAL" as const),
        invoiceNumber: l.purchaseInvoice?.invoiceNumber, supplierName: l.purchaseInvoice?.supplier.name,
        notes: l.notes ?? undefined, createdAt: l.createdAt.toISOString(),
      };
    });
    if (status === "all") return rows;
    return rows.filter((r) => r.estimatedRemaining > 0 && (status === "open" || (status === "expired" ? r.daysLeft < 0 : r.daysLeft <= days)));
  }

  /** Para Inicio: vencidos y por vencer en `days` días, con lo que valen a costo. */
  async summary(branchIds: string[], days = 7) {
    const rows = await this.list(branchIds, "review", days);
    return {
      expired: rows.filter((r) => r.daysLeft < 0).length,
      soon: rows.filter((r) => r.daysLeft >= 0).length,
      value: rows.reduce((s, r) => s + (r.valueAtRisk ?? 0), 0),
    };
  }

  async create(input: { branchId: string; variantId: string; expiryDate: string; quantity: number; notes?: string }, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const variant = await tx.variant.findUnique({ where: { id: input.variantId }, select: { id: true } });
      if (!variant) throw new LotConflictError("El producto no existe");
      const lot = await tx.stockLot.create({
        data: {
          branchId: input.branchId, variantId: input.variantId, expiryDate: atDay(input.expiryDate),
          receivedQuantity: input.quantity, quantity: input.quantity, notes: input.notes?.trim() || null, checkedAt: new Date(), createdBy: actorId,
        },
      });
      await AuditService.log(tx, { userId: actorId, action: "CREATE_STOCK_LOT", entityType: "StockLot", entityId: lot.id, afterData: { ...input } });
      return { id: lot.id };
    });
  }

  /** Saca del stock unidades vencidas o dañadas de un lote (merma). */
  async writeOff(id: string, input: { quantity: number; notes?: string }, actorId: string) {
    const q = input.quantity;
    return this.prisma.$transaction(async (tx) => {
      const lot = await tx.stockLot.findUnique({ where: { id }, include });
      if (!lot) throw new LotNotFoundError();
      if (lot.closedAt) throw new LotConflictError(CLOSED);
      // Condicional en el mismo UPDATE: dos bajas a la vez no dejan el lote bajo cero.
      const taken = await tx.$executeRaw`
        UPDATE stock_lots SET quantity = quantity - ${q} WHERE id = ${id} AND "closedAt" IS NULL AND quantity >= ${q}`;
      if (taken === 0) {
        const now = await tx.stockLot.findUniqueOrThrow({ where: { id } });
        throw new LotConflictError(now.closedAt ? CLOSED : `Del lote quedan como máximo ${Number(now.quantity)} unidades`);
      }
      const where = { branchId_variantId: { branchId: lot.branchId, variantId: lot.variantId } };
      const result = await tx.stock.updateMany({
        where: { branchId: lot.branchId, variantId: lot.variantId, quantity: { gte: q } }, data: { quantity: { decrement: q } },
      });
      if (result.count === 0) {
        const stock = await tx.stock.findUnique({ where });
        throw new LotConflictError(`En el local hay ${Number(stock?.quantity ?? 0)} de ${label(lot.variant)}: no se pueden dar de baja ${q}`);
      }
      const after = await tx.stock.findUniqueOrThrow({ where });
      const movement = await tx.inventoryMovement.create({
        data: {
          branchId: lot.branchId, type: "ADJUSTMENT", referenceId: id, referenceType: "StockLot", createdBy: actorId,
          notes: `Baja de lote que vence el ${ymd(lot.expiryDate)}${input.notes?.trim() ? `: ${input.notes.trim()}` : ""}`,
          lines: { create: [{ variantId: lot.variantId, quantity: -q, previousStock: Number(after.quantity) + q, newStock: Number(after.quantity) }] },
        },
      });
      // También queda como merma (vencido) para el reporte de pérdidas, con el costo de hoy.
      const cost = await tx.variant.findUnique({ where: { id: lot.variantId }, select: { lastPurchaseCost: true } });
      await tx.stockLoss.create({
        data: {
          branchId: lot.branchId, variantId: lot.variantId, quantity: q, reason: "EXPIRED", unitCost: cost?.lastPurchaseCost ?? null,
          notes: `Lote que vencía el ${ymd(lot.expiryDate)}${input.notes?.trim() ? `: ${input.notes.trim()}` : ""}`,
          movementId: movement.id, lotId: id, createdBy: actorId,
        },
      });
      const closed = await tx.stockLot.updateMany({ where: { id, quantity: { lte: 0 } }, data: { closedAt: new Date(), closedReason: "WRITTEN_OFF" } });
      const updated = await tx.stockLot.findUniqueOrThrow({ where: { id } });
      await AuditService.log(tx, {
        userId: actorId, action: "WRITE_OFF_STOCK_LOT", entityType: "StockLot", entityId: id,
        beforeData: { quantity: Number(updated.quantity) + q, stock: Number(after.quantity) + q },
        afterData: { quantity: Number(updated.quantity), stock: Number(after.quantity), writtenOff: q, movementId: movement.id, notes: input.notes },
      });
      return { id, quantity: Number(updated.quantity), stock: Number(after.quantity), closed: closed.count > 0 };
    });
  }

  /** Corrige el lote (quedan N, otra fecha). No toca el stock: para sacar unidades está writeOff. */
  async update(id: string, patch: { quantity?: number; expiryDate?: string; notes?: string | null }, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM stock_lots WHERE id = ${id} FOR UPDATE`;
      const lot = await tx.stockLot.findUnique({ where: { id } });
      if (!lot) throw new LotNotFoundError();
      if (lot.closedAt) throw new LotConflictError(CLOSED);
      const data: Prisma.StockLotUpdateInput = {};
      if (patch.quantity !== undefined) {
        data.quantity = patch.quantity;
        data.checkedAt = new Date();
        if (patch.quantity > Number(lot.receivedQuantity)) data.receivedQuantity = patch.quantity;
        if (patch.quantity === 0) { data.closedAt = new Date(); data.closedReason = "DISMISSED"; }
      }
      if (patch.expiryDate !== undefined) data.expiryDate = atDay(patch.expiryDate);
      if (patch.notes !== undefined) data.notes = patch.notes?.trim() || null;
      const updated = await tx.stockLot.update({ where: { id }, data });
      await AuditService.log(tx, {
        userId: actorId, action: "UPDATE_STOCK_LOT", entityType: "StockLot", entityId: id,
        beforeData: { quantity: Number(lot.quantity), expiryDate: ymd(lot.expiryDate), notes: lot.notes },
        afterData: { quantity: Number(updated.quantity), expiryDate: ymd(updated.expiryDate), notes: updated.notes },
      });
      return { id, quantity: Number(updated.quantity), expiryDate: ymd(updated.expiryDate), closed: !!updated.closedAt };
    });
  }

  /** Quita el aviso (ya no queda, o ya se revisó). */
  async close(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.stockLot.updateMany({ where: { id, closedAt: null }, data: { closedAt: new Date(), closedReason: "DISMISSED" } });
      if (result.count === 0) {
        if (!await tx.stockLot.findUnique({ where: { id }, select: { id: true } })) throw new LotNotFoundError();
        throw new LotConflictError(CLOSED);
      }
      await AuditService.log(tx, { userId: actorId, action: "CLOSE_STOCK_LOT", entityType: "StockLot", entityId: id });
      return { id };
    });
  }
}
