import type { StockLossReason } from "@prisma/client";
import type { PrismaClient } from '@prisma/client';
import { ReportService, chileDayStart, nextDay } from './report.service.js';

/**
 * Resumen de un día (horario de Chile) de un local, para imprimir o mandar por WhatsApp: ventas y
 * devoluciones, medios de pago (netos), ganancia bruta estimada, categorías y productos, cajeros,
 * cajas (con cuadratura de efectivo y tarjetas), movimientos de caja, gastos, fiado y compras.
 * Usa los mismos cálculos que el reporte de ventas y el de ganancia, para que los números calcen.
 */
type LossRow = { quantity: unknown; unitCost: unknown; reason: StockLossReason; variant: { name: string; product: { name: string } } };
/** Mermas del día: total a costo, cuántas no tenían costo y las más caras primero. */
function lossSummary(rows: LossRow[]) {
  const items = rows.map((r) => {
    const quantity = Number(r.quantity), cost = r.unitCost == null ? null : Number(r.unitCost);
    const v = r.variant;
    return {
      productName: v.name && v.name !== 'Única' && v.name !== v.product.name ? `${v.product.name} · ${v.name}` : v.product.name,
      quantity, reason: r.reason, value: cost == null ? null : Math.round(quantity * cost),
    };
  });
  return {
    count: items.length,
    value: items.reduce((t, i) => t + (i.value ?? 0), 0),
    withoutCost: items.filter((i) => i.value == null).length,
    items: [...items].sort((a, b) => (b.value ?? -1) - (a.value ?? -1)).slice(0, 10),
  };
}

export class DaySummaryService {
  private readonly reports: ReportService;

  constructor(private readonly prisma: PrismaClient) {
    this.reports = new ReportService(prisma);
  }

