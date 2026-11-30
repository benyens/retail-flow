import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { WarrantyConflictError, WarrantyNotFoundError, WarrantyService } from "./warranty.service.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)");
const text = (max: number) => z.string().trim().max(max);
const claimSchema = z.object({
  branchId: z.string().min(1),
  salesLineId: z.string().min(1).max(64).nullable().optional(),
  variantId: z.string().min(1).max(64).nullable().optional(),
  productName: text(160).optional(),
  serialNumber: text(64).optional(),
  customerName: text(120).optional(),
  customerPhone: text(30).optional(),
  customerRut: text(15).optional(),
  purchaseDate: day.optional(),
  problem: z.string().trim().min(3, "Describe la falla").max(1000),
  accessories: text(300).optional(),
});
const statusSchema = z.object({
  status: z.enum(["RECEIVED", "IN_REPAIR", "READY", "DELIVERED", "CANCELLED"]),
  note: text(500).optional(),
  resolution: z.enum(["REPAIRED", "REPLACED", "REFUNDED", "NO_FAULT", "REJECTED"]).optional(),
  resolutionNotes: text(500).optional(),
});
const listQuery = z.object({
  branchId: z.string().min(1).optional(),
  status: z.enum(["open", "closed", "all"]).default("open"),
  search: text(80).optional(),
});

function handle(reply: FastifyReply, err: unknown) {
  if (err instanceof WarrantyNotFoundError) return reply.status(404).send({ error: "NOT_FOUND", message: err.message });
  if (err instanceof WarrantyConflictError) return reply.status(409).send({ error: "CONFLICT", message: err.message });
  throw err;
}
const invalid = (reply: FastifyReply, error: z.ZodError) =>
  reply.status(422).send({ error: "VALIDATION_ERROR", message: error.issues[0]?.message, issues: error.flatten() });

/**
 * Garantías: buscar lo vendido (serie, folio, RUT) y reclamos de garantía. Cualquier usuario,
 * solo en sus locales (AccessService revisa `branchId`, `salesLineId` y `/warranty-claims/:id`).
 */
export async function warrantyRoutes(fastify: FastifyInstance) {
  const service = new WarrantyService(fastify.prisma);
  const any = { preHandler: [fastify.authenticate] };

  fastify.get("/api/v1/warranties/search", any, async (request, reply) => {
    const parsed = z.object({ q: z.string().trim().min(2, "Escribe al menos 2 caracteres").max(80) }).safeParse(request.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    return service.search(parsed.data.q, request.user.branchIds);
  });

  fastify.get("/api/v1/warranty-claims", any, async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    return service.list(request.user.branchIds, parsed.data);
  });

  fastify.get("/api/v1/warranty-claims/:id", any, async (request, reply) => {
    try { return await service.get((request.params as { id: string }).id); } catch (err) { return handle(reply, err); }
  });

  fastify.post("/api/v1/warranty-claims", any, async (request, reply) => {
    const parsed = claimSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return reply.status(201).send(await service.create(parsed.data, request.user.sub)); } catch (err) { return handle(reply, err); }
  });

  fastify.post("/api/v1/warranty-claims/:id/status", any, async (request, reply) => {
    const parsed = statusSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return await service.setStatus((request.params as { id: string }).id, parsed.data, request.user.sub); } catch (err) { return handle(reply, err); }
  });
}
