import { AuditService } from "../reports/audit.service.js";
import type { PrismaClient, Prisma, PurchaseInvoiceStatus } from "@prisma/client";

export class PurchaseConflictError extends Error {
  readonly statusCode = 409;
}

const IVA_RATE = 0.19;

function toPurchaseInvoiceDTO(inv: {
  id: string; branchId: string; supplierId: string; invoiceNumber: string; invoiceDate: Date; notes: string | null;
  subtotal: unknown; tax: unknown; total: unknown; status: string; siiTrackId: string | null; lastError: string | null;
  createdAt: Date; createdBy: string; updatedAt: Date; dueDate?: Date | null; paidAmount?: unknown;
}) {
  const paid = Number(inv.paidAmount ?? 0);
  return {
    id: inv.id, branchId: inv.branchId, supplierId: inv.supplierId, invoiceNumber: inv.invoiceNumber,
    invoiceDate: inv.invoiceDate.toISOString().slice(0, 10), notes: inv.notes ?? undefined,
    subtotal: Number(inv.subtotal), tax: Number(inv.tax), total: Number(inv.total), status: inv.status,
    siiTrackId: inv.siiTrackId ?? undefined, lastError: inv.lastError ?? undefined,
    createdAt: inv.createdAt.toISOString(), createdBy: inv.createdBy, updatedAt: inv.updatedAt.toISOString(),
    dueDate: inv.dueDate ? inv.dueDate.toISOString().slice(0, 10) : undefined,
    paidAmount: paid, pending: Math.max(0, Number(inv.total) - paid),
  };
}

function toPurchaseLineDTO(l: { id: string; purchaseInvoiceId: string; variantId: string; quantity: unknown; unitCost: unknown; subtotal: unknown }) {
  return { id: l.id, purchaseInvoiceId: l.purchaseInvoiceId, variantId: l.variantId, quantity: Number(l.quantity), unitCost: Number(l.unitCost), subtotal: Number(l.subtotal) };
}

export class PurchaseService {
  constructor(private readonly prisma: PrismaClient) {}

  async listSuppliers() {
    return this.prisma.supplier.findMany({ orderBy: { name: "asc" } });
  }

  async createSupplier(input: { name: string; rut: string; email?: string; phone?: string; address?: string; isActive: boolean; businessLine?: string }) {
    return this.prisma.supplier.create({ data: input });
  }

  async updateSupplier(id: string, patch: Record<string, unknown>) {
    return this.prisma.supplier.update({ where: { id }, data: patch });
  }

