import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { QuoteConflictError, QuoteNotFoundError, QuoteService } from "./quote.service.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)");
const quoteSchema = z.object({
  branchId: z.string().min(1),
  customerId: z.string().min(1).nullable().optional(),
  customerName: z.string().trim().max(120).optional(),
  customerContact: z.string().trim().max(120).optional(),
  validUntil: day,
  notes: z.string().trim().max(1000).optional(),
  lines: z.array(z.object({
    variantId: z.string().min(1),
    quantity: z.number().finite().positive().max(100_000),
    discountAmount: z.number().int("Los descuentos van en pesos enteros").min(0).default(0),
  })).min(1, "Agrega al menos un producto").max(200),
});
const listQuery = z.object({
  branchId: z.string().min(1).optional(),
  status: z.enum(["open", "expired", "sold", "cancelled", "all"]).default("open"),
  search: z.string().trim().max(80).optional(),
});

function handle(reply: FastifyReply, err: unknown) {
  if (err instanceof QuoteNotFoundError) return reply.status(404).send({ error: "NOT_FOUND", message: err.message });
  if (err instanceof QuoteConflictError) return reply.status(409).send({ error: "CONFLICT", message: err.message });
  throw err;
}
const invalid = (reply: FastifyReply, error: z.ZodError) =>
  reply.status(422).send({ error: "VALIDATION_ERROR", message: error.issues[0]?.message, issues: error.flatten() });

/** Cotizaciones: cualquier usuario del local (el acceso al local lo revisa AccessService). */
export async function quoteRoutes(fastify: FastifyInstance) {
  const service = new QuoteService(fastify.prisma);
  const any = { preHandler: [fastify.authenticate] };
  const actor = (request: { user: { sub: string; role: string } }) => ({ id: request.user.sub, role: request.user.role });

  fastify.get("/api/v1/quotes", any, async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { branchId, status, search } = parsed.data;
    return service.list(branchId ? [branchId] : request.user.branchIds, status, search);
  });

  fastify.get("/api/v1/quotes/:id", any, async (request, reply) => {
    try { return await service.get((request.params as { id: string }).id); } catch (err) { return handle(reply, err); }
  });

  fastify.post("/api/v1/quotes", any, async (request, reply) => {
    const parsed = quoteSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return reply.status(201).send(await service.create(parsed.data, actor(request))); } catch (err) { return handle(reply, err); }
  });

  fastify.put("/api/v1/quotes/:id", any, async (request, reply) => {
    const parsed = quoteSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return await service.update((request.params as { id: string }).id, parsed.data, actor(request)); } catch (err) { return handle(reply, err); }
  });

  fastify.post("/api/v1/quotes/:id/cancel", any, async (request, reply) => {
    try { return await service.cancel((request.params as { id: string }).id, actor(request)); } catch (err) { return handle(reply, err); }
  });
}
