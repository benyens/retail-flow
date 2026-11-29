import type { Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";

export class CountConflictError extends Error {
  readonly statusCode = 409;
}

type Actor = { sub: string };

const variantLabel = (v: { name: string; product: { name: string } }) =>
  v.name && v.name !== "Única" ? `${v.product.name} · ${v.name}` : v.product.name;

/**
 * Toma de inventario. Se cuentan productos (escáner o búsqueda) y al aplicar se ajusta
 * cada uno en `contado − stock del sistema al contarlo`, con increment atómico: las ventas
 * hechas entre el conteo y la aplicación se conservan. Los productos no contados no cambian.
 */
export class CountService {
  constructor(private readonly prisma: PrismaClient) {}

  private async names(ids: (string | null | undefined)[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: ids.filter((x): x is string => !!x) } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  async list(branchId: string) {
    const rows = await this.prisma.stockCount.findMany({
      where: { branchId }, orderBy: { createdAt: "desc" }, take: 100,
      include: { _count: { select: { lines: true } } },
    });
    const name = await this.names(rows.flatMap((r) => [r.createdBy, r.closedBy]));
    return rows.map((r) => ({
      id: r.id, number: r.number, branchId: r.branchId, status: r.status, notes: r.notes ?? undefined,
      createdAt: r.createdAt.toISOString(), createdByName: name.get(r.createdBy) ?? "",
      closedAt: r.closedAt?.toISOString(), closedByName: r.closedBy ? name.get(r.closedBy) ?? "" : undefined,
      lineCount: r._count.lines,
    }));
  }

  async create(branchId: string, notes: string | undefined, actor: Actor) {
    const open = await this.prisma.stockCount.findFirst({ where: { branchId, status: "OPEN" } });
    if (open) throw new CountConflictError(`Ya hay un conteo abierto en esta sucursal (N° ${open.number}). Termínalo o anúlalo primero.`);
    const count = await this.prisma.stockCount.create({ data: { branchId, notes, createdBy: actor.sub } });
    await AuditService.log(this.prisma, { userId: actor.sub, action: "CREATE_STOCK_COUNT", entityType: "StockCount", entityId: count.id, afterData: { branchId, number: count.number } });
    return this.get(count.id);
  }

  /** Detalle con el stock actual y el valor de la diferencia al último costo. */
  async get(id: string) {
    const count = await this.prisma.stockCount.findUniqueOrThrow({
      where: { id },
      include: { lines: { orderBy: { countedAt: "desc" }, include: { variant: { select: { name: true, sku: true, barcode: true, lastPurchaseCost: true, product: { select: { name: true } } } } } } },
    });
    const stocks = await this.prisma.stock.findMany({ where: { branchId: count.branchId, variantId: { in: count.lines.map((l) => l.variantId) } } });
    const current = new Map(stocks.map((s) => [s.variantId, Number(s.quantity)]));
    const name = await this.names([count.createdBy, count.closedBy]);
    return {
      id: count.id, number: count.number, branchId: count.branchId, status: count.status, notes: count.notes ?? undefined,
      createdAt: count.createdAt.toISOString(), createdByName: name.get(count.createdBy) ?? "",
      closedAt: count.closedAt?.toISOString(), closedByName: count.closedBy ? name.get(count.closedBy) ?? "" : undefined,
      lineCount: count.lines.length,
      lines: count.lines.map((l) => {
        const counted = Number(l.countedQuantity), system = Number(l.systemQuantity);
        const unitCost = l.variant.lastPurchaseCost == null ? null : Number(l.variant.lastPurchaseCost);
        return {
          variantId: l.variantId, name: variantLabel(l.variant), sku: l.variant.sku, barcode: l.variant.barcode ?? undefined,
          countedQuantity: counted, systemQuantity: system, currentQuantity: current.get(l.variantId) ?? 0,
          difference: counted - system, unitCost, differenceValue: unitCost == null ? null : Math.round((counted - system) * unitCost),
          countedAt: l.countedAt.toISOString(),
        };
      }),
    };
  }

  private async assertOpen(tx: Prisma.TransactionClient | PrismaClient, id: string) {
    const count = await tx.stockCount.findUniqueOrThrow({ where: { id } });
    if (count.status !== "OPEN") throw new CountConflictError("Este conteo ya fue aplicado o anulado");
    return count;
  }

  /**
   * Registra lo contado de un producto. `add` suma (cada escaneo +1); `set` fija la cantidad.
   * Guarda el stock del sistema de ese momento para calcular la diferencia.
   */
  async setLine(id: string, variantId: string, quantity: number, mode: "add" | "set", actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const count = await this.assertOpen(tx, id);
      const variant = await tx.variant.findUnique({ where: { id: variantId } });
      if (!variant) throw new CountConflictError("El producto no existe");
      const stock = await tx.stock.findUnique({ where: { branchId_variantId: { branchId: count.branchId, variantId } } });
      const systemQuantity = Number(stock?.quantity ?? 0);
      const existing = await tx.stockCountLine.findUnique({ where: { countId_variantId: { countId: id, variantId } } });
      const counted = mode === "add" ? Number(existing?.countedQuantity ?? 0) + quantity : quantity;
      if (counted < 0) throw new CountConflictError("La cantidad contada no puede ser negativa");
      await tx.stockCountLine.upsert({
        where: { countId_variantId: { countId: id, variantId } },
        create: { countId: id, variantId, countedQuantity: counted, systemQuantity, countedBy: actor.sub },
        update: { countedQuantity: counted, systemQuantity, countedAt: new Date(), countedBy: actor.sub },
      });
    });
    return this.get(id);
  }

  async removeLine(id: string, variantId: string) {
    await this.assertOpen(this.prisma, id);
    await this.prisma.stockCountLine.deleteMany({ where: { countId: id, variantId } });
    return this.get(id);
  }

  async apply(id: string, actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const count = await tx.stockCount.findUniqueOrThrow({ where: { id }, include: { lines: { include: { variant: true } } } });
      if (count.lines.length === 0) throw new CountConflictError("El conteo no tiene productos");
      // Cambio de estado condicional: aplicar dos veces no ajusta dos veces.
      const claimed = await tx.stockCount.updateMany({ where: { id, status: "OPEN" }, data: { status: "APPLIED", closedAt: new Date(), closedBy: actor.sub } });
      if (claimed.count === 0) throw new CountConflictError("Este conteo ya fue aplicado o anulado");
      const inventoryLines = [];
      let valued = 0;
      for (const line of count.lines) {
        const delta = Number(line.countedQuantity) - Number(line.systemQuantity);
        if (delta === 0) continue;
        // increment atómico -- ver README, sección de hardening.
        const row = await tx.stock.upsert({
          where: { branchId_variantId: { branchId: count.branchId, variantId: line.variantId } },
          create: { branchId: count.branchId, variantId: line.variantId, quantity: delta },
          update: { quantity: { increment: delta } },
        });
        const newStock = Number(row.quantity);
        inventoryLines.push({ variantId: line.variantId, quantity: delta, previousStock: newStock - delta, newStock });
        if (line.variant.lastPurchaseCost != null) valued += delta * Number(line.variant.lastPurchaseCost);
      }
      let movementId: string | null = null;
      if (inventoryLines.length) {
        const movement = await tx.inventoryMovement.create({
          data: {
            branchId: count.branchId, type: "ADJUSTMENT", referenceId: count.id, referenceType: "StockCount",
            notes: `Toma de inventario N° ${count.number}`, createdBy: actor.sub, lines: { create: inventoryLines },
          },
        });
        movementId = movement.id;
        await tx.stockCount.update({ where: { id }, data: { movementId } });
      }
      await AuditService.log(tx, {
        userId: actor.sub, action: "APPLY_STOCK_COUNT", entityType: "StockCount", entityId: id,
        beforeData: { status: "OPEN" },
        afterData: { status: "APPLIED", counted: count.lines.length, adjusted: inventoryLines.length, valuedDifference: Math.round(valued), movementId },
      });
    });
    return this.get(id);
  }

  async cancel(id: string, actor: Actor) {
    const claimed = await this.prisma.stockCount.updateMany({ where: { id, status: "OPEN" }, data: { status: "CANCELLED", closedAt: new Date(), closedBy: actor.sub } });
    if (claimed.count === 0) throw new CountConflictError("Solo se puede anular un conteo abierto");
    await AuditService.log(this.prisma, { userId: actor.sub, action: "CANCEL_STOCK_COUNT", entityType: "StockCount", entityId: id, beforeData: { status: "OPEN" }, afterData: { status: "CANCELLED" } });
    return this.get(id);
  }
}
