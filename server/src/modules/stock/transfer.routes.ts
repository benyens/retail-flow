import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { TransferService } from "./transfer.service.js";

const qty = z.number().finite().positive().max(1_000_000);
const createSchema = z.object({
  fromBranchId: z.string().min(1),
  toBranchId: z.string().min(1),
  notes: z.string().trim().max(500).optional(),
  lines: z.array(z.object({ variantId: z.string().min(1), quantity: qty })).min(1, "Agrega al menos un producto").max(500),
});
const receiveSchema = z.object({
  lines: z.array(z.object({ lineId: z.string().min(1), receivedQuantity: z.number().finite().min(0).max(1_000_000) })).max(500).optional(),
}).optional();

export async function transferRoutes(fastify: FastifyInstance) {
  const service = new TransferService(fastify.prisma);
  // Traslados: administración y encargados (los cajeros no mueven stock entre locales).
  const pre = { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] };
  const invalid = (e: z.ZodError) => ({ error: "VALIDATION_ERROR", message: e.issues[0]?.message, issues: e.flatten() });

  fastify.get("/api/v1/stock-transfers/destinations", pre, async () => service.destinations());

  fastify.get("/api/v1/stock-transfers", pre, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1), status: z.enum(["IN_TRANSIT", "RECEIVED", "CANCELLED"]).optional() }).safeParse(request.query);
    if (!parsed.success) return reply.status(422).send(invalid(parsed.error));
    return service.list(parsed.data.branchId, parsed.data.status);
  });

  fastify.get("/api/v1/stock-transfers/:id", pre, async (request) => service.get((request.params as { id: string }).id, request.user));

  fastify.post("/api/v1/stock-transfers", pre, async (request, reply) => {
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send(invalid(parsed.error));
    return reply.status(201).send(await service.create(parsed.data, request.user));
  });

  fastify.post("/api/v1/stock-transfers/:id/receive", pre, async (request, reply) => {
    const parsed = receiveSchema.safeParse(request.body ?? undefined);
    if (!parsed.success) return reply.status(422).send(invalid(parsed.error));
    return service.receive((request.params as { id: string }).id, parsed.data?.lines, request.user);
  });

  fastify.post("/api/v1/stock-transfers/:id/cancel", pre, async (request) =>
    service.cancel((request.params as { id: string }).id, request.user));
}
