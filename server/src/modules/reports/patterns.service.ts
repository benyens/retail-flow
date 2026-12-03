import type { PrismaClient } from "@prisma/client";
import { chileDayStart } from "./report.service.js";

const n = (v: unknown) => Number(v ?? 0);
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Ventas por hora y día de la semana (horario de Chile) y desempeño por cajero/a en un rango.
 * Boletas y facturas emitidas; las notas de crédito van aparte (devoluciones).
 */
export class PatternsService {
  constructor(private readonly prisma: PrismaClient) {}

  async report(branchIds: string[], from: string, to: string) {
    const start = chileDayStart(from), end = chileDayStart(dayAfter(to));
    const [cells, docs, lines, sessions] = await Promise.all([
      this.prisma.$queryRaw<{ dow: number; hour: number; tickets: bigint; sales: unknown }[]>`
        SELECT EXTRACT(ISODOW FROM t)::int AS dow, EXTRACT(HOUR FROM t)::int AS hour, COUNT(*) AS tickets, SUM(total) AS sales
        FROM (SELECT ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Santiago') AS t, total FROM sales_documents
              WHERE "branchId" = ANY(${branchIds}::text[]) AND status = 'ISSUED' AND "docType" <> 'CREDIT_NOTE'
                AND "createdAt" >= ${start} AND "createdAt" < ${end}) s
        GROUP BY 1, 2`,
      this.prisma.$queryRaw<{ user_id: string; tickets: bigint; sales: unknown; refunds: bigint; refunds_total: unknown; voided: bigint }[]>`
        SELECT "createdBy" AS user_id,
          COUNT(*) FILTER (WHERE status = 'ISSUED' AND "docType" <> 'CREDIT_NOTE') AS tickets,
          SUM(total) FILTER (WHERE status = 'ISSUED' AND "docType" <> 'CREDIT_NOTE') AS sales,
          COUNT(*) FILTER (WHERE status = 'ISSUED' AND "docType" = 'CREDIT_NOTE') AS refunds,
          SUM(total) FILTER (WHERE status = 'ISSUED' AND "docType" = 'CREDIT_NOTE') AS refunds_total,
          COUNT(*) FILTER (WHERE status = 'VOID_INTERNAL') AS voided
        FROM sales_documents
        WHERE "branchId" = ANY(${branchIds}::text[]) AND "createdAt" >= ${start} AND "createdAt" < ${end}
        GROUP BY 1`,
      this.prisma.$queryRaw<{ user_id: string; discounts: unknown; promos: unknown }[]>`
        SELECT d."createdBy" AS user_id,
          SUM(l."discountAmount" - COALESCE(l."promoDiscount", 0)) AS discounts, SUM(COALESCE(l."promoDiscount", 0)) AS promos
        FROM sales_lines l JOIN sales_documents d ON d.id = l."salesDocumentId"
        WHERE d."branchId" = ANY(${branchIds}::text[]) AND d.status = 'ISSUED' AND d."docType" <> 'CREDIT_NOTE'
          AND d."createdAt" >= ${start} AND d."createdAt" < ${end}
        GROUP BY 1`,
      this.prisma.$queryRaw<{ user_id: string; closings: bigint; difference: unknown; missing: unknown }[]>`
        SELECT s."userId" AS user_id, COUNT(*) AS closings, SUM(s.difference) AS difference, SUM(LEAST(s.difference, 0)) AS missing
        FROM cash_sessions s JOIN cash_registers r ON r.id = s."cashRegisterId"
        WHERE r."branchId" = ANY(${branchIds}::text[]) AND s.status = 'CLOSED' AND s."closedAt" >= ${start} AND s."closedAt" < ${end}
        GROUP BY 1`,
    ]);

    const heatmap = cells.map((c) => ({ dow: c.dow, hour: c.hour, tickets: n(c.tickets), sales: Math.round(n(c.sales)) }));
    const byHour = Array.from({ length: 24 }, (_, hour) => {
      const at = heatmap.filter((c) => c.hour === hour);
      return { hour, tickets: at.reduce((s, c) => s + c.tickets, 0), sales: at.reduce((s, c) => s + c.sales, 0) };
    });
    const byWeekday = Array.from({ length: 7 }, (_, i) => {
      const at = heatmap.filter((c) => c.dow === i + 1);
      return { dow: i + 1, tickets: at.reduce((s, c) => s + c.tickets, 0), sales: at.reduce((s, c) => s + c.sales, 0) };
    });
    const tickets = byHour.reduce((s, h) => s + h.tickets, 0), sales = byHour.reduce((s, h) => s + h.sales, 0);

    const userIds = [...new Set([...docs.map((d) => d.user_id), ...sessions.map((s) => s.user_id)])];
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, role: true } });
    const cashiers = userIds.map((id) => {
      const d = docs.find((x) => x.user_id === id), l = lines.find((x) => x.user_id === id), s = sessions.find((x) => x.user_id === id);
      const u = users.find((x) => x.id === id);
      const t = n(d?.tickets), total = Math.round(n(d?.sales));
      return {
        userId: id, name: u?.name ?? "(sin nombre)", role: u?.role ?? "CASHIER",
        tickets: t, sales: total, average: t ? Math.round(total / t) : 0,
        discounts: Math.round(n(l?.discounts)), promoDiscounts: Math.round(n(l?.promos)),
        refunds: n(d?.refunds), refundsTotal: Math.round(n(d?.refunds_total)), voided: n(d?.voided),
        closings: n(s?.closings), cashDifference: Math.round(n(s?.difference)), cashMissing: Math.round(n(s?.missing)),
      };
    }).sort((a, b) => b.sales - a.sales);

    return { from, to, totals: { tickets, sales, average: tickets ? Math.round(sales / tickets) : 0 }, heatmap, byHour, byWeekday, cashiers };
  }
}
