import type { Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";

/**
 * Fiado / cuenta corriente de clientes. `Customer.balance` es la deuda y solo se mueve con
 * UPDATE atómicos (sumar con tope de cupo, restar sin bajar de cero en los abonos); cada
 * movimiento deja una fila en `customer_account_entries` con el saldo que quedó.
 */
export class AccountConflictError extends Error {
  readonly statusCode = 409;
}
export class AccountNotFoundError extends Error {
  readonly statusCode = 404;
  constructor() { super("El cliente no existe"); }
}

type Tx = Prisma.TransactionClient;
type CustomerRow = {
  id: string; name: string; rut: string; email: string | null; phone: string | null; address: string | null;
  giro?: string | null; comuna?: string | null; city?: string | null;
  creditLimit: Prisma.Decimal | null; balance: Prisma.Decimal;
};
const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

export function toCustomerDTO(c: CustomerRow) {
  return {
    id: c.id, name: c.name, rut: c.rut, email: c.email ?? undefined, phone: c.phone ?? undefined, address: c.address ?? undefined,
    giro: c.giro || undefined, comuna: c.comuna || undefined, city: c.city || undefined,
    creditLimit: c.creditLimit == null ? null : Number(c.creditLimit), balance: Number(c.balance),
  };
}

/** Venta fiada: sube la deuda solo si cabe en el cupo (en la misma sentencia, sin carreras). */
export async function chargeAccount(tx: Tx, input: { customerId: string; branchId: string; amount: number; salesDocumentId: string; createdBy: string }) {
  const rows = await tx.$queryRaw<{ balance: Prisma.Decimal }[]>`
    UPDATE customers SET balance = balance + ${input.amount}::numeric
    WHERE id = ${input.customerId} AND "creditLimit" IS NOT NULL AND balance + ${input.amount}::numeric <= "creditLimit"
    RETURNING balance`;
  if (!rows.length) {
    const c = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!c) throw new AccountConflictError("El cliente de la venta no existe");
    if (c.creditLimit == null) throw new AccountConflictError(`${c.name} no tiene fiado habilitado`);
    const available = Math.max(0, Number(c.creditLimit) - Number(c.balance));
    throw new AccountConflictError(`El fiado supera el cupo de ${c.name}: le quedan ${clp(available)} disponibles`);
  }
  return tx.customerAccountEntry.create({
    data: {
      customerId: input.customerId, branchId: input.branchId, type: "CHARGE", amount: input.amount,
      balanceAfter: rows[0]!.balance, salesDocumentId: input.salesDocumentId, method: "ACCOUNT", createdBy: input.createdBy,
    },
  });
}

/** Devolución o anulación de algo fiado: baja la deuda (puede quedar saldo a favor). */
export async function creditAccount(tx: Tx, input: { customerId: string; branchId: string; amount: number; type: "REFUND" | "VOID"; salesDocumentId: string; createdBy: string; notes?: string }) {
  const rows = await tx.$queryRaw<{ balance: Prisma.Decimal }[]>`
    UPDATE customers SET balance = balance - ${input.amount}::numeric WHERE id = ${input.customerId} RETURNING balance`;
  if (!rows.length) throw new AccountConflictError("El cliente de la venta no existe");
  return tx.customerAccountEntry.create({
    data: {
      customerId: input.customerId, branchId: input.branchId, type: input.type, amount: -input.amount,
      balanceAfter: rows[0]!.balance, salesDocumentId: input.salesDocumentId, method: "ACCOUNT", notes: input.notes, createdBy: input.createdBy,
    },
  });
}

export type PaymentInput = { customerId: string; branchId: string; amount: number; method: "CASH" | "CARD" | "TRANSFER" | "CHECK" | "OTHER"; sessionId?: string; notes?: string };

export class CustomerAccountService {
  constructor(private readonly prisma: PrismaClient) {}

  async list() {
    const customers = await this.prisma.customer.findMany({ orderBy: { name: "asc" } });
    return customers.map(toCustomerDTO);
  }

  async search(q: string) {
    const customers = await this.prisma.customer.findMany({
      where: { OR: [{ name: { contains: q, mode: "insensitive" } }, { rut: { contains: q } }] }, take: 20,
    });
    return customers.map(toCustomerDTO);
  }

