import type { Prisma, PrismaClient, SupplierReturnReason } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay, chileDayStart, nextDay } from "../reports/report.service.js";

export class SupplierReturnError extends Error {
  constructor(message: string, readonly statusCode = 409) { super(message); }
}

export const RETURN_REASON_LABEL: Record<SupplierReturnReason, string> = {
  DEFECTIVE: "Falla o garantía", EXPIRED: "Vencido", WRONG_ITEM: "Pedido equivocado", OVERSTOCK: "Sobrestock", OTHER: "Otro",
};
const IVA = 0.19;
const qty = (n: number) => Math.round(n * 1000) / 1000;
const fmt = (n: number) => qty(n).toLocaleString("es-CL");
const label = (v: { name: string; product: { name: string } }) =>
  v.name && v.name !== "Única" && v.name !== v.product.name ? `${v.product.name} · ${v.name}` : v.product.name;

export interface SupplierReturnInput {
  branchId: string;
  supplierId: string;
  purchaseInvoiceId?: string;
  reason: SupplierReturnReason;
  creditNoteNumber?: string;
  notes?: string;
  lines: { variantId: string; quantity: number; unitCost: number }[];
}

const detailInclude = {
  supplier: { select: { name: true, rut: true } },
  branch: { select: { name: true } },
  purchaseInvoice: { select: { invoiceNumber: true } },
  lines: { include: { variant: { select: { sku: true, name: true, product: { select: { name: true } } } } } },
  creditPayments: {
    select: { id: true, purchaseInvoiceId: true, amount: true, paidAt: true, purchaseInvoice: { select: { invoiceNumber: true } } },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.SupplierReturnInclude;
type ReturnRow = Prisma.SupplierReturnGetPayload<{ include: typeof detailInclude }>;

/**
 * Devoluciones a proveedor. La mercadería sale del stock (sin dejarlo negativo) y el valor con
 * IVA se descuenta de la factura de origen si tiene saldo (como un pago "Devolución N° X");
 * lo que no alcanza queda a favor con el proveedor y sirve para pagar otras facturas suyas
 * (`SupplierCreditService`). Anular devuelve el stock, el descuento y los pagos hechos con ese saldo.
 */
export class SupplierReturnService {
  constructor(private readonly prisma: PrismaClient) {}

  private toDTO(r: ReturnRow, users: Map<string, string>) {
    const total = Number(r.total), applied = Number(r.appliedAmount), used = Number(r.creditUsed);
    return {
      id: r.id, number: r.number, branchId: r.branchId, branchName: r.branch.name,
      supplierId: r.supplierId, supplierName: r.supplier.name, supplierRut: r.supplier.rut,
      purchaseInvoiceId: r.purchaseInvoiceId ?? undefined, invoiceNumber: r.purchaseInvoice?.invoiceNumber,
      reason: r.reason, creditNoteNumber: r.creditNoteNumber ?? undefined, notes: r.notes ?? undefined,
      subtotal: Number(r.subtotal), tax: Number(r.tax), total, appliedAmount: applied, creditUsed: used,
      /** Lo que queda a favor con el proveedor (0 si se anuló). */
      creditBalance: r.voidedAt ? 0 : Math.max(0, Math.round((total - applied - used) * 100) / 100),
      creditUses: r.creditPayments.map((p) => ({
        paymentId: p.id, purchaseInvoiceId: p.purchaseInvoiceId, invoiceNumber: p.purchaseInvoice.invoiceNumber,
        amount: Number(p.amount), paidAt: p.paidAt.toISOString().slice(0, 10),
      })),
      createdAt: r.createdAt.toISOString(), createdByName: users.get(r.createdBy) ?? "",
      voidedAt: r.voidedAt?.toISOString(), voidedByName: r.voidedBy ? users.get(r.voidedBy) ?? "" : undefined,
      lines: r.lines.map((l) => ({
        id: l.id, variantId: l.variantId, sku: l.variant.sku, productName: label(l.variant),
        quantity: Number(l.quantity), unitCost: Number(l.unitCost), subtotal: Number(l.subtotal),
      })),
    };
  }

  private async userNames(ids: string[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /** Lo que se puede devolver de una factura: lo comprado menos lo ya devuelto (sin las anuladas). */
  async returnable(purchaseInvoiceId: string) {
    const invoice = await this.prisma.purchaseInvoice.findUnique({
      where: { id: purchaseInvoiceId },
      include: { supplier: { select: { name: true } }, lines: true },
    });
    if (!invoice) return null;
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: invoice.lines.map((l) => l.variantId) } }, select: { id: true, sku: true, name: true, product: { select: { name: true } } },
    });
    const byId = new Map(variants.map((v) => [v.id, v]));
    const returned = await this.returnedByVariant(this.prisma, purchaseInvoiceId);
    const bought = new Map<string, { quantity: number; cost: number }>();
    for (const l of invoice.lines) {
      const prev = bought.get(l.variantId);
      bought.set(l.variantId, { quantity: (prev?.quantity ?? 0) + Number(l.quantity), cost: Number(l.unitCost) });
    }
    return {
      purchaseInvoiceId, invoiceNumber: invoice.invoiceNumber, supplierId: invoice.supplierId, supplierName: invoice.supplier.name,
      branchId: invoice.branchId, pending: Math.max(0, Number(invoice.total) - Number(invoice.paidAmount)),
      lines: [...bought].map(([variantId, b]) => {
        const v = byId.get(variantId);
        const back = returned.get(variantId) ?? 0;
        return {
          variantId, sku: v?.sku ?? "", productName: v ? label(v) : variantId, bought: qty(b.quantity), returned: qty(back),
          returnable: qty(Math.max(0, b.quantity - back)), unitCost: b.cost,
        };
      }),
    };
  }

  private async returnedByVariant(db: PrismaClient | Prisma.TransactionClient, purchaseInvoiceId: string) {
    const rows = await db.supplierReturnLine.groupBy({
      by: ["variantId"], where: { supplierReturn: { purchaseInvoiceId, voidedAt: null } }, _sum: { quantity: true },
    });
    return new Map(rows.map((r) => [r.variantId, Number(r._sum.quantity ?? 0)]));
  }

  async create(input: SupplierReturnInput, actorId: string) {
    if (new Set(input.lines.map((l) => l.variantId)).size !== input.lines.length) {
      throw new SupplierReturnError("Hay productos repetidos: junta las cantidades en una sola línea");
    }
    const created = await this.prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId }, select: { name: true } });
      if (!supplier) throw new SupplierReturnError("El proveedor no existe", 404);
      const variants = await tx.variant.findMany({
        where: { id: { in: input.lines.map((l) => l.variantId) } }, select: { id: true, sku: true, name: true, product: { select: { name: true } } },
      });
      const byId = new Map(variants.map((v) => [v.id, v]));
      for (const l of input.lines) if (!byId.has(l.variantId)) throw new SupplierReturnError("Uno de los productos no existe", 404);

      // Si viene de una factura: del mismo proveedor y local, y sin devolver más de lo comprado.
      let invoice: { id: string; invoiceNumber: string } | null = null;
      if (input.purchaseInvoiceId) {
        await tx.$queryRaw`SELECT id FROM purchase_invoices WHERE id = ${input.purchaseInvoiceId} FOR UPDATE`;
        const inv = await tx.purchaseInvoice.findUnique({ where: { id: input.purchaseInvoiceId }, include: { lines: true } });
        if (!inv) throw new SupplierReturnError("La factura no existe", 404);
        if (inv.supplierId !== input.supplierId || inv.branchId !== input.branchId) throw new SupplierReturnError("La factura es de otro proveedor o de otro local");
        const returned = await this.returnedByVariant(tx, inv.id);
        for (const l of input.lines) {
          const bought = inv.lines.filter((x) => x.variantId === l.variantId).reduce((t, x) => t + Number(x.quantity), 0);
          const name = label(byId.get(l.variantId)!);
          if (bought === 0) throw new SupplierReturnError(`${name} no viene en la factura ${inv.invoiceNumber}`);
          const back = returned.get(l.variantId) ?? 0;
          if (l.quantity > bought - back + 0.0005) {
            throw new SupplierReturnError(`De ${name} se compraron ${fmt(bought)} en esa factura${back ? ` y ya se devolvieron ${fmt(back)}` : ""}: no se pueden devolver ${fmt(l.quantity)}`);
          }
        }
        invoice = { id: inv.id, invoiceNumber: inv.invoiceNumber };
      }

      // El stock baja sin quedar negativo.
      const movementLines: { variantId: string; quantity: number; previousStock: number; newStock: number }[] = [];
      for (const l of input.lines) {
        const res = await tx.stock.updateMany({ where: { branchId: input.branchId, variantId: l.variantId, quantity: { gte: l.quantity } }, data: { quantity: { decrement: l.quantity } } });
        if (res.count === 0) {
          const have = await tx.stock.findUnique({ where: { branchId_variantId: { branchId: input.branchId, variantId: l.variantId } } });
          throw new SupplierReturnError(`De ${label(byId.get(l.variantId)!)} hay ${fmt(Number(have?.quantity ?? 0))} en el local: no se pueden devolver ${fmt(l.quantity)}`);
        }
        const after = await tx.stock.findUniqueOrThrow({ where: { branchId_variantId: { branchId: input.branchId, variantId: l.variantId } } });
        movementLines.push({ variantId: l.variantId, quantity: -l.quantity, previousStock: Number(after.quantity) + l.quantity, newStock: Number(after.quantity) });
      }

      const lineData = input.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, unitCost: l.unitCost, subtotal: Math.round(l.quantity * l.unitCost) }));
      const subtotal = lineData.reduce((t, l) => t + l.subtotal, 0);
      const tax = Math.round(subtotal * IVA);
      const total = subtotal + tax;

      const movement = await tx.inventoryMovement.create({
        data: { branchId: input.branchId, type: "ADJUSTMENT", referenceType: "SupplierReturn", notes: `Devolución a ${supplier.name}`, createdBy: actorId, lines: { create: movementLines } },
      });
      const ret = await tx.supplierReturn.create({
        data: {
          branchId: input.branchId, supplierId: input.supplierId, purchaseInvoiceId: invoice?.id ?? null, reason: input.reason,
          creditNoteNumber: input.creditNoteNumber?.trim() || null, notes: input.notes?.trim() || null,
          subtotal, tax, total, movementId: movement.id, createdBy: actorId, lines: { create: lineData },
        },
      });
      await tx.inventoryMovement.update({ where: { id: movement.id }, data: { referenceId: ret.id, notes: `Devolución N° ${ret.number} a ${supplier.name}` } });

      // Se descuenta de la factura lo que alcance de su saldo (el resto queda a favor).
      let applied = 0, paymentId: string | null = null;
      if (invoice) {
        const [row] = await tx.$queryRaw<{ pending: Prisma.Decimal }[]>`SELECT total - "paidAmount" AS pending FROM purchase_invoices WHERE id = ${invoice.id}`;
        // Hacia abajo: redondear hacia arriba un saldo con centavos haría fallar el UPDATE guardado.
        applied = Math.min(total, Math.max(0, Math.floor(Number(row?.pending ?? 0))));
        if (applied > 0) {
          const upd = await tx.$executeRaw`
            UPDATE purchase_invoices SET "paidAmount" = "paidAmount" + ${applied}::numeric, "updatedAt" = NOW()
            WHERE id = ${invoice.id} AND "paidAmount" + ${applied}::numeric <= total`;
          if (upd === 0) throw new SupplierReturnError("La factura cambió mientras se registraba la devolución; vuelve a intentarlo");
          const payment = await tx.supplierPayment.create({
            data: {
              purchaseInvoiceId: invoice.id, amount: applied, method: "OTHER", paidAt: new Date(`${chileDay(new Date())}T00:00:00Z`), createdBy: actorId,
              notes: `Devolución N° ${ret.number}${input.creditNoteNumber?.trim() ? ` (nota de crédito ${input.creditNoteNumber.trim()})` : ""}`,
            },
          });
          paymentId = payment.id;
          await tx.supplierReturn.update({ where: { id: ret.id }, data: { appliedAmount: applied, paymentId } });
        }
      }
      await AuditService.log(tx, {
        userId: actorId, action: "CREATE_SUPPLIER_RETURN", entityType: "SupplierReturn", entityId: ret.id,
        afterData: { number: ret.number, supplier: supplier.name, invoice: invoice?.invoiceNumber, reason: input.reason, total, applied, lines: lineData },
      });
      return ret.id;
    });
    return this.get(created);
  }

  async void(id: string, actorId: string, actorBranchIds: string[]) {
    await this.prisma.$transaction(async (tx) => {
      const ret = await tx.supplierReturn.findUnique({ where: { id }, include: { lines: true, supplier: { select: { name: true } } } });
      if (!ret) throw new SupplierReturnError("La devolución no existe", 404);
      const marked = await tx.supplierReturn.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedBy: actorId } });
      if (marked.count === 0) throw new SupplierReturnError("La devolución ya estaba anulada");
      const movementLines: { variantId: string; quantity: number; previousStock: number; newStock: number }[] = [];
      for (const l of ret.lines) {
        const q = Number(l.quantity);
        const after = await tx.stock.upsert({
          where: { branchId_variantId: { branchId: ret.branchId, variantId: l.variantId } },
          create: { branchId: ret.branchId, variantId: l.variantId, quantity: q }, update: { quantity: { increment: q } },
        });
        movementLines.push({ variantId: l.variantId, quantity: q, previousStock: Number(after.quantity) - q, newStock: Number(after.quantity) });
      }
      await tx.inventoryMovement.create({
        data: {
          branchId: ret.branchId, type: "ADJUSTMENT", referenceType: "SupplierReturnVoid", referenceId: ret.id, createdBy: actorId,
          notes: `Devolución N° ${ret.number} a ${ret.supplier.name} anulada: vuelve al stock`, lines: { create: movementLines },
        },
      });
      const applied = Number(ret.appliedAmount);
      if (applied > 0 && ret.purchaseInvoiceId) {
        const upd = await tx.$executeRaw`
          UPDATE purchase_invoices SET "paidAmount" = "paidAmount" - ${applied}::numeric, "updatedAt" = NOW()
          WHERE id = ${ret.purchaseInvoiceId} AND "paidAmount" >= ${applied}::numeric`;
        if (upd === 0) throw new SupplierReturnError("No se pudo devolver el descuento a la factura");
        if (ret.paymentId) await tx.supplierPayment.deleteMany({ where: { id: ret.paymentId } });
      }
      // Lo pagado con su saldo a favor se deshace: esas facturas vuelven a deber ese monto. Se lee
      // con la devolución ya bloqueada (el updateMany de arriba), así no se escapa un pago simultáneo.
      const creditPayments = await tx.supplierPayment.findMany({
        where: { creditReturnId: id },
        select: { id: true, purchaseInvoiceId: true, amount: true, purchaseInvoice: { select: { invoiceNumber: true, branchId: true, branch: { select: { name: true } } } } },
      });
      // Anular deja otra vez por pagar esas facturas: quien anula tiene que tener acceso a sus locales.
      const foreign = creditPayments.find((p) => !actorBranchIds.includes(p.purchaseInvoice.branchId));
      if (foreign) {
        throw new SupplierReturnError(`Su saldo a favor pagó la factura N° ${foreign.purchaseInvoice.invoiceNumber} de ${foreign.purchaseInvoice.branch.name}: anúlala con alguien que tenga acceso a ese local`);
      }
      for (const p of creditPayments) {
        const upd = await tx.$executeRaw`
          UPDATE purchase_invoices SET "paidAmount" = "paidAmount" - ${p.amount}::numeric, "updatedAt" = NOW()
          WHERE id = ${p.purchaseInvoiceId} AND "paidAmount" >= ${p.amount}::numeric`;
        if (upd === 0) throw new SupplierReturnError("No se pudo deshacer un pago hecho con este saldo a favor");
      }
      if (creditPayments.length) {
        await tx.supplierPayment.deleteMany({ where: { creditReturnId: id } });
        await tx.supplierReturn.update({ where: { id }, data: { creditUsed: 0 } });
      }
      await AuditService.log(tx, {
        userId: actorId, action: "VOID_SUPPLIER_RETURN", entityType: "SupplierReturn", entityId: id,
        beforeData: {
          number: ret.number, total: Number(ret.total), applied, creditUsed: creditPayments.reduce((t, p) => t + Number(p.amount), 0),
          creditPayments: creditPayments.map((p) => ({ purchaseInvoiceId: p.purchaseInvoiceId, amount: Number(p.amount) })),
        },
      });
    });
    return this.get(id);
  }

  /** Con los datos de la empresa y del local, para imprimir la guía de devolución. */
  async get(id: string) {
    const r = await this.prisma.supplierReturn.findUnique({ where: { id }, include: { ...detailInclude, branch: { select: { name: true, address: true } } } });
    if (!r) return null;
    const [users, company] = await Promise.all([
      this.userNames([r.createdBy, ...(r.voidedBy ? [r.voidedBy] : [])]),
      this.prisma.company.findFirst({ orderBy: { id: "asc" }, select: { name: true, rut: true } }),
    ]);
    return { ...this.toDTO(r, users), branchAddress: r.branch.address, company: company ?? undefined };
  }

  async list(branchIds: string[], filters: { from: string; to: string; supplierId?: string }) {
    const rows = await this.prisma.supplierReturn.findMany({
      where: {
        branchId: { in: branchIds }, supplierId: filters.supplierId,
        createdAt: { gte: chileDayStart(filters.from), lt: chileDayStart(nextDay(filters.to)) },
      },
      include: detailInclude, orderBy: { createdAt: "desc" }, take: 500,
    });
    const users = await this.userNames(rows.flatMap((r) => [r.createdBy, ...(r.voidedBy ? [r.voidedBy] : [])]));
    const items = rows.map((r) => this.toDTO(r, users));
    const active = items.filter((i) => !i.voidedAt);
    return {
      from: filters.from, to: filters.to,
      totals: {
        count: active.length, subtotal: active.reduce((t, i) => t + i.subtotal, 0), tax: active.reduce((t, i) => t + i.tax, 0),
        total: active.reduce((t, i) => t + i.total, 0), applied: active.reduce((t, i) => t + i.appliedAmount, 0),
        creditUsed: active.reduce((t, i) => t + i.creditUsed, 0), creditBalance: active.reduce((t, i) => t + i.creditBalance, 0),
      },
      items,
    };
  }
}

