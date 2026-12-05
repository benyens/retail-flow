import { AuditService } from "../reports/audit.service.js";
import { chileDay, chileDayStart } from "../reports/report.service.js";
import type { Prisma, PrismaClient } from "@prisma/client";

/** Billetes y monedas chilenos en circulación (el efectivo se redondea a $10). */
export const DENOMINATIONS = ["20000", "10000", "5000", "2000", "1000", "500", "100", "50", "10"] as const;
export type CashCount = Partial<Record<(typeof DENOMINATIONS)[number], number>>;
export const countTotal = (count: CashCount) => Object.entries(count).reduce((sum, [d, n]) => sum + Number(d) * (n ?? 0), 0);
/** Solo las denominaciones con cantidad; null si no se contó. */
const storedCount = (count?: CashCount) => (count ? (Object.fromEntries(Object.entries(count).filter(([, n]) => (n ?? 0) > 0)) as Prisma.InputJsonObject) : undefined);

function toCashSessionDTO(s: {
  id: string; cashRegisterId: string; userId: string; openedAt: Date; closedAt: Date | null;
  initialFund: unknown; expectedCash: unknown; declaredCash: unknown; difference: unknown;
  status: string; closingNotes: string | null; openingCount?: unknown; closingCount?: unknown;
  cardExpected?: unknown; cardCount?: number | null; cardDeclared?: unknown; cardDifference?: unknown;
}) {
  const money = (v: unknown) => (v != null ? Number(v) : undefined);
  return {
    id: s.id, cashRegisterId: s.cashRegisterId, userId: s.userId,
    openedAt: s.openedAt.toISOString(), closedAt: s.closedAt ? s.closedAt.toISOString() : undefined,
    initialFund: Number(s.initialFund), expectedCash: Number(s.expectedCash),
    declaredCash: s.declaredCash != null ? Number(s.declaredCash) : undefined,
    difference: s.difference != null ? Number(s.difference) : undefined,
    status: s.status, closingNotes: s.closingNotes ?? undefined,
    openingCount: (s.openingCount as Record<string, number> | null) ?? undefined,
    closingCount: (s.closingCount as Record<string, number> | null) ?? undefined,
    cardExpected: money(s.cardExpected), cardCount: s.cardCount ?? undefined,
    cardDeclared: money(s.cardDeclared), cardDifference: money(s.cardDifference),
  };
}

function toCashMovementDTO(m: {
  id: string; cashSessionId: string; type: string; concept: string; amount: unknown; reason: string;
  employeeId: string | null; authorizedBy: string | null; createdAt: Date;
}) {
  return {
    id: m.id, cashSessionId: m.cashSessionId, type: m.type, concept: m.concept, amount: Number(m.amount),
    reason: m.reason, employeeId: m.employeeId ?? undefined, authorizedBy: m.authorizedBy ?? undefined,
    createdAt: m.createdAt.toISOString(),
  };
}

const PAYMENT_METHODS = ["CASH", "CARD", "TRANSFER", "CHECK", "OTHER", "ACCOUNT"] as const;
const DOC_TYPES = ["BOLETA", "FACTURA", "CREDIT_NOTE"] as const;

export class CashConflictError extends Error {
  readonly statusCode = 409;
}

export class CashService {
  constructor(private readonly prisma: PrismaClient) {}

