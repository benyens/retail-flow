import type { Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay } from "../reports/report.service.js";

export class PayableConflictError extends Error {
  readonly statusCode = 409;
}

type Method = "CASH" | "CARD" | "TRANSFER" | "CHECK" | "OTHER";
const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
/** Las fechas de factura y vencimiento se guardan a medianoche UTC del día indicado. */
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * Cuentas por pagar: facturas de compra con saldo. `paidAmount` solo sube con un UPDATE
 * que exige no pasarse del total, así dos pagos simultáneos no pagan de más.
 */
export class PayablesService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(branchIds: string[], status: "pending" | "overdue" | "all", supplierId?: string) {
    const today = chileDay(new Date());
    const where: Prisma.PurchaseInvoiceWhereInput = {
      branchId: { in: branchIds }, supplierId,
      // Con saldo: se compara contra otra columna de la misma fila.
      ...(status === "all" ? {} : { paidAmount: { lt: this.prisma.purchaseInvoice.fields.total } }),
    };
    const invoices = await this.prisma.purchaseInvoice.findMany({
      where, include: { supplier: { select: { name: true, phone: true } }, branch: { select: { name: true } } },
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { invoiceDate: "asc" }],
      take: 1000,
    });
    const rows = invoices.map(inv => {
      const pending = Math.max(0, Number(inv.total) - Number(inv.paidAmount));
      const due = inv.dueDate ? ymd(inv.dueDate) : null;
      return {
        id: inv.id, branchId: inv.branchId, branchName: inv.branch.name, supplierId: inv.supplierId, supplierName: inv.supplier.name,
        supplierPhone: inv.supplier.phone ?? undefined, invoiceNumber: inv.invoiceNumber, invoiceDate: ymd(inv.invoiceDate),
        dueDate: due ?? undefined, total: Number(inv.total), paidAmount: Number(inv.paidAmount), pending,
        daysOverdue: due && pending > 0 && due < today ? daysBetween(due, today) : 0,
        daysToDue: due && pending > 0 && due >= today ? daysBetween(today, due) : null,
      };
    });
    return rows.filter(r => status === "all" || (r.pending > 0 && (status === "pending" || r.daysOverdue > 0)));
  }

  /** Totales para Inicio, calculados en la base. */
  async summary(branchIds: string[]) {
    const today = new Date(`${chileDay(new Date())}T00:00:00Z`);
    const week = new Date(today.getTime() + 7 * 86_400_000);
    const [row] = await this.prisma.$queryRaw<{ total: Prisma.Decimal | null; overdue: Prisma.Decimal | null; overdue_count: bigint; due_soon: Prisma.Decimal | null }[]>`
      SELECT SUM(total - "paidAmount") AS total,
             SUM(total - "paidAmount") FILTER (WHERE "dueDate" < ${today}) AS overdue,
             COUNT(*) FILTER (WHERE "dueDate" < ${today}) AS overdue_count,
             SUM(total - "paidAmount") FILTER (WHERE "dueDate" >= ${today} AND "dueDate" <= ${week}) AS due_soon
      FROM purchase_invoices WHERE "branchId" = ANY(${branchIds}::text[]) AND "paidAmount" < total`;
    return {
      total: Number(row?.total ?? 0), overdue: Number(row?.overdue ?? 0),
      overdueCount: Number(row?.overdue_count ?? 0), dueSoon: Number(row?.due_soon ?? 0),
    };
  }

  async payments(invoiceId: string) {
    const payments = await this.prisma.supplierPayment.findMany({
      where: { purchaseInvoiceId: invoiceId }, include: { creditReturn: { select: { number: true } } }, orderBy: { paidAt: "desc" },
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(payments.map(p => p.createdBy))] } }, select: { id: true, name: true } });
    const name = new Map(users.map(u => [u.id, u.name]));
    return payments.map(p => ({
      id: p.id, purchaseInvoiceId: p.purchaseInvoiceId, amount: Number(p.amount), method: p.method, paidAt: ymd(p.paidAt),
      notes: p.notes ?? undefined, fromCash: !!p.cashSessionId, creditReturnNumber: p.creditReturn?.number,
      createdAt: p.createdAt.toISOString(), createdByName: name.get(p.createdBy) ?? "",
    }));
  }

  /** Pago parcial o total. En efectivo con `sessionId`, sale de la caja abierta de quien paga. */
  async pay(invoiceId: string, input: { amount: number; method: Method; paidAt?: string; notes?: string; sessionId?: string }, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const invoice = await tx.purchaseInvoice.findUnique({ where: { id: invoiceId }, include: { supplier: { select: { name: true } } } });
      if (!invoice) throw new PayableConflictError("La factura no existe");
      if (input.sessionId) {
        if (input.method !== "CASH") throw new PayableConflictError("Solo el efectivo sale de la caja");
        await tx.$queryRaw`SELECT id FROM cash_sessions WHERE id = ${input.sessionId} FOR UPDATE`;
        const session = await tx.cashSession.findUnique({ where: { id: input.sessionId }, include: { cashRegister: { select: { branchId: true } } } });
        if (!session || session.status !== "OPEN") throw new PayableConflictError("La caja no está abierta");
        if (session.userId !== actorId) throw new PayableConflictError("Solo quien abrió la caja puede sacar plata de ella");
        if (session.cashRegister.branchId !== invoice.branchId) throw new PayableConflictError("La caja es de otro local");
      }
      const rows = await tx.$queryRaw<{ paidAmount: Prisma.Decimal; total: Prisma.Decimal }[]>`
        UPDATE purchase_invoices SET "paidAmount" = "paidAmount" + ${input.amount}::numeric, "updatedAt" = NOW()
        WHERE id = ${invoiceId} AND "paidAmount" + ${input.amount}::numeric <= total
        RETURNING "paidAmount", total`;
      if (!rows.length) {
        const pending = Math.max(0, Number(invoice.total) - Number(invoice.paidAmount));
        throw new PayableConflictError(pending <= 0 ? "La factura ya está pagada" : `El pago supera lo que falta por pagar (${clp(pending)})`);
      }
      if (input.sessionId) {
        await tx.cashSession.update({ where: { id: input.sessionId }, data: { expectedCash: { decrement: input.amount } } });
        await tx.cashMovement.create({
          data: { cashSessionId: input.sessionId, type: "OUT", concept: "SUPPLIER_PAYMENT", amount: input.amount, reason: `Pago a ${invoice.supplier.name}, factura ${invoice.invoiceNumber}`, authorizedBy: actorId },
        });
      }
      const payment = await tx.supplierPayment.create({
        data: {
          purchaseInvoiceId: invoiceId, amount: input.amount, method: input.method, notes: input.notes,
          paidAt: input.paidAt ? new Date(`${input.paidAt}T00:00:00Z`) : new Date(`${chileDay(new Date())}T00:00:00Z`),
          cashSessionId: input.sessionId ?? null, createdBy: actorId,
        },
      });
      const paidAmount = Number(rows[0]!.paidAmount), total = Number(rows[0]!.total);
      await AuditService.log(tx, {
        userId: actorId, action: "PAY_SUPPLIER", entityType: "PurchaseInvoice", entityId: invoiceId,
        afterData: { amount: input.amount, method: input.method, paidAmount, pending: total - paidAmount, fromCash: !!input.sessionId },
      });
      return { id: payment.id, paidAmount, pending: Math.max(0, total - paidAmount) };
    });
  }

  async setDueDate(invoiceId: string, dueDate: string | null, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.purchaseInvoice.findUnique({ where: { id: invoiceId } });
      if (!before) throw new PayableConflictError("La factura no existe");
      const updated = await tx.purchaseInvoice.update({ where: { id: invoiceId }, data: { dueDate: dueDate ? new Date(`${dueDate}T00:00:00Z`) : null } });
      await AuditService.log(tx, {
        userId: actorId, action: "SET_DUE_DATE", entityType: "PurchaseInvoice", entityId: invoiceId,
        beforeData: { dueDate: before.dueDate ? ymd(before.dueDate) : null }, afterData: { dueDate },
      });
      return { id: updated.id, dueDate: updated.dueDate ? ymd(updated.dueDate) : undefined };
    });
  }
}
