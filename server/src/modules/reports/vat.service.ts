import type { Prisma, PrismaClient } from '@prisma/client';
import { chileDayStart } from './report.service.js';

const pad = (n: number) => String(n).padStart(2, '0');
/** "AAAA-MM" desplazado `delta` meses. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

type Totals = { count: number; net: number; tax: number; total: number };
const zero = (): Totals => ({ count: 0, net: 0, tax: 0, total: 0 });
const addTo = (t: Totals, r: { count: bigint | number; net: Prisma.Decimal | null; tax: Prisma.Decimal | null; total: Prisma.Decimal | null }) => {
  t.count += Number(r.count); t.net += Number(r.net ?? 0); t.tax += Number(r.tax ?? 0); t.total += Number(r.total ?? 0);
};
const round = (t: Totals): Totals => ({ count: t.count, net: Math.round(t.net), tax: Math.round(t.tax), total: Math.round(t.total) });

/**
 * IVA estimado de un mes con lo registrado en el sistema: débito = IVA de boletas y facturas
 * emitidas − IVA de notas de crédito (por mes en horario de Chile); crédito = IVA de las facturas
 * de compra ingresadas (por su fecha) − IVA de las devoluciones a proveedor (por su día en Chile,
 * sin las anuladas). Resultado = débito − crédito (negativo = remanente a favor).
 * Trae el mes por local y los 6 meses hasta el pedido. No reemplaza al F29 del contador.
 */
export class VatService {
  constructor(private readonly prisma: PrismaClient) {}

  async month(branchIds: string[], month: string) {
    const first = shiftMonth(month, -5), after = shiftMonth(month, 1);
    const months = Array.from({ length: 6 }, (_, i) => shiftMonth(first, i));
    const branches = await this.prisma.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    type SaleRow = { month: string; docType: string; branchId: string; count: bigint; net: Prisma.Decimal | null; tax: Prisma.Decimal | null; total: Prisma.Decimal | null };
    type BuyRow = { month: string; branchId: string; count: bigint; net: Prisma.Decimal | null; tax: Prisma.Decimal | null; total: Prisma.Decimal | null };
    const [sales, purchases, returns] = branchIds.length === 0 ? [[], [], []] as [SaleRow[], BuyRow[], BuyRow[]] : await Promise.all([
      this.prisma.$queryRaw<SaleRow[]>`
        SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS month,
               "docType"::text AS "docType", "branchId", count(*) AS count, sum(subtotal) AS net, sum(tax) AS tax, sum(total) AS total
        FROM sales_documents
        WHERE status = 'ISSUED' AND "branchId" = ANY(${branchIds}::text[])
          AND "createdAt" >= ${chileDayStart(`${first}-01`)} AND "createdAt" < ${chileDayStart(`${after}-01`)}
        GROUP BY 1, 2, 3`,
      this.prisma.$queryRaw<BuyRow[]>`
        SELECT to_char("invoiceDate", 'YYYY-MM') AS month, "branchId", count(*) AS count, sum(subtotal) AS net, sum(tax) AS tax, sum(total) AS total
        FROM purchase_invoices
        WHERE "branchId" = ANY(${branchIds}::text[])
          AND "invoiceDate" >= ${new Date(`${first}-01T00:00:00Z`)} AND "invoiceDate" < ${new Date(`${after}-01T00:00:00Z`)}
        GROUP BY 1, 2`,
      this.prisma.$queryRaw<BuyRow[]>`
        SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS month, "branchId",
               count(*) AS count, sum(subtotal) AS net, sum(tax) AS tax, sum(total) AS total
        FROM supplier_returns
        WHERE "voidedAt" IS NULL AND "branchId" = ANY(${branchIds}::text[])
          AND "createdAt" >= ${chileDayStart(`${first}-01`)} AND "createdAt" < ${chileDayStart(`${after}-01`)}
        GROUP BY 1, 2`,
    ]);

    const build = (filter: (r: { month: string; branchId: string }) => boolean) => {
      const boletas = zero(), facturas = zero(), creditNotes = zero(), bought = zero(), returned = zero();
      for (const r of sales.filter(filter)) addTo(r.docType === 'BOLETA' ? boletas : r.docType === 'FACTURA' ? facturas : creditNotes, r);
      for (const r of purchases.filter(filter)) addTo(bought, r);
      for (const r of returns.filter(filter)) addTo(returned, r);
      const debit = Math.round(boletas.tax + facturas.tax - creditNotes.tax);
      const credit = Math.round(bought.tax - returned.tax);
      return {
        sales: { boletas: round(boletas), facturas: round(facturas), creditNotes: round(creditNotes) },
        purchases: round(bought),
        supplierReturns: round(returned),
        netSales: Math.round(boletas.net + facturas.net - creditNotes.net),
        debit, credit, result: debit - credit,
      };
    };
    const current = build((r) => r.month === month);
    return {
      month, branches,
      ...current,
      byBranch: branches.map((b) => {
        const t = build((r) => r.month === month && r.branchId === b.id);
        return { branchId: b.id, branchName: b.name, netSales: t.netSales, debit: t.debit, credit: t.credit, result: t.result };
      }),
      history: months.map((m) => {
        const t = build((r) => r.month === m);
        return { month: m, netSales: t.netSales, debit: t.debit, credit: t.credit, result: t.result };
      }),
    };
  }
}
