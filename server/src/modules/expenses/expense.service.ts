import type { ExpenseCategory, Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay } from "../reports/report.service.js";

export class ExpenseNotFoundError extends Error {
  readonly statusCode = 404;
  constructor() { super("El gasto no existe"); }
}

const IVA = 1.19;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** Mes calendario anterior/siguiente de "AAAA-MM". */
const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};

export type ExpenseInput = {
  branchId: string; category: ExpenseCategory; description: string; amount: number; date: string;
  method: "CASH" | "CARD" | "TRANSFER" | "CHECK" | "OTHER"; notes?: string;
};

/**
 * Gastos del local y resultado mensual: ganancia bruta (venta neta − costo, igual que el
 * reporte de ganancia) menos gastos registrados y gastos pagados con plata de la caja
 * (movimientos "gasto de caja chica" y "bono / aguinaldo").
 */
export class ExpenseService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(branchIds: string[], from: string, to: string) {
    const rows = await this.prisma.expense.findMany({
      where: { branchId: { in: branchIds }, date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
      include: { branch: { select: { name: true } } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }], take: 2000,
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.createdBy))] } }, select: { id: true, name: true } });
    const name = new Map(users.map(u => [u.id, u.name]));
    return rows.map(e => ({
      id: e.id, branchId: e.branchId, branchName: e.branch.name, category: e.category, description: e.description,
      amount: Number(e.amount), date: ymd(e.date), method: e.method, notes: e.notes ?? undefined,
      createdAt: e.createdAt.toISOString(), createdByName: name.get(e.createdBy) ?? "",
    }));
  }

  async create(input: ExpenseInput, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const e = await tx.expense.create({
        data: { ...input, description: input.description.trim(), date: new Date(`${input.date}T00:00:00Z`), createdBy: actorId },
      });
      await AuditService.log(tx, { userId: actorId, action: "CREATE_EXPENSE", entityType: "Expense", entityId: e.id, afterData: { ...input } });
      return { id: e.id };
    });
  }

  async remove(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const e = await tx.expense.findUnique({ where: { id } });
      if (!e) throw new ExpenseNotFoundError();
      await tx.expense.delete({ where: { id } });
      await AuditService.log(tx, {
        userId: actorId, action: "DELETE_EXPENSE", entityType: "Expense", entityId: id,
        beforeData: { branchId: e.branchId, category: e.category, description: e.description, amount: Number(e.amount), date: ymd(e.date) },
      });
      return { id };
    });
  }

  /** Branch de un gasto (para revisar acceso antes de borrarlo). */
  async branchOf(id: string) {
    return (await this.prisma.expense.findUnique({ where: { id }, select: { branchId: true } }))?.branchId ?? null;
  }

  /** Resultado de `month` (AAAA-MM, horario de Chile) y de los 5 meses anteriores. */
  async results(branchIds: string[], month: string) {
    const first = shiftMonth(month, -5);
    const from = new Date(`${first}-01T00:00:00Z`), to = new Date(`${shiftMonth(month, 1)}-01T00:00:00Z`);
    const monthFrom = new Date(`${month}-01T00:00:00Z`);
    // Ventas: el mes se toma en horario de Chile (un margen de un día cubre el desfase).
    const salesFrom = new Date(from.getTime() - 86_400_000), salesTo = new Date(to.getTime() + 86_400_000);
    const [sales, expenses, byCategory, cash, losses] = await Promise.all([
      this.prisma.$queryRaw<{ month: string; gross: Prisma.Decimal | null; cost: Prisma.Decimal | null; gross_without_cost: Prisma.Decimal | null }[]>`
        SELECT to_char(d."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS month,
          SUM(CASE WHEN d."docType" = 'CREDIT_NOTE' THEN -l.subtotal ELSE l.subtotal END) AS gross,
          SUM(CASE WHEN COALESCE(l."unitCost", v."lastPurchaseCost") IS NULL THEN 0
                   ELSE (CASE WHEN d."docType" = 'CREDIT_NOTE' THEN -1 ELSE 1 END) * l.quantity * COALESCE(l."unitCost", v."lastPurchaseCost") END) AS cost,
          SUM(CASE WHEN COALESCE(l."unitCost", v."lastPurchaseCost") IS NULL
                   THEN (CASE WHEN d."docType" = 'CREDIT_NOTE' THEN -l.subtotal ELSE l.subtotal END) ELSE 0 END) AS gross_without_cost
        FROM sales_lines l JOIN sales_documents d ON d.id = l."salesDocumentId" JOIN variants v ON v.id = l."variantId"
        WHERE d."branchId" = ANY(${branchIds}::text[]) AND d.status = 'ISSUED' AND d."createdAt" >= ${salesFrom} AND d."createdAt" < ${salesTo}
        GROUP BY 1`,
      this.prisma.$queryRaw<{ month: string; total: Prisma.Decimal }[]>`
        SELECT to_char(date, 'YYYY-MM') AS month, SUM(amount) AS total FROM expenses
        WHERE "branchId" = ANY(${branchIds}::text[]) AND date >= ${from} AND date < ${to} GROUP BY 1`,
      this.prisma.$queryRaw<{ category: ExpenseCategory; total: Prisma.Decimal }[]>`
        SELECT category, SUM(amount) AS total FROM expenses
        WHERE "branchId" = ANY(${branchIds}::text[]) AND date >= ${monthFrom} AND date < ${to} GROUP BY 1 ORDER BY 2 DESC`,
      this.prisma.$queryRaw<{ month: string; total: Prisma.Decimal }[]>`
        SELECT to_char(m."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS month, SUM(m.amount) AS total
        FROM cash_movements m JOIN cash_sessions s ON s.id = m."cashSessionId" JOIN cash_registers r ON r.id = s."cashRegisterId"
        WHERE r."branchId" = ANY(${branchIds}::text[]) AND m.type = 'OUT' AND m.concept IN ('PETTY_CASH_EXPENSE', 'BONUS_AGUINALDO')
          AND m."createdAt" >= ${salesFrom} AND m."createdAt" < ${salesTo}
        GROUP BY 1`,
      // Mermas (no anuladas) a su costo del momento; lo que no tenía costo no suma.
      this.prisma.$queryRaw<{ month: string; total: Prisma.Decimal | null }[]>`
        SELECT to_char("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS month, SUM(quantity * "unitCost") AS total
        FROM stock_losses
        WHERE "branchId" = ANY(${branchIds}::text[]) AND "voidedAt" IS NULL AND "createdAt" >= ${salesFrom} AND "createdAt" < ${salesTo}
        GROUP BY 1`,
    ]);
    const salesBy = new Map(sales.map(r => [r.month, r]));
    const expBy = new Map(expenses.map(r => [r.month, Number(r.total)]));
    const cashBy = new Map(cash.map(r => [r.month, Number(r.total)]));
    const lossBy = new Map(losses.map(r => [r.month, Number(r.total ?? 0)]));
    const months = Array.from({ length: 6 }, (_, i) => shiftMonth(first, i)).map(m => {
      const s = salesBy.get(m);
      const gross = Number(s?.gross ?? 0), cost = Number(s?.cost ?? 0), withoutCost = Number(s?.gross_without_cost ?? 0);
      const netRevenue = Math.round(gross / IVA);
      const grossProfit = Math.round((gross - withoutCost) / IVA - cost);
      const registered = expBy.get(m) ?? 0, fromCash = cashBy.get(m) ?? 0, lost = Math.round(lossBy.get(m) ?? 0);
      return {
        month: m, netRevenue, cost: Math.round(cost), grossProfit, netRevenueWithoutCost: Math.round(withoutCost / IVA),
        expenses: Math.round(registered), cashExpenses: Math.round(fromCash), losses: lost, result: Math.round(grossProfit - registered - fromCash - lost),
      };
    });
    const { month: _current, ...current } = months[months.length - 1]!;
    return {
      month, today: chileDay(new Date()), ...current,
      byCategory: byCategory.map(c => ({ category: c.category, amount: Math.round(Number(c.total)) })),
      months,
    };
  }
}