  async account(customerId: string, take = 300) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new AccountNotFoundError();
    const entries = await this.prisma.customerAccountEntry.findMany({
      where: { customerId }, orderBy: { createdAt: "desc" }, take, include: { branch: { select: { name: true } } },
    });
    const docIds = entries.map(e => e.salesDocumentId).filter((id): id is string => !!id);
    const [docs, users] = await Promise.all([
      this.prisma.salesDocument.findMany({ where: { id: { in: docIds } }, select: { id: true, folio: true, docType: true } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(entries.map(e => e.createdBy))] } }, select: { id: true, name: true } }),
    ]);
    const docById = new Map(docs.map(d => [d.id, d]));
    const userName = new Map(users.map(u => [u.id, u.name]));
    return {
      customer: toCustomerDTO(customer),
      entries: entries.map(e => ({
        id: e.id, customerId: e.customerId, branchId: e.branchId, branchName: e.branch.name, type: e.type,
        amount: Number(e.amount), balanceAfter: Number(e.balanceAfter), salesDocumentId: e.salesDocumentId ?? undefined,
        folio: e.salesDocumentId ? docById.get(e.salesDocumentId)?.folio ?? undefined : undefined,
        docType: e.salesDocumentId ? docById.get(e.salesDocumentId)?.docType : undefined,
        method: e.method ?? undefined, notes: e.notes ?? undefined, createdAt: e.createdAt.toISOString(),
        createdByName: userName.get(e.createdBy) ?? "",
      })),
    };
  }

  /** Cupo de fiado (null = sin fiado). Bajarlo bajo la deuda solo impide fiar más. */
  async setCreditLimit(customerId: string, creditLimit: number | null, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.customer.findUnique({ where: { id: customerId } });
      if (!before) throw new AccountNotFoundError();
      const updated = await tx.customer.update({ where: { id: customerId }, data: { creditLimit } });
      await AuditService.log(tx, {
        userId: actorId, action: "SET_CUSTOMER_CREDIT", entityType: "Customer", entityId: customerId,
        beforeData: { creditLimit: before.creditLimit == null ? null : Number(before.creditLimit) }, afterData: { creditLimit },
      });
      return toCustomerDTO(updated);
    });
  }

  /** Abono. En efectivo entra a la caja abierta de quien lo recibe (movimiento de caja). */
  async registerPayment(input: PaymentInput, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      if (input.method === "CASH" && !input.sessionId) throw new AccountConflictError("Para recibir efectivo abre la caja: el abono entra a la caja");
      if (input.sessionId) {
        await tx.$queryRaw`SELECT id FROM cash_sessions WHERE id = ${input.sessionId} FOR UPDATE`;
        const session = await tx.cashSession.findUnique({ where: { id: input.sessionId }, include: { cashRegister: { select: { branchId: true } } } });
        if (!session || session.status !== "OPEN") throw new AccountConflictError("La caja no está abierta");
        if (session.userId !== actorId) throw new AccountConflictError("Solo quien abrió la caja puede recibir abonos en ella");
        if (session.cashRegister.branchId !== input.branchId) throw new AccountConflictError("La caja es de otro local");
      }
      const rows = await tx.$queryRaw<{ balance: Prisma.Decimal; name: string }[]>`
        UPDATE customers SET balance = balance - ${input.amount}::numeric
        WHERE id = ${input.customerId} AND balance >= ${input.amount}::numeric
        RETURNING balance, name`;
      if (!rows.length) {
        const c = await tx.customer.findUnique({ where: { id: input.customerId } });
        if (!c) throw new AccountNotFoundError();
        const debt = Number(c.balance);
        throw new AccountConflictError(debt <= 0 ? `${c.name} no tiene deuda` : `El abono supera la deuda de ${c.name} (${clp(debt)})`);
      }
      const { balance, name } = rows[0]!;
      if (input.method === "CASH") {
        await tx.cashSession.update({ where: { id: input.sessionId! }, data: { expectedCash: { increment: input.amount } } });
        await tx.cashMovement.create({
          data: { cashSessionId: input.sessionId!, type: "IN", concept: "ACCOUNT_PAYMENT", amount: input.amount, reason: `Abono de fiado: ${name}`, authorizedBy: actorId },
        });
      }
      const entry = await tx.customerAccountEntry.create({
        data: {
          customerId: input.customerId, branchId: input.branchId, type: "PAYMENT", amount: -input.amount, balanceAfter: balance,
          cashSessionId: input.sessionId ?? null, method: input.method, notes: input.notes, createdBy: actorId,
        },
      });
      await AuditService.log(tx, {
        userId: actorId, action: "ACCOUNT_PAYMENT", entityType: "Customer", entityId: input.customerId,
        afterData: { amount: input.amount, method: input.method, balance: Number(balance), branchId: input.branchId },
      });
      return { id: entry.id, balanceAfter: Number(balance) };
    });
  }

  /** Ajuste manual (saldo inicial de la libreta, corrección). Positivo sube la deuda. */
  async adjust(input: { customerId: string; branchId: string; amount: number; notes: string }, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ balance: Prisma.Decimal }[]>`
        UPDATE customers SET balance = balance + ${input.amount}::numeric WHERE id = ${input.customerId} RETURNING balance`;
      if (!rows.length) throw new AccountNotFoundError();
      const entry = await tx.customerAccountEntry.create({
        data: { customerId: input.customerId, branchId: input.branchId, type: "ADJUSTMENT", amount: input.amount, balanceAfter: rows[0]!.balance, notes: input.notes, createdBy: actorId },
      });
      await AuditService.log(tx, {
        userId: actorId, action: "ACCOUNT_ADJUSTMENT", entityType: "Customer", entityId: input.customerId,
        afterData: { amount: input.amount, notes: input.notes, balance: Number(rows[0]!.balance), branchId: input.branchId },
      });
      return { id: entry.id, balanceAfter: Number(rows[0]!.balance) };
    });
  }

  /** Total por cobrar (clientes con deuda) para el panel de inicio. */
  async receivables() {
    const [row] = await this.prisma.$queryRaw<{ total: Prisma.Decimal | null; customers: bigint }[]>`
      SELECT COALESCE(SUM(balance) FILTER (WHERE balance > 0), 0) AS total, COUNT(*) FILTER (WHERE balance > 0) AS customers FROM customers`;
    return { total: Number(row?.total ?? 0), customers: Number(row?.customers ?? 0) };
  }
}