  async openSession(cashRegisterId: string, userId: string, initialFund: number, count?: CashCount) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const existingOpen = await tx.cashSession.findFirst({ where: { cashRegisterId, status: "OPEN" } });
          if (existingOpen) {
            const owner = await tx.user.findUnique({ where: { id: existingOpen.userId }, select: { name: true } });
            const since = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(existingOpen.openedAt);
            throw new CashConflictError(`Esta caja ya está abierta por ${owner?.name ?? "otra persona"} desde el ${since}. Elige otra caja o pide que la cierre esa persona o un encargado.`);
          }
          const session = await tx.cashSession.create({
            data: { cashRegisterId, userId, initialFund, expectedCash: initialFund, status: "OPEN", openingCount: storedCount(count) },
          });
          await AuditService.log(tx, { userId, action: "OPEN_CASH", entityType: "CashSession", entityId: session.id, afterData: toCashSessionDTO(session) });
          return toCashSessionDTO(session);
        },
        { isolationLevel: "Serializable" },
      );
    } catch (err) {
      if (err instanceof CashConflictError) throw err;
      const code = (err as { meta?: { code?: string } })?.meta?.code ?? (err as { code?: string })?.code;
      if (code === "40001" || code === "P2034") throw new CashConflictError("Ya existe una sesión de caja abierta para esta caja registradora");
      throw err;
    }
  }

  /** Sesiones abiertas de una sucursal, con quién la abrió y lo vendido hasta ahora. */
  async listOpenSessions(branch: string | string[]) {
    const branchIds = Array.isArray(branch) ? branch : [branch];
    const sessions = await this.prisma.cashSession.findMany({
      where: { status: "OPEN", cashRegister: { branchId: { in: branchIds } } },
      include: { cashRegister: { select: { name: true, branchId: true, branch: { select: { name: true } } } } },
      orderBy: { openedAt: "asc" },
    });
    return this.withNamesAndTotals(sessions);
  }

  /** Cierres de caja entre dos días (AAAA-MM-DD, por hora de cierre en Chile), del más nuevo al más antiguo. */
  async listClosedSessions(branchIds: string[], from: string, to: string) {
    const dayAfter = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const sessions = await this.prisma.cashSession.findMany({
      where: { status: "CLOSED", cashRegister: { branchId: { in: branchIds } }, closedAt: { gte: chileDayStart(from), lt: chileDayStart(dayAfter) } },
      include: { cashRegister: { select: { name: true, branchId: true, branch: { select: { name: true } } } } },
      orderBy: { closedAt: "desc" }, take: 500,
    });
    return this.withNamesAndTotals(sessions);
  }

  private async withNamesAndTotals<T extends Parameters<typeof toCashSessionDTO>[0] & { cashRegister: { name: string; branchId: string; branch: { name: string } } }>(sessions: T[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: sessions.map(s => s.userId) } }, select: { id: true, name: true } });
    const userName = new Map(users.map(u => [u.id, u.name]));
    const totals = await this.prisma.salesDocument.groupBy({
      by: ["cashSessionId", "docType"],
      where: { cashSessionId: { in: sessions.map(s => s.id) }, status: "ISSUED" },
      _sum: { total: true }, _count: { _all: true },
    });
    return sessions.map((s) => {
      const mine = totals.filter(t => t.cashSessionId === s.id);
      const sales = mine.filter(t => t.docType !== "CREDIT_NOTE");
      const refunds = mine.filter(t => t.docType === "CREDIT_NOTE").reduce((n, t) => n + Number(t._sum.total ?? 0), 0);
      return {
        ...toCashSessionDTO(s), registerName: s.cashRegister.name, branchId: s.cashRegister.branchId, branchName: s.cashRegister.branch.name, userName: userName.get(s.userId) ?? "",
        salesCount: sales.reduce((n, t) => n + t._count._all, 0),
        salesNet: sales.reduce((n, t) => n + Number(t._sum.total ?? 0), 0) - refunds,
      };
    });
  }

  async getCurrentSession(cashRegisterId: string, userId?: string) {
    const session = await this.prisma.cashSession.findFirst({ where: { cashRegisterId, status: "OPEN", userId }, orderBy: { openedAt: "desc" } });
    return session ? toCashSessionDTO(session) : null;
  }

  /**
   * Cierra con el efectivo contado y, si se anotó, el total de la máquina de tarjetas. Lo cobrado con
   * tarjeta según el sistema se calcula aquí, con la sesión bloqueada, y queda guardado aunque no se
   * haya anotado la máquina.
   */
  async closeSession(sessionId: string, declaredCash: number, notes: string | undefined, performedBy: string, count?: CashCount, cardDeclared?: number) {
    return this.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM cash_sessions WHERE id = ${sessionId} FOR UPDATE`;
    const session = await tx.cashSession.findUniqueOrThrow({ where: { id: sessionId } });
    if (session.status !== "OPEN") throw new CashConflictError("La sesión ya está cerrada");
    const difference = Math.round(declaredCash - Number(session.expectedCash));
    const card = await this.cardTotals(tx, sessionId);
    const updated = await tx.cashSession.update({
      where: { id: sessionId },
      data: {
        status: "CLOSED", closedAt: new Date(), declaredCash, difference, closingNotes: notes, closingCount: storedCount(count),
        cardExpected: card.total, cardCount: card.payments,
        cardDeclared: cardDeclared ?? null, cardDifference: cardDeclared == null ? null : Math.round(cardDeclared - card.total),
      },
    });
    await AuditService.log(tx, { userId: performedBy, action: "CLOSE_CASH", entityType: "CashSession", entityId: sessionId, beforeData: toCashSessionDTO(session), afterData: toCashSessionDTO(updated) });
    return toCashSessionDTO(updated);
    });
  }

  /**
   * Cobrado con tarjeta en la sesión: ventas − devoluciones a tarjeta (solo documentos
   * emitidos) más los abonos de fiado con tarjeta recibidos en esta caja, que también pasan
   * por la máquina. `payments` cuenta los vouchers (ventas y abonos).
   */
  private async cardTotals(db: PrismaClient | Prisma.TransactionClient, sessionId: string) {
    const [row] = await db.$queryRaw<{ total: Prisma.Decimal | null; payments: bigint }[]>`
      SELECT SUM(CASE WHEN d."docType" = 'CREDIT_NOTE' THEN -p.amount ELSE p.amount END) AS total,
             COUNT(*) FILTER (WHERE d."docType" <> 'CREDIT_NOTE') AS payments
      FROM payments p JOIN sales_documents d ON d.id = p."salesDocumentId"
      WHERE d."cashSessionId" = ${sessionId} AND d.status = 'ISSUED' AND p.method = 'CARD'`;
    const abonos = await this.cardAbonos(db, sessionId);
    return { total: Number(row?.total ?? 0) + abonos.total, payments: Number(row?.payments ?? 0) + abonos.count };
  }

  /** Abonos de fiado con tarjeta recibidos en la sesión (las entradas guardan el abono en negativo). */
  private async cardAbonos(db: PrismaClient | Prisma.TransactionClient, sessionId: string) {
    const [row] = await db.$queryRaw<{ total: Prisma.Decimal | null; count: bigint }[]>`
      SELECT SUM(-amount) AS total, COUNT(*) AS count FROM customer_account_entries
      WHERE "cashSessionId" = ${sessionId} AND type = 'PAYMENT' AND method = 'CARD'`;
    return { total: Number(row?.total ?? 0), count: Number(row?.count ?? 0) };
  }

  async getSessionSummary(sessionId: string) {
    const session = await this.prisma.cashSession.findUniqueOrThrow({
      where: { id: sessionId }, include: { cashRegister: { select: { name: true, branch: { select: { name: true } } } } },
    });
    const owner = await this.prisma.user.findUnique({ where: { id: session.userId }, select: { name: true } });
    const documents = await this.prisma.salesDocument.findMany({
      where: { cashSessionId: sessionId, status: "ISSUED" },
      include: { payments: true },
    });
    const movements = await this.prisma.cashMovement.findMany({ where: { cashSessionId: sessionId }, orderBy: { createdAt: "asc" } });
    const abonos = await this.cardAbonos(this.prisma, sessionId);

    const byPaymentMethod = Object.fromEntries(PAYMENT_METHODS.map((m) => [m, 0])) as Record<string, number>;
    const byDocType = Object.fromEntries(DOC_TYPES.map((t) => [t, 0])) as Record<string, number>;

    let totalSales = 0;
    for (const doc of documents) {
      const sign = doc.docType === "CREDIT_NOTE" ? -1 : 1;
      totalSales += sign * Number(doc.total);
      byDocType[doc.docType] = (byDocType[doc.docType] ?? 0) + sign * Number(doc.total);
      for (const payment of doc.payments) {
        byPaymentMethod[payment.method] = (byPaymentMethod[payment.method] ?? 0) + sign * Number(payment.amount);
      }
    }

    return {
      session: toCashSessionDTO(session), totalSales, totalTransactions: documents.length, byPaymentMethod, byDocType,
      registerName: session.cashRegister.name, branchName: session.cashRegister.branch.name, userName: owner?.name ?? "",
      totalCashSales: byPaymentMethod.CASH ?? 0, totalCardSales: byPaymentMethod.CARD ?? 0,
      totalCardCount: documents.filter((d) => d.docType !== "CREDIT_NOTE").reduce((n, d) => n + d.payments.filter((p) => p.method === "CARD").length, 0),
      totalCardAbonos: abonos.total, cardAbonoCount: abonos.count,
      totalTransferSales: byPaymentMethod.TRANSFER ?? 0,
      totalOtherSales: (byPaymentMethod.CHECK ?? 0) + (byPaymentMethod.OTHER ?? 0),
      totalAccountSales: byPaymentMethod.ACCOUNT ?? 0,
      movements: movements.map(toCashMovementDTO), expectedCash: Number(session.expectedCash),
    };
  }

  async createMovement(sessionId: string, type: "IN" | "OUT", concept: string, amount: number, reason: string, authorizedBy: string, employeeId?: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM cash_sessions WHERE id = ${sessionId} FOR UPDATE`;
      const session = await tx.cashSession.findUniqueOrThrow({ where: { id: sessionId } });
      if (session.status !== "OPEN") throw new CashConflictError("La sesión de caja no está abierta");

      await tx.cashSession.update({
        where: { id: sessionId },
        data: { expectedCash: type === "IN" ? { increment: amount } : { decrement: amount } },
      });

      const movement = await tx.cashMovement.create({
        data: { cashSessionId: sessionId, type, concept: concept as never, amount, reason, employeeId, authorizedBy },
      });

      if ((concept === "ADVANCE_EMPLOYEE" || concept === "BONUS_AGUINALDO") && employeeId) {
        const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { isActive: true, name: true } });
        if (!employee) throw new CashConflictError("El empleado no existe");
        if (!employee.isActive) throw new CashConflictError(`${employee.name} está inactivo`);
        // El día de la entrega en Chile decide el mes de la liquidación en que se descuenta.
        await tx.employeeAdvance.create({
          data: {
            employeeId, cashSessionId: sessionId, cashMovementId: movement.id, method: "CASH",
            type: concept === "ADVANCE_EMPLOYEE" ? "ADVANCE" : "BONUS", amount, reason,
            paidAt: new Date(`${chileDay(new Date())}T00:00:00Z`), createdBy: authorizedBy,
          },
        });
      }

      await AuditService.log(tx, { userId: authorizedBy, action: "CASH_MOVEMENT", entityType: "CashMovement", entityId: movement.id, afterData: toCashMovementDTO(movement) });
      return toCashMovementDTO(movement);
    });
  }

  async getSessionMovements(sessionId: string) {
    const movements = await this.prisma.cashMovement.findMany({ where: { cashSessionId: sessionId }, orderBy: { createdAt: "asc" } });
    return movements.map(toCashMovementDTO);
  }
}