  /** Búsqueda paginada en la base: texto (número, proveedor o RUT), proveedor, estado y fechas. */
  async searchPurchases(branchId: string, f: {
    query?: string; supplierId?: string; status?: PurchaseInvoiceStatus; from?: string; to?: string;
    sort: "date" | "amount"; offset: number; limit: number;
  }) {
    const q = f.query?.trim();
    const where: Prisma.PurchaseInvoiceWhereInput = {
      branchId, supplierId: f.supplierId, status: f.status,
      invoiceDate: f.from || f.to ? {
        ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}),
        ...(f.to ? { lte: new Date(`${f.to}T00:00:00Z`) } : {}),
      } : undefined,
      ...(q ? { OR: [
        { invoiceNumber: { contains: q, mode: "insensitive" } },
        { supplier: { name: { contains: q, mode: "insensitive" } } },
        { supplier: { rut: { contains: q, mode: "insensitive" } } },
      ] } : {}),
    };
    const [total, rows, sum, suppliers] = await Promise.all([
      this.prisma.purchaseInvoice.count({ where }),
      this.prisma.purchaseInvoice.findMany({
        where, skip: f.offset, take: f.limit,
        orderBy: f.sort === "amount" ? [{ total: "desc" }, { id: "desc" }] : [{ invoiceDate: "desc" }, { createdAt: "desc" }],
      }),
      this.prisma.purchaseInvoice.aggregate({ where, _sum: { total: true } }),
      this.prisma.purchaseInvoice.groupBy({ by: ["supplierId"], where }),
    ]);
    return { items: rows.map(toPurchaseInvoiceDTO), total, totalAmount: Number(sum._sum.total ?? 0), supplierCount: suppliers.length };
  }

  async listPurchases(branchId: string) {
    const invoices = await this.prisma.purchaseInvoice.findMany({ where: { branchId }, orderBy: { createdAt: "desc" } });
    return invoices.map(toPurchaseInvoiceDTO);
  }

  async createPurchase(
    branchId: string, supplierId: string, invoiceNumber: string, invoiceDate: string, notes: string,
    lines: { variantId: string; quantity: number; unitCost: number; expiryDate?: string }[], createdBy: string,
    /** Contado (por defecto, como antes) o a crédito con vencimiento. */
    payment: { paid?: boolean; dueDate?: string | null; method?: "CASH" | "CARD" | "TRANSFER" | "CHECK" | "OTHER" } = {},
  ) {
    const subtotal = Math.round(lines.reduce((sum, l) => sum + l.quantity * l.unitCost, 0));
    const tax = Math.round(subtotal * IVA_RATE);
    const total = subtotal + tax;

    return this.prisma.$transaction(async (tx) => {
      // La misma factura (proveedor + número) no se ingresa dos veces: el stock y la deuda
      // quedarían al doble (doble clic, o dos personas ingresando la misma). El bloqueo consultivo
      // hace que dos ingresos simultáneos de esa factura se revisen uno después del otro.
      const number = invoiceNumber.trim();
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`purchase|${supplierId}|${number.toLowerCase()}`}))`;
      const duplicate = await tx.purchaseInvoice.findFirst({
        where: { supplierId, invoiceNumber: { equals: number, mode: "insensitive" } }, select: { invoiceDate: true },
      });
      if (duplicate) {
        throw new PurchaseConflictError(`La factura N° ${number} de este proveedor ya está ingresada (fecha ${duplicate.invoiceDate.toISOString().slice(0, 10)}). Si es otra, revisa el número.`);
      }
      const paid = payment.paid !== false;
      // A crédito sin fecha: 30 días desde la factura.
      const due = paid ? null : new Date(payment.dueDate ? `${payment.dueDate}T00:00:00Z` : new Date(invoiceDate).getTime() + 30 * 86_400_000);
      const invoice = await tx.purchaseInvoice.create({
        data: {
          branchId, supplierId, invoiceNumber: number, invoiceDate: new Date(invoiceDate), notes, subtotal, tax, total, createdBy,
          dueDate: due, paidAmount: paid ? total : 0,
          payments: paid ? { create: [{ amount: total, method: payment.method ?? "OTHER", paidAt: new Date(invoiceDate), notes: "Pagada al registrar", createdBy }] } : undefined,
          lines: { create: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, unitCost: l.unitCost, subtotal: Math.round(l.quantity * l.unitCost) })) },
        },
      });

      const inventoryLines: { variantId: string; quantity: number; previousStock: number; newStock: number }[] = [];

      for (const line of lines) {

        // increment atómico -- ver README, sección de hardening.
        const updated = await tx.stock.upsert({
          where: { branchId_variantId: { branchId, variantId: line.variantId } },
          create: { branchId, variantId: line.variantId, quantity: line.quantity },
          update: { quantity: { increment: line.quantity } },
        });

        await tx.variant.update({ where: { id: line.variantId }, data: { lastPurchaseCost: line.unitCost, lastPurchaseDate: new Date() } });

        inventoryLines.push({ variantId: line.variantId, quantity: line.quantity, previousStock: Number(updated.quantity) - line.quantity, newStock: Number(updated.quantity) });
      }

      await tx.inventoryMovement.create({
        data: { branchId, type: "PURCHASE", referenceId: invoice.id, referenceType: "PurchaseInvoice", createdBy, lines: { create: inventoryLines } },
      });

      // Líneas con fecha de vencimiento: un lote por línea para los avisos de vencimiento.
      const withExpiry = lines.filter((l) => l.expiryDate);
      if (withExpiry.length) {
        await tx.stockLot.createMany({
          data: withExpiry.map((l) => ({
            branchId, variantId: l.variantId, expiryDate: new Date(`${l.expiryDate}T00:00:00Z`),
            receivedQuantity: l.quantity, quantity: l.quantity, purchaseInvoiceId: invoice.id, createdBy,
          })),
        });
      }

      await AuditService.log(tx, { userId: createdBy, action: "CREATE_PURCHASE", entityType: "PurchaseInvoice", entityId: invoice.id, afterData: toPurchaseInvoiceDTO(invoice) });
      return toPurchaseInvoiceDTO(invoice);
    });
  }

  /** Último proveedor al que se le compró cada producto en estas sucursales. */
  async lastSuppliers(branchIds: string[]) {
    return this.prisma.$queryRaw<{ variantId: string; supplierId: string; supplierName: string }[]>`
      SELECT DISTINCT ON (l."variantId") l."variantId" AS "variantId", i."supplierId" AS "supplierId", s.name AS "supplierName"
      FROM purchase_lines l
      JOIN purchase_invoices i ON i.id = l."purchaseInvoiceId"
      JOIN suppliers s ON s.id = i."supplierId"
      WHERE i."branchId" = ANY(${branchIds}::text[])
      ORDER BY l."variantId", i."invoiceDate" DESC, i."createdAt" DESC`;
  }

  async updatePurchaseInvoice(id: string, patch: Record<string, unknown>, performedBy: string) {
    return this.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM purchase_invoices WHERE id = ${id} FOR UPDATE`;
    const invoice = await tx.purchaseInvoice.findUniqueOrThrow({ where: { id } });
    if (invoice.status !== "DRAFT") throw new PurchaseConflictError("Solo se puede editar una factura en estado DRAFT");
    const data: Record<string, unknown> = {};
    if (patch.invoiceNumber !== undefined) {
      const number = String(patch.invoiceNumber).trim();
      if (!number) throw new PurchaseConflictError("El número de factura no puede quedar vacío");
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`purchase|${invoice.supplierId}|${number.toLowerCase()}`}))`;
      const duplicate = await tx.purchaseInvoice.findFirst({
        where: { supplierId: invoice.supplierId, invoiceNumber: { equals: number, mode: "insensitive" }, id: { not: id } }, select: { id: true },
      });
      if (duplicate) throw new PurchaseConflictError(`Ya hay otra factura N° ${number} de este proveedor`);
      data.invoiceNumber = number;
    }
    if (patch.invoiceDate !== undefined) data.invoiceDate = new Date(patch.invoiceDate as string);
    if (patch.notes !== undefined) data.notes = patch.notes;
    const updated = await tx.purchaseInvoice.update({ where: { id }, data });
    await AuditService.log(tx, { userId: performedBy, action: "UPDATE_PURCHASE", entityType: "PurchaseInvoice", entityId: id, beforeData: toPurchaseInvoiceDTO(invoice), afterData: toPurchaseInvoiceDTO(updated) });
    return toPurchaseInvoiceDTO(updated);
    });
  }

  async sendPurchaseInvoiceToSII(id: string, performedBy: string) {
    return this.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM purchase_invoices WHERE id = ${id} FOR UPDATE`;
    const invoice = await tx.purchaseInvoice.findUniqueOrThrow({ where: { id } });
    if (invoice.status !== "DRAFT") throw new PurchaseConflictError("La factura ya fue enviada al SII");
    const updated = await tx.purchaseInvoice.update({
      where: { id }, data: { status: "SII_ACCEPTED", siiTrackId: `STUB-${crypto.randomUUID().slice(0, 12)}` },
    });
    await AuditService.log(tx, { userId: performedBy, action: "UPDATE_PURCHASE", entityType: "PurchaseInvoice", entityId: id, beforeData: toPurchaseInvoiceDTO(invoice), afterData: toPurchaseInvoiceDTO(updated) });
    return toPurchaseInvoiceDTO(updated);
    });
  }

  async getPurchaseLines(purchaseInvoiceId: string) {
    const lines = await this.prisma.purchaseLine.findMany({ where: { purchaseInvoiceId } });
    return lines.map(toPurchaseLineDTO);
  }
}
