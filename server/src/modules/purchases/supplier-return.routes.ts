import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SupplierReturnError, SupplierReturnService } from "./supplier-return.service.js";
import { SupplierCreditService } from "./supplier-credit.service.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)");
const listQuery = z.object({ branchId: z.string().min(1).optional(), supplierId: z.string().min(1).optional(), from: day, to: day })
  .refine((q) => q.from <= q.to, "La fecha inicial debe ser anterior a la final")
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 366, "El período máximo es de un año");
const createSchema = z.object({
  branchId: z.string().min(1),
  supplierId: z.string().min(1, "Elige el proveedor"),
  purchaseInvoiceId: z.string().min(1).optional(),
  reason: z.enum(["DEFECTIVE", "EXPIRED", "WRONG_ITEM", "OVERSTOCK", "OTHER"], { message: "Elige el motivo" }),
  creditNoteNumber: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(300).optional(),
  lines: z.array(z.object({
    variantId: z.string().min(1),
    quantity: z.number().positive("La cantidad tiene que ser mayor que cero").max(1_000_000),
    unitCost: z.number().min(0, "El costo no puede ser negativo").max(100_000_000),
  })).min(1, "Agrega al menos un producto").max(200),
});

const creditQuery = z.object({ branchId: z.string().min(1).optional(), supplierId: z.string().min(1).optional() });
// Pesos enteros, como los demás pagos a proveedor: un monto con decimales dejaba la factura con
// centavos pendientes que ningún pago (enteros) podía saldar.
const creditPaySchema = z.object({
  amount: z.number().int("El monto va en pesos enteros").positive("El monto tiene que ser mayor que cero").max(1_000_000_000).optional(),
});

/**
 * Devoluciones a proveedor y saldo a favor: solo ADMIN/MANAGER, en sus locales (AccessService
 * revisa branchId, la devolución y la factura; `/purchases/:id/credit-payments` por el local de la factura).
 */
export async function supplierReturnRoutes(fastify: FastifyInstance) {
  const service = new SupplierReturnService(fastify.prisma);
  const credits = new SupplierCreditService(fastify.prisma);
  const managers = [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])];
  const fail = (err: unknown, reply: import("fastify").FastifyReply) => {
    if (err instanceof SupplierReturnError) return reply.status(err.statusCode).send({ error: err.statusCode === 404 ? "NOT_FOUND" : "CONFLICT", message: err.message });
    throw err;
  };

  fastify.get("/api/v1/supplier-returns", { preHandler: managers }, async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    const { branchId, ...filters } = parsed.data;
    return service.list(branchId ? [branchId] : request.user.branchIds, filters);
  });

  fastify.get("/api/v1/supplier-returns/returnable", { preHandler: managers }, async (request, reply) => {
    const { purchaseInvoiceId } = request.query as { purchaseInvoiceId?: string };
    if (!purchaseInvoiceId) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "purchaseInvoiceId es requerido" });
    const result = await service.returnable(purchaseInvoiceId);
    if (!result) return reply.status(404).send({ error: "NOT_FOUND", message: "La factura no existe" });
    return result;
  });

  fastify.get("/api/v1/supplier-returns/:id", { preHandler: managers }, async (request, reply) => {
    const result = await service.get((request.params as { id: string }).id);
    if (!result) return reply.status(404).send({ error: "NOT_FOUND", message: "La devolución no existe" });
    return result;
  });

  fastify.post("/api/v1/supplier-returns", { preHandler: managers }, async (request, reply) => {
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    try {
      return reply.status(201).send(await service.create(parsed.data, request.user.sub));
    } catch (err) { return fail(err, reply); }
  });

  fastify.post("/api/v1/supplier-returns/:id/void", { preHandler: managers }, async (request, reply) => {
    try {
      return await service.void((request.params as { id: string }).id, request.user.sub, request.user.branchIds);
    } catch (err) { return fail(err, reply); }
  });

  fastify.get("/api/v1/supplier-credits", { preHandler: managers }, async (request, reply) => {
    const parsed = creditQuery.safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    const { branchId, supplierId } = parsed.data;
    return credits.list(branchId ? [branchId] : request.user.branchIds, supplierId);
  });

  fastify.post("/api/v1/purchases/:id/credit-payments", { preHandler: managers }, async (request, reply) => {
    const parsed = creditPaySchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    try {
      const result = await credits.pay((request.params as { id: string }).id, parsed.data.amount, { id: request.user.sub, branchIds: request.user.branchIds });
      return reply.status(201).send(result);
    } catch (err) { return fail(err, reply); }
  });
}
