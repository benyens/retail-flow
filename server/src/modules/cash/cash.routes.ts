import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CashService, CashConflictError, DENOMINATIONS, countTotal } from "./cash.service.js";

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
/**
 * Conteo por denominación (opcional, solo las que se contaron); si viene, tiene que sumar
 * exactamente el monto. `partialRecord`: en zod 4 un `record` con claves enum exige todas.
 */
const cashCount = z.partialRecord(z.enum(DENOMINATIONS), z.number().int().min(0).max(100_000)).optional();
type Count = Partial<Record<string, number>> | undefined;
/** Agrega el error si el conteo no suma el monto declarado. */
const checkCount = (amount: number, count: Count, ctx: z.RefinementCtx) => {
  if (count && countTotal(count) !== amount) {
    ctx.addIssue({ code: "custom", path: ["count"], message: `El conteo de billetes suma ${pesos(countTotal(count))} y el monto es ${pesos(amount)}` });
  }
};
const openSessionSchema = z.object({ cashRegisterId: z.string().min(1), initialFund: z.number().finite().nonnegative(), count: cashCount })
  .superRefine((b, ctx) => checkCount(b.initialFund, b.count, ctx));
const closeSessionSchema = z.object({
  declaredCash: z.number().finite().nonnegative(), notes: z.string().max(500).optional(), count: cashCount,
  /** Total del cierre de la máquina de tarjetas (opcional). */
  cardDeclared: z.number().int("El total de la máquina va en pesos, sin decimales").min(0).max(1_000_000_000).optional(),
})
  .superRefine((b, ctx) => checkCount(b.declaredCash, b.count, ctx));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)");
const createMovementSchema = z.object({
  type: z.enum(["IN", "OUT"]),
  concept: z.enum(["WITHDRAW_TO_SAFE", "PETTY_CASH_EXPENSE", "ADVANCE_EMPLOYEE", "BONUS_AGUINALDO", "REFUND_CUSTOMER", "OTHER"]),
  amount: z.number().finite().positive(),
  reason: z.string().min(1),
  employeeId: z.string().optional(),
}).superRefine((m, ctx) => {
  // Un anticipo o bono es plata que sale y es de alguien: sin empleado no llegaría a su liquidación.
  if (m.concept === "ADVANCE_EMPLOYEE" || m.concept === "BONUS_AGUINALDO") {
    if (!m.employeeId) ctx.addIssue({ code: "custom", path: ["employeeId"], message: "Elige a qué empleado se le entrega" });
    if (m.type !== "OUT") ctx.addIssue({ code: "custom", path: ["type"], message: "Un anticipo o bono es una salida de caja" });
  }
});

export async function cashRoutes(fastify: FastifyInstance) {
  const service = new CashService(fastify.prisma);
  const ro = [fastify.authenticate];

  function handleError(err: unknown, reply: import("fastify").FastifyReply, request: import("fastify").FastifyRequest) {
    if (err instanceof CashConflictError) return reply.status(err.statusCode).send({ error: "CASH_CONFLICT", message: err.message });
    request.log.error(err);
    return reply.status(500).send({ error: "INTERNAL_ERROR" });
  }

  fastify.post("/api/v1/cash-sessions", { preHandler: ro }, async (request, reply) => {
    const parsed = openSessionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    try {
      const session = await service.openSession(parsed.data.cashRegisterId, request.user.sub, parsed.data.initialFund, parsed.data.count);
      return reply.status(201).send(session);
    } catch (err) { return handleError(err, reply, request); }
  });

  fastify.get("/api/v1/cash-sessions/open", { preHandler: ro }, async (request, reply) => {
    const { branchId } = request.query as { branchId?: string };
    if (!branchId) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "branchId es requerido" });
    return service.listOpenSessions(branchId);
  });

  // Historial de cierres (ADMIN/MANAGER): por local o de todos los del usuario.
  fastify.get("/api/v1/cash-sessions", { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] }, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1).optional(), from: day, to: day }).refine((q) => q.from <= q.to, "Rango inválido").safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    const { branchId, from, to } = parsed.data;
    return service.listClosedSessions(branchId ? [branchId] : request.user.branchIds, from, to);
  });

  fastify.get("/api/v1/cash-sessions/current", { preHandler: ro }, async (request, reply) => {
    const { cashRegisterId } = request.query as { cashRegisterId?: string };
    if (!cashRegisterId) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "cashRegisterId es requerido" });
    return service.getCurrentSession(cashRegisterId, request.user.role === "CASHIER" ? request.user.sub : undefined);
  });

  fastify.post("/api/v1/cash-sessions/:id/close", { preHandler: ro }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = closeSessionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    try {
      const session = await service.closeSession(id, parsed.data.declaredCash, parsed.data.notes, request.user.sub, parsed.data.count, parsed.data.cardDeclared);
      return reply.status(200).send(session);
    } catch (err) { return handleError(err, reply, request); }
  });

  fastify.get("/api/v1/cash-sessions/:id/summary", { preHandler: ro }, async (request) => {
    const { id } = request.params as { id: string };
    return service.getSessionSummary(id);
  });

  fastify.post(
    "/api/v1/cash-sessions/:id/movements",
    { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = createMovementSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
      try {
        const { type, concept, amount, reason, employeeId } = parsed.data;
        const movement = await service.createMovement(id, type, concept, amount, reason, request.user.sub, employeeId);
        return reply.status(201).send(movement);
      } catch (err) { return handleError(err, reply, request); }
    },
  );

  fastify.get("/api/v1/cash-sessions/:id/movements", { preHandler: ro }, async (request) => {
    const { id } = request.params as { id: string };
    return service.getSessionMovements(id);
  });
}
