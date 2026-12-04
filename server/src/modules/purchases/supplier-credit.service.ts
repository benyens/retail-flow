import type { Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay } from "../reports/report.service.js";
import { SupplierReturnError } from "./supplier-return.service.js";

const round2 = (n: number) => Math.round(n * 100) / 100;
const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

type CreditRow = {
  id: string; number: number; branchId: string; branchName: string; supplierId: string; supplierName: string;
  createdAt: Date; total: Prisma.Decimal; available: Prisma.Decimal;
};

/**
 * Saldo a favor con proveedores: lo que queda de una devolución (total − lo descontado de su
 * factura − lo ya usado) sirve para pagar otras facturas del mismo proveedor. Se usa de la
 * devolución más antigua a la más nueva; cada parte sube `creditUsed` con un UPDATE que exige
 * que alcance (dos pagos a la vez no gastan el mismo saldo) y queda como un pago OTHER
 * "Saldo a favor de la devolución N° X" con `creditReturnId`. Un CHECK en la base impide que
 * lo descontado más lo usado pase del total. Solo cuentan las devoluciones de los locales del
 * usuario; la factura la revisa AccessService (`/purchases/:id`).
 */
export class SupplierCreditService {
  constructor(private readonly prisma: PrismaClient) {}

  private sources(db: PrismaClient | Prisma.TransactionClient, branchIds: string[], supplierId: string | null) {
    return db.$queryRaw<CreditRow[]>`
      SELECT r.id, r.number, r."branchId", b.name AS "branchName", r."supplierId", s.name AS "supplierName",
             r."createdAt", r.total, r.total - r."appliedAmount" - r."creditUsed" AS available
      FROM supplier_returns r
      JOIN suppliers s ON s.id = r."supplierId"
      JOIN branches b ON b.id = r."branchId"
      WHERE r."voidedAt" IS NULL AND r."branchId" = ANY(${branchIds}::text[])
        AND r.total - r."appliedAmount" - r."creditUsed" > 0
        AND (${supplierId}::text IS NULL OR r."supplierId" = ${supplierId}::text)
      ORDER BY r."createdAt", r.number`;
  }

  /** Saldo a favor por proveedor, con las devoluciones que lo forman (en el orden en que se usan). */
  async list(branchIds: string[], supplierId?: string) {
    const rows = await this.sources(this.prisma, branchIds, supplierId ?? null);
    const bySupplier = new Map<string, { supplierId: string; supplierName: string; available: number; returns: {
      id: string; number: number; branchId: string; branchName: string; createdAt: string; total: number; available: number;
    }[] }>();
    for (const r of rows) {
      const s = bySupplier.get(r.supplierId) ?? { supplierId: r.supplierId, supplierName: r.supplierName, available: 0, returns: [] };
      const available = round2(Number(r.available));
      s.available = round2(s.available + available);
      s.returns.push({
        id: r.id, number: Number(r.number), branchId: r.branchId, branchName: r.branchName,
        createdAt: r.createdAt.toISOString(), total: Number(r.total), available,
      });
      bySupplier.set(r.supplierId, s);
    }
    return [...bySupplier.values()].sort((a, b) => b.available - a.available);
  }

  /** Paga (parte de) una factura con el saldo a favor de su proveedor. Sin monto: todo lo que alcance. */
  async pay(invoiceId: string, amount: number | undefined, actor: { id: string; branchIds: string[] }) {
    return this.prisma.$transaction(async (tx) => {
      const invoice = await tx.purchaseInvoice.findUnique({ where: { id: invoiceId }, include: { supplier: { select: { name: true } } } });
      if (!invoice) throw new SupplierReturnError("La factura no existe", 404);
      const pending = round2(Number(invoice.total) - Number(invoice.paidAmount));
      if (pending <= 0) throw new SupplierReturnError("La factura ya está pagada");
      const sources = await this.sources(tx, actor.branchIds, invoice.supplierId);
      const available = round2(sources.reduce((t, r) => t + Number(r.available), 0));
      if (available <= 0) throw new SupplierReturnError(`No hay saldo a favor con ${invoice.supplier.name}`);
      if (amount !== undefined && amount > pending + 0.004) throw new SupplierReturnError(`El pago supera lo que falta por pagar (${clp(pending)})`);
      if (amount !== undefined && amount > available + 0.004) throw new SupplierReturnError(`El saldo a favor con ${invoice.supplier.name} es ${clp(available)}`);
      const want = round2(Math.min(amount ?? pending, pending, available));

      // De la devolución más antigua a la más nueva (siempre en el mismo orden: sin bloqueos cruzados).
      const uses: { returnId: string; returnNumber: number; amount: number }[] = [];
      let left = want;
      for (const src of sources) {
        if (left <= 0) break;
        const take = round2(Math.min(Number(src.available), left));
        if (take <= 0) continue;
        const upd = await tx.$executeRaw`
          UPDATE supplier_returns SET "creditUsed" = "creditUsed" + ${take}::numeric
          WHERE id = ${src.id} AND "voidedAt" IS NULL AND total - "appliedAmount" - "creditUsed" >= ${take}::numeric`;
        if (upd === 0) throw new SupplierReturnError("El saldo a favor cambió mientras se registraba el pago; vuelve a intentarlo");
        uses.push({ returnId: src.id, returnNumber: Number(src.number), amount: take });
        left = round2(left - take);
      }

      const rows = await tx.$queryRaw<{ paidAmount: Prisma.Decimal; total: Prisma.Decimal }[]>`
        UPDATE purchase_invoices SET "paidAmount" = "paidAmount" + ${want}::numeric, "updatedAt" = NOW()
        WHERE id = ${invoiceId} AND "paidAmount" + ${want}::numeric <= total
        RETURNING "paidAmount", total`;
      if (!rows.length) throw new SupplierReturnError("La factura cambió mientras se registraba el pago; vuelve a intentarlo");
      const paidAt = new Date(`${chileDay(new Date())}T00:00:00Z`);
      for (const u of uses) {
        await tx.supplierPayment.create({
          data: {
            purchaseInvoiceId: invoiceId, amount: u.amount, method: "OTHER", paidAt, creditReturnId: u.returnId, createdBy: actor.id,
            notes: `Saldo a favor de la devolución N° ${u.returnNumber}`,
          },
        });
      }
      const paidAmount = Number(rows[0]!.paidAmount), total = Number(rows[0]!.total);
      await AuditService.log(tx, {
        userId: actor.id, action: "PAY_SUPPLIER_CREDIT", entityType: "PurchaseInvoice", entityId: invoiceId,
        afterData: { invoice: invoice.invoiceNumber, supplier: invoice.supplier.name, amount: want, uses, paidAmount, pending: round2(total - paidAmount) },
      });
      return { applied: want, paidAmount, pending: Math.max(0, round2(total - paidAmount)), uses };
    });
  }
}
