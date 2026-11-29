import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CountService } from "./count.service.js";

export async function countRoutes(fastify: FastifyInstance) {
  const service = new CountService(fastify.prisma);
  const pre = { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] };
  const invalid = (e: z.ZodError) => ({ error: "VALIDATION_ERROR", message: e.issues[0]?.message, issues: e.flatten() });
  const idOf = (request: { params: unknown }) => (request.params as { id: string }).id;

  fastify.get("/api/v1/stock-counts", pre, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1) }).safeParse(request.query);
    if (!parsed.success) return reply.status(422).send(invalid(parsed.error));
    return service.list(parsed.data.branchId);
  });

  fastify.post("/api/v1/stock-counts", pre, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1), notes: z.string().trim().max(500).optional() }).safeParse(request.body);
    if (!parsed.success) return reply.status(422).send(invalid(parsed.error));
    return reply.status(201).send(await service.create(parsed.data.branchId, parsed.data.notes, request.user));
  });

  fastify.get("/api/v1/stock-counts/:id", pre, async (request) => service.get(idOf(request)));

  fastify.put("/api/v1/stock-counts/:id/lines", pre, async (request, reply) => {
    const parsed = z.object({
      variantId: z.string().min(1),
      quantity: z.number().finite().min(-1_000_000).max(1_000_000),
      mode: z.enum(["add", "set"]).default("set"),
    }).safeParse(request.body);
    if (!parsed.success) return reply.status(422).send(invalid(parsed.error));
    return service.setLine(idOf(request), parsed.data.variantId, parsed.data.quantity, parsed.data.mode, request.user);
  });

  fastify.delete("/api/v1/stock-counts/:id/lines/:variantId", pre, async (request) =>
    service.removeLine(idOf(request), (request.params as { variantId: string }).variantId));

  fastify.post("/api/v1/stock-counts/:id/apply", pre, async (request) => service.apply(idOf(request), request.user));
  fastify.post("/api/v1/stock-counts/:id/cancel", pre, async (request) => service.cancel(idOf(request), request.user));
}
