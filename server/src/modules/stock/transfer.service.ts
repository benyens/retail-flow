import type { Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";

export class TransferConflictError extends Error {
  readonly statusCode = 409;
}
export class TransferForbiddenError extends Error {
  readonly statusCode = 403;
}

type Actor = { sub: string; branchIds: string[] };
type Tx = Prisma.TransactionClient;

const include = {
  fromBranch: { select: { name: true } },
  toBranch: { select: { name: true } },
  lines: { include: { variant: { select: { name: true, sku: true, product: { select: { name: true } } } } } },
} satisfies Prisma.StockTransferInclude;
type TransferRow = Prisma.StockTransferGetPayload<{ include: typeof include }>;

const variantLabel = (v: { name: string; product: { name: string } }) =>
  v.name && v.name !== "Única" ? `${v.product.name} · ${v.name}` : v.product.name;

/**
 * Traslados entre sucursales. Al enviar se descuenta del origen (atómico y condicional,
 * igual que una venta) y el traslado queda EN TRÁNSITO; al recibir se suma en el destino
 * la cantidad que realmente llegó. Anular devuelve todo al origen.
 */
export class TransferService {
  constructor(private readonly prisma: PrismaClient) {}

  private async toDTO(rows: TransferRow[]) {
    const ids = [...new Set(rows.flatMap((t) => [t.createdBy, t.closedBy]).filter((x): x is string => !!x))];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const name = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((t) => ({
      id: t.id, number: t.number, status: t.status, notes: t.notes ?? undefined,
      fromBranchId: t.fromBranchId, fromBranchName: t.fromBranch.name,
      toBranchId: t.toBranchId, toBranchName: t.toBranch.name,
      createdAt: t.createdAt.toISOString(), createdBy: t.createdBy, createdByName: name.get(t.createdBy) ?? "",
      closedAt: t.closedAt?.toISOString(), closedByName: t.closedBy ? name.get(t.closedBy) ?? "" : undefined,
      lines: t.lines.map((l) => ({
        id: l.id, variantId: l.variantId, name: variantLabel(l.variant), sku: l.variant.sku,
        quantity: Number(l.quantity), receivedQuantity: l.receivedQuantity == null ? null : Number(l.receivedQuantity),
      })),
    }));
  }

  private async one(id: string) {
    const row = await this.prisma.stockTransfer.findUniqueOrThrow({ where: { id }, include });
    return (await this.toDTO([row]))[0]!;
  }

  /** Sucursales activas a las que se puede enviar (aunque el usuario no trabaje en ellas). */
  async destinations() {
    return this.prisma.branch.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  }

  async list(branchId: string, status?: "IN_TRANSIT" | "RECEIVED" | "CANCELLED") {
    const rows = await this.prisma.stockTransfer.findMany({
      where: { OR: [{ fromBranchId: branchId }, { toBranchId: branchId }], status },
      include, orderBy: { createdAt: "desc" }, take: 200,
    });
    return this.toDTO(rows);
  }

  async get(id: string, actor: Actor) {
    const t = await this.one(id);
    if (!actor.branchIds.includes(t.fromBranchId) && !actor.branchIds.includes(t.toBranchId)) {
      throw new TransferForbiddenError("No tienes acceso a este traslado");
    }
    return t;
  }

  private async moveStock(tx: Tx, branchId: string, variantId: string, quantity: number) {
    // increment atómico -- ver README, sección de hardening.
    const row = await tx.stock.upsert({
      where: { branchId_variantId: { branchId, variantId } },
      create: { branchId, variantId, quantity },
      update: { quantity: { increment: quantity } },
    });
    const newStock = Number(row.quantity);
    return { variantId, quantity, previousStock: newStock - quantity, newStock };
  }

  async create(input: { fromBranchId: string; toBranchId: string; notes?: string; lines: { variantId: string; quantity: number }[] }, actor: Actor) {
    if (!actor.branchIds.includes(input.fromBranchId)) throw new TransferForbiddenError("No tienes acceso a la sucursal de origen");
    if (input.fromBranchId === input.toBranchId) throw new TransferConflictError("El origen y el destino deben ser distintos");
    if (new Set(input.lines.map((l) => l.variantId)).size !== input.lines.length) {
      throw new TransferConflictError("Cada producto debe ir una sola vez en el traslado");
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const branches = await tx.branch.findMany({ where: { id: { in: [input.fromBranchId, input.toBranchId] }, isActive: true } });
      if (branches.length !== 2) throw new TransferConflictError("El origen y el destino deben ser sucursales activas");
      const toName = branches.find((b) => b.id === input.toBranchId)!.name;
      const variants = await tx.variant.findMany({ where: { id: { in: input.lines.map((l) => l.variantId) } }, include: { product: true } });
      const inventoryLines = [];
      for (const line of input.lines) {
        const variant = variants.find((v) => v.id === line.variantId);
        if (!variant) throw new TransferConflictError("Uno de los productos no existe");
        // Descuento atómico y condicional: no se puede enviar más de lo que hay.
        const result = await tx.stock.updateMany({
          where: { branchId: input.fromBranchId, variantId: line.variantId, quantity: { gte: line.quantity } },
          data: { quantity: { decrement: line.quantity } },
        });
        if (result.count === 0) {
          const stock = await tx.stock.findUnique({ where: { branchId_variantId: { branchId: input.fromBranchId, variantId: line.variantId } } });
          throw new TransferConflictError(`Stock insuficiente de ${variantLabel(variant)}: hay ${Number(stock?.quantity ?? 0)}, intentas enviar ${line.quantity}`);
        }
        const after = await tx.stock.findUniqueOrThrow({ where: { branchId_variantId: { branchId: input.fromBranchId, variantId: line.variantId } } });
        inventoryLines.push({ variantId: line.variantId, quantity: -line.quantity, previousStock: Number(after.quantity) + line.quantity, newStock: Number(after.quantity) });
      }
      const transfer = await tx.stockTransfer.create({
        data: {
          fromBranchId: input.fromBranchId, toBranchId: input.toBranchId, notes: input.notes, createdBy: actor.sub,
          lines: { create: input.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })) },
        },
      });
      await tx.inventoryMovement.create({
        data: {
          branchId: input.fromBranchId, type: "TRANSFER", referenceId: transfer.id, referenceType: "StockTransfer",
          notes: `Traslado N° ${transfer.number} enviado a ${toName}`, createdBy: actor.sub, lines: { create: inventoryLines },
        },
      });
      await AuditService.log(tx, {
        userId: actor.sub, action: "CREATE_STOCK_TRANSFER", entityType: "StockTransfer", entityId: transfer.id,
        afterData: { number: transfer.number, fromBranchId: input.fromBranchId, toBranchId: input.toBranchId, lines: input.lines },
      });
      return transfer.id;
    });
    return this.one(id);
  }

  /** Recibe en el destino. `received` permite registrar faltantes (menos de lo enviado). */
  async receive(id: string, received: { lineId: string; receivedQuantity: number }[] | undefined, actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include: { lines: true, fromBranch: true } });
      if (!actor.branchIds.includes(transfer.toBranchId)) throw new TransferForbiddenError("Solo la sucursal de destino puede recibir el traslado");
      // Cambio de estado condicional: dos recepciones simultáneas no suman dos veces.
      const claimed = await tx.stockTransfer.updateMany({
        where: { id, status: "IN_TRANSIT" }, data: { status: "RECEIVED", closedAt: new Date(), closedBy: actor.sub },
      });
      if (claimed.count === 0) throw new TransferConflictError("El traslado ya fue recibido o anulado");
      const inventoryLines = [];
      const shortages = [];
      for (const line of transfer.lines) {
        const sent = Number(line.quantity);
        const got = received?.find((r) => r.lineId === line.id)?.receivedQuantity ?? sent;
        if (got < 0 || got > sent) throw new TransferConflictError("La cantidad recibida debe estar entre 0 y lo enviado");
        await tx.stockTransferLine.update({ where: { id: line.id }, data: { receivedQuantity: got } });
        if (got > 0) inventoryLines.push(await this.moveStock(tx, transfer.toBranchId, line.variantId, got));
        if (got < sent) shortages.push({ variantId: line.variantId, sent, received: got });
      }
      if (inventoryLines.length) {
        await tx.inventoryMovement.create({
          data: {
            branchId: transfer.toBranchId, type: "TRANSFER", referenceId: transfer.id, referenceType: "StockTransfer",
            notes: `Traslado N° ${transfer.number} recibido desde ${transfer.fromBranch.name}${shortages.length ? " (con faltantes)" : ""}`,
            createdBy: actor.sub, lines: { create: inventoryLines },
          },
        });
      }
      await AuditService.log(tx, {
        userId: actor.sub, action: "RECEIVE_STOCK_TRANSFER", entityType: "StockTransfer", entityId: id,
        beforeData: { status: "IN_TRANSIT" }, afterData: { status: "RECEIVED", shortages },
      });
    });
    return this.one(id);
  }

  /** Anula un traslado en tránsito y devuelve el stock al origen. */
  async cancel(id: string, actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      if (!actor.branchIds.includes(transfer.fromBranchId)) throw new TransferForbiddenError("Solo la sucursal de origen puede anular el traslado");
      const claimed = await tx.stockTransfer.updateMany({
        where: { id, status: "IN_TRANSIT" }, data: { status: "CANCELLED", closedAt: new Date(), closedBy: actor.sub },
      });
      if (claimed.count === 0) throw new TransferConflictError("Solo se puede anular un traslado en tránsito");
      const inventoryLines = [];
      for (const line of transfer.lines) inventoryLines.push(await this.moveStock(tx, transfer.fromBranchId, line.variantId, Number(line.quantity)));
      await tx.inventoryMovement.create({
        data: {
          branchId: transfer.fromBranchId, type: "TRANSFER", referenceId: transfer.id, referenceType: "StockTransfer",
          notes: `Traslado N° ${transfer.number} anulado: stock devuelto`, createdBy: actor.sub, lines: { create: inventoryLines },
        },
      });
      await AuditService.log(tx, {
        userId: actor.sub, action: "CANCEL_STOCK_TRANSFER", entityType: "StockTransfer", entityId: id,
        beforeData: { status: "IN_TRANSIT" }, afterData: { status: "CANCELLED" },
      });
    });
    return this.one(id);
  }

  /** Traslados que esperan recepción en alguna de estas sucursales (para el Inicio). */
  async countIncoming(branchIds: string[]) {
    return this.prisma.stockTransfer.count({ where: { toBranchId: { in: branchIds }, status: "IN_TRANSIT" } });
  }
}
