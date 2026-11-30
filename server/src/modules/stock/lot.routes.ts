import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { LotConflictError, LotNotFoundError, LotService } from "./lot.service.js";

export const expiryDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)")
  .refine((d) => d >= "2000-01-01" && d <= "2099-12-31" && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Fecha de vencimiento inválida");
const quantity = z.number().finite().positive().max(1_000_000).transform((n) => Math.round(n * 1000) / 1000)
  .refine((n) => n > 0, "La cantidad debe ser mayor a 0");
const notes = z.string().trim().max(200);

const listQuery = z.object({
  branchId: z.string().min(1).optional(),
  status: z.enum(["review", "expired", "open", "all"]).default("review"),
  days: z.coerce.number().int().min(0).max(365).default(30),
});
const createSchema = z.object({ branchId: z.string().min(1), variantId: z.string().min(1), expiryDate: expiryDay, quantity, notes: notes.optional() });
const writeOffSchema = z.object({ quantity, notes: notes.optional() });
const updateSchema = z.object({
  quantity: z.number().finite().min(0).max(1_000_000).transform((n) => Math.round(n * 1000) / 1000).optional(),
  expiryDate: expiryDay.optional(),
  notes: notes.nullable().optional(),
}).refine((p) => p.quantity !== undefined || p.expiryDate !== undefined || p.notes !== undefined, "Nada que cambiar");

function handle(reply: FastifyReply, err: unknown) {
  if (err instanceof LotNotFoundError) return reply.status(404).send({ error: "NOT_FOUND", message: err.message });
  if (err instanceof LotConflictError) return reply.status(409).send({ error: "CONFLICT", message: err.message });
  throw err;
}
const invalid = (reply: FastifyReply, error: z.ZodError) =>
  reply.status(422).send({ error: "VALIDATION_ERROR", message: error.issues[0]?.message, issues: error.flatten() });

/** Vencimientos: lotes de facturas de compra o anotados a mano (ADMIN/MANAGER). */
export async function lotRoutes(fastify: FastifyInstance) {
  const service = new LotService(fastify.prisma);
  const managers = { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] };

  fastify.get("/api/v1/stock-lots", managers, async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { branchId, status, days } = parsed.data;
    return service.list(branchId ? [branchId] : request.user.branchIds, status, days);
  });

  fastify.post("/api/v1/stock-lots", managers, async (request, reply) => {
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try {
      return reply.status(201).send(await service.create(parsed.data, request.user.sub));
    } catch (err) { return handle(reply, err); }
  });

  fastify.post("/api/v1/stock-lots/:id/write-off", managers, async (request, reply) => {
    const parsed = writeOffSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try {
      return await service.writeOff((request.params as { id: string }).id, parsed.data, request.user.sub);
    } catch (err) { return handle(reply, err); }
  });

  fastify.put("/api/v1/stock-lots/:id", managers, async (request, reply) => {
    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try {
      return await service.update((request.params as { id: string }).id, parsed.data, request.user.sub);
    } catch (err) { return handle(reply, err); }
  });

  fastify.post("/api/v1/stock-lots/:id/close", managers, async (request, reply) => {
    try {
      return await service.close((request.params as { id: string }).id, request.user.sub);
    } catch (err) { return handle(reply, err); }
  });
}
