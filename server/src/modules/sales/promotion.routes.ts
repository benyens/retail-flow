import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { PromotionConflictError, PromotionNotFoundError, PromotionService } from "./promotion.service.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)");
const promotionSchema = z.object({
  name: z.string().trim().min(1, "Ponle un nombre").max(80),
  type: z.enum(["BUY_X_PAY_Y", "X_FOR_PRICE", "PERCENT_OFF"]),
  buyQty: z.number().int().min(2, "El grupo es de al menos 2 unidades").max(100).optional(),
  payQty: z.number().int().min(1).max(99).optional(),
  bundlePrice: z.number().int("El precio va en pesos enteros").positive().max(100_000_000).optional(),
  percent: z.number().positive().max(90, "Máximo 90%").optional(),
  categoryId: z.string().min(1).nullable().optional(),
  variantIds: z.array(z.string().min(1)).max(500).default([]),
  branchIds: z.array(z.string().min(1)).max(50).default([]),
  startsOn: day,
  endsOn: day,
  isActive: z.boolean().default(true),
}).superRefine((p, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  if (p.endsOn < p.startsOn) fail("La fecha de término es antes del inicio");
  if (p.type === "BUY_X_PAY_Y" && !(p.buyQty && p.payQty && p.payQty < p.buyQty)) fail("En «lleve N, pague M», M tiene que ser menor que N");
  if (p.type === "X_FOR_PRICE" && !(p.buyQty && p.bundlePrice)) fail("Indica cuántas unidades y el precio del grupo");
  if (p.type === "PERCENT_OFF" && !p.percent) fail("Indica el porcentaje");
  if (!p.categoryId && !p.variantIds.length) fail("Elige productos o una categoría");
});

function handle(reply: FastifyReply, err: unknown) {
  if (err instanceof PromotionNotFoundError) return reply.status(404).send({ error: "NOT_FOUND", message: err.message });
  if (err instanceof PromotionConflictError) return reply.status(409).send({ error: "CONFLICT", message: err.message });
  throw err;
}
const forbidden = (reply: FastifyReply, message = "Sin acceso a la sucursal o recurso solicitado") => reply.status(403).send({ error: "FORBIDDEN", message });

/** Promociones automáticas de la caja. Las administra ADMIN/MANAGER; las vigentes las lee cualquier usuario del local. */
export async function promotionRoutes(fastify: FastifyInstance) {
  const service = new PromotionService(fastify.prisma);
  const managers = { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] };
  // El encargado solo maneja promociones de sus locales (no las de "todos los locales").
  const canManage = (request: FastifyRequest, branchIds: string[]) =>
    request.user.role === "ADMIN" || (branchIds.length > 0 && branchIds.every((b) => request.user.branchIds.includes(b)));

  fastify.get("/api/v1/promotions/active", { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const { branchId } = request.query as { branchId?: string };
    if (!branchId) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "branchId es requerido" });
    return service.active(branchId);
  });

  fastify.get("/api/v1/promotions", managers, async (request) => service.list(request.user.role === "ADMIN" ? null : request.user.branchIds));

  fastify.post("/api/v1/promotions", managers, async (request, reply) => {
    const parsed = promotionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    if (!canManage(request, parsed.data.branchIds)) return forbidden(reply, "Elige uno o más de tus locales para la promoción");
    try { return reply.status(201).send(await service.create(parsed.data, request.user.sub)); } catch (err) { return handle(reply, err); }
  });

  fastify.put("/api/v1/promotions/:id", managers, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = promotionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    const current = await service.branchesOf(id);
    if (!current) return reply.status(404).send({ error: "NOT_FOUND", message: "La promoción no existe" });
    if (!canManage(request, current) || !canManage(request, parsed.data.branchIds)) return forbidden(reply);
    try { return await service.update(id, parsed.data, request.user.sub); } catch (err) { return handle(reply, err); }
  });

  fastify.post("/api/v1/promotions/:id/active", managers, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = z.object({ isActive: z.boolean() }).safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "isActive es requerido" });
    const current = await service.branchesOf(id);
    if (!current) return reply.status(404).send({ error: "NOT_FOUND", message: "La promoción no existe" });
    if (!canManage(request, current)) return forbidden(reply);
    try { return await service.setActive(id, parsed.data.isActive, request.user.sub); } catch (err) { return handle(reply, err); }
  });

  fastify.delete("/api/v1/promotions/:id", managers, async (request, reply) => {
    const { id } = request.params as { id: string };
    const current = await service.branchesOf(id);
    if (!current) return reply.status(404).send({ error: "NOT_FOUND", message: "La promoción no existe" });
    if (!canManage(request, current)) return forbidden(reply);
    try { return await service.remove(id, request.user.sub); } catch (err) { return handle(reply, err); }
  });
}