  async summary(branchId: string, date: string) {
    const created = { gte: chileDayStart(date), lt: chileDayStart(nextDay(date)) };
    const dayOnly = { gte: new Date(`${date}T00:00:00Z`), lt: new Date(`${nextDay(date)}T00:00:00Z`) };
    const issuedSales = { branchId, status: 'ISSUED' as const, docType: { not: 'CREDIT_NOTE' as const }, createdAt: created };

    const [branch, sales, byCategory, byProduct, taxByType, lineDiscounts, voided, cashierRows, sessions, movements, expenses, account, purchases, losses, offline] = await Promise.all([
      this.prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { name: true } }),
      this.reports.getSalesReport(branchId, { from: date, to: date, limit: 0 }),
      this.reports.getProfitReport([branchId], date, date, 'category'),
      this.reports.getProfitReport([branchId], date, date, 'product'),
      this.prisma.salesDocument.groupBy({ by: ['docType'], where: { branchId, status: 'ISSUED', createdAt: created }, _sum: { subtotal: true, tax: true } }),
      this.prisma.salesLine.aggregate({ where: { salesDocument: issuedSales }, _sum: { discountAmount: true, promoDiscount: true } }),
      this.prisma.salesDocument.aggregate({ where: { branchId, status: 'VOID_INTERNAL', docType: { not: 'CREDIT_NOTE' }, createdAt: created }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.salesDocument.groupBy({ by: ['createdBy'], where: issuedSales, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.cashSession.findMany({
        // Cajas que estuvieron abiertas en algún momento del día.
        where: { cashRegister: { branchId }, openedAt: { lt: created.lt }, OR: [{ closedAt: null }, { closedAt: { gte: created.gte } }] },
        include: { cashRegister: { select: { name: true } } }, orderBy: [{ cashRegister: { name: 'asc' } }, { openedAt: 'asc' }],
      }),
      this.prisma.cashMovement.findMany({
        where: { createdAt: created, cashSession: { cashRegister: { branchId } } },
        include: { cashSession: { select: { cashRegister: { select: { name: true } } } } }, orderBy: { createdAt: 'asc' },
      }),
      this.prisma.expense.findMany({ where: { branchId, date: dayOnly }, orderBy: { createdAt: 'asc' } }),
      this.prisma.customerAccountEntry.groupBy({ by: ['type'], where: { branchId, createdAt: created }, _sum: { amount: true } }),
      this.prisma.purchaseInvoice.aggregate({ where: { branchId, invoiceDate: dayOnly }, _count: { _all: true }, _sum: { total: true } }),
      // Mermas del día que siguen vigentes (las anuladas no cuentan), a su costo del momento.
      this.prisma.stockLoss.findMany({
        where: { branchId, createdAt: created, voidedAt: null },
        include: { variant: { select: { name: true, product: { select: { name: true } } } } }, orderBy: { createdAt: 'asc' },
      }),
      // Ventas hechas sin conexión (llegaron al volver internet) y lo que no calzó en ellas.
      this.prisma.salesDocument.findMany({
        where: { branchId, createdAt: created, offlineAt: { not: null } },
        select: { id: true, folio: true, total: true, offlineIssues: true }, orderBy: { createdAt: 'asc' },
      }),
    ]);

    const userIds = [...new Set([...cashierRows.map((c) => c.createdBy), ...sessions.map((s) => s.userId)])];
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const sign = (docType: string) => (docType === 'CREDIT_NOTE' ? -1 : 1);
    const netWithoutTax = Math.round(taxByType.reduce((t, r) => t + sign(r.docType) * Number(r._sum.subtotal ?? 0), 0));
    const tax = Math.round(taxByType.reduce((t, r) => t + sign(r.docType) * Number(r._sum.tax ?? 0), 0));
    const promoDiscounts = Math.round(Number(lineDiscounts._sum.promoDiscount ?? 0));
    const discounts = Math.round(sales.discounts);
    const money = (v: unknown) => (v == null ? undefined : Number(v));
    const sum = (type: string) => Number(account.find((a) => a.type === type)?._sum.amount ?? 0);

    return {
      branchId, branchName: branch.name, date, generatedAt: new Date().toISOString(),
      sales: {
        tickets: sales.transactions, gross: Math.round(sales.grossSales), refunds: Math.round(sales.refunds), net: Math.round(sales.netSales),
        average: sales.transactions ? Math.round(sales.grossSales / sales.transactions) : 0,
        netWithoutTax, tax, discounts, promoDiscounts, manualDiscounts: Math.max(0, discounts - promoDiscounts),
        voidedCount: voided._count._all, voidedTotal: Math.round(Number(voided._sum.total ?? 0)),
        byDocType: sales.byDocType,
      },
      profit: byCategory.totals,
      payments: Object.fromEntries(Object.entries(sales.byPaymentMethod).map(([k, v]) => [k, Math.round(v)])) as typeof sales.byPaymentMethod,
      categories: [...byCategory.rows].sort((a, b) => b.netRevenue - a.netRevenue).slice(0, 8)
        .map((r) => ({ label: r.label, units: r.units, netRevenue: r.netRevenue, profit: r.profit, marginPct: r.marginPct })),
      products: [...byProduct.rows].sort((a, b) => b.netRevenue - a.netRevenue).slice(0, 10)
        .map((r) => ({ label: r.label, sku: r.sublabel, units: r.units, netRevenue: r.netRevenue })),
      cashiers: cashierRows.map((c) => ({ userId: c.createdBy, name: users.get(c.createdBy) ?? '', tickets: c._count._all, total: Math.round(Number(c._sum.total ?? 0)) }))
        .sort((a, b) => b.total - a.total),
      sessions: sessions.map((s) => ({
        id: s.id, registerName: s.cashRegister.name, userName: users.get(s.userId) ?? '', status: s.status,
        openedAt: s.openedAt.toISOString(), closedAt: s.closedAt?.toISOString(),
        initialFund: Number(s.initialFund), expectedCash: Number(s.expectedCash),
        declaredCash: money(s.declaredCash), difference: money(s.difference),
        cardExpected: money(s.cardExpected), cardDeclared: money(s.cardDeclared), cardDifference: money(s.cardDifference),
      })),
      movements: {
        in: Math.round(movements.filter((m) => m.type === 'IN').reduce((t, m) => t + Number(m.amount), 0)),
        out: Math.round(movements.filter((m) => m.type === 'OUT').reduce((t, m) => t + Number(m.amount), 0)),
        items: movements.map((m) => ({ createdAt: m.createdAt.toISOString(), registerName: m.cashSession.cashRegister.name, type: m.type, concept: m.concept, amount: Number(m.amount), reason: m.reason })),
      },
      expenses: {
        total: Math.round(expenses.reduce((t, e) => t + Number(e.amount), 0)),
        items: expenses.map((e) => ({ category: e.category, description: e.description, amount: Number(e.amount), method: e.method })),
      },
      // Los abonos se guardan en negativo (bajan la deuda): aquí van en positivo.
      account: { charged: Math.round(sum('CHARGE')), paid: Math.round(Math.abs(sum('PAYMENT'))) },
      purchases: { count: purchases._count._all, total: Math.round(Number(purchases._sum.total ?? 0)) },
      losses: lossSummary(losses),
      offline: {
        count: offline.length,
        total: Math.round(offline.reduce((t, d) => t + Number(d.total), 0)),
        toReview: offline.filter((d) => Array.isArray(d.offlineIssues) && d.offlineIssues.length)
          .map((d) => ({ id: d.id, folio: d.folio ?? undefined, total: Number(d.total), issues: d.offlineIssues as string[] })),
      },
    };
  }
}

