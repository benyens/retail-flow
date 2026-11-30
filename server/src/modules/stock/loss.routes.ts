import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { LossConflictError, LossNotFoundError, LossService } from "./loss.service.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)");
const reason = z.enum(["EXPIRED", "DAMAGED", "THEFT", "INTERNAL_USE", "OTHER"]);
const registerSchema = z.object({
  branchId: z.string().min(1),
  reason,
  notes: z.string().trim().max(300).optional(),
  lines: z.array(z.object({
    variantId: z.string().min(1).max(64),
    quantity: z.number().finite().positive("La cantidad debe ser mayor a 0").max(1_000_000),
  })).min(1, "Agrega al menos un producto").max(100, "Máximo 100 productos por vez"),
});
const reportSchema = z.object({ branchId: z.string().min(1).optional(), from: day, to: day, reason: reason.optional() })
  .refine((q) => q.from <= q.to, "La fecha inicial debe ser anterior a la final")
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 366, "El período máximo es de un año");

function handle(reply: FastifyReply, err: unknown) {
  if (err instanceof LossNotFoundError) return reply.status(404).send({ error: "NOT_FOUND", message: err.message });
  if (err instanceof LossConflictError) return reply.status(409).send({ error: "CONFLICT", message: err.message });
  throw err;
}

/** Mermas: solo ADMIN/MANAGER y en sus locales (AccessService: `branchId` y `/stock-losses/:id`). */
export async function lossRoutes(fastify: FastifyInstance) {
  const service = new LossService(fastify.prisma);
  const managers = { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] };

  fastify.get("/api/v1/stock-losses", managers, async (request, reply) => {
    const parsed = reportSchema.safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    const { branchId, from, to, reason: r } = parsed.data;
    return service.report(branchId ? [branchId] : request.user.branchIds, from, to, r);
  });

  fastify.post("/api/v1/stock-losses", managers, async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    try { return reply.status(201).send(await service.register(parsed.data, request.user.sub)); } catch (err) { return handle(reply, err); }
  });

  fastify.post("/api/v1/stock-losses/:id/void", managers, async (request, reply) => {
    try { return await service.void((request.params as { id: string }).id, request.user.sub); } catch (err) { return handle(reply, err); }
  });
}
