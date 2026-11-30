import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ExpenseNotFoundError, ExpenseService } from "./expense.service.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)");
const CATEGORIES = ["RENT", "UTILITIES", "TELECOM", "SALARIES", "TAXES", "SERVICES", "MAINTENANCE", "SUPPLIES", "MARKETING", "TRANSPORT", "BANK", "OTHER"] as const;
const expenseSchema = z.object({
  branchId: z.string().min(1),
  category: z.enum(CATEGORIES),
  description: z.string().trim().min(1, "Describe el gasto").max(200),
  amount: z.number().int().positive().max(1_000_000_000),
  date: day,
  method: z.enum(["CASH", "CARD", "TRANSFER", "CHECK", "OTHER"]),
  notes: z.string().trim().max(300).optional(),
});

export async function expenseRoutes(fastify: FastifyInstance) {
  const service = new ExpenseService(fastify.prisma);
  const managers = { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] };

  fastify.get("/api/v1/expenses", managers, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1).optional(), from: day, to: day }).refine(q => q.from <= q.to, "Rango inválido").safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    const { branchId, from, to } = parsed.data;
    return service.list(branchId ? [branchId] : request.user.branchIds, from, to);
  });

  fastify.post("/api/v1/expenses", managers, async (request, reply) => {
    const parsed = expenseSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    return reply.status(201).send(await service.create(parsed.data, request.user.sub));
  });

  fastify.delete("/api/v1/expenses/:id", managers, async (request, reply) => {
    const { id } = request.params as { id: string };
    const branchId = await service.branchOf(id);
    if (!branchId) return reply.status(404).send({ error: "NOT_FOUND", message: "El gasto no existe" });
    if (!request.user.branchIds.includes(branchId)) return reply.status(403).send({ error: "FORBIDDEN", message: "Sin acceso a la sucursal o recurso solicitado" });
    try {
      return await service.remove(id, request.user.sub);
    } catch (err) {
      if (err instanceof ExpenseNotFoundError) return reply.status(404).send({ error: "NOT_FOUND", message: err.message });
      throw err;
    }
  });

  // Resultado del mes (AAAA-MM) y los 5 anteriores, de un local o de todos los del usuario.
  fastify.get("/api/v1/reports/results", managers, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1).optional(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes inválido (AAAA-MM)") }).safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    const { branchId, month } = parsed.data;
    return service.results(branchId ? [branchId] : request.user.branchIds, month);
  });
}
