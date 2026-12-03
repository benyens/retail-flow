import type { FastifyInstance } from "fastify";
import { PayablesService, PayableConflictError } from "./payables.service.js";
import { z } from "zod";
import { PurchaseService, PurchaseConflictError } from "./purchase.service.js";
import { expiryDay } from "../stock/lot.routes.js";

const supplierSchema = z.object({
  name: z.string().min(1), rut: z.string().min(1), email: z.string().email().optional(),
  phone: z.string().optional(), address: z.string().optional(), isActive: z.boolean().default(true), businessLine: z.string().optional(),
});
// zod 4 aplica los .default() dentro de .partial(): sin redefinir isActive, editar cualquier campo lo reactivaría.
const supplierPatchSchema = supplierSchema.extend({ isActive: z.boolean() }).partial();
// expiryDate opcional: crea un lote con vencimiento (ver stock/lot.service.ts).
const purchaseLineSchema = z.object({ variantId: z.string().min(1), quantity: z.number().finite().positive(), unitCost: z.number().finite().nonnegative(), expiryDate: expiryDay.optional() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)");
const supplierMethod = z.enum(["CASH", "CARD", "TRANSFER", "CHECK", "OTHER"]);
const createPurchaseSchema = z.object({
  branchId: z.string().min(1), supplierId: z.string().min(1), invoiceNumber: z.string().trim().min(1),
  invoiceDate: z.string().min(1).refine(v => !isNaN(new Date(v).getTime()), "Fecha inválida"), notes: z.string().optional().default(""), lines: z.array(purchaseLineSchema).min(1).max(1000, "Máximo 1000 líneas por factura"),
  payment: z.object({ paid: z.boolean().optional(), dueDate: day.nullable().optional(), method: supplierMethod.optional() }).optional(),
});
const payableQuery = z.object({ branchId: z.string().min(1).optional(), status: z.enum(["pending", "overdue", "all"]).default("pending"), supplierId: z.string().min(1).optional() });
const paySchema = z.object({
  amount: z.number().int().positive().max(1_000_000_000), method: supplierMethod, paidAt: day.optional(),
  notes: z.string().trim().max(200).optional(), sessionId: z.string().min(1).optional(),
});
const updatePurchaseSchema = z.object({ invoiceNumber: z.string().optional(), invoiceDate: z.string().refine(v => !isNaN(new Date(v).getTime()), "Fecha inválida").optional(), notes: z.string().optional() });

export async function purchasesRoutes(fastify: FastifyInstance) {
  const service = new PurchaseService(fastify.prisma);
  const payables = new PayablesService(fastify.prisma);
  const ro = [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])];
  const rw = [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])];

  function handleError(err: unknown, reply: import("fastify").FastifyReply, request: import("fastify").FastifyRequest) {
    if (err instanceof PurchaseConflictError) return reply.status(err.statusCode).send({ error: "PURCHASE_CONFLICT", message: err.message });
    request.log.error(err);
    return reply.status(500).send({ error: "INTERNAL_ERROR" });
  }

  fastify.get("/api/v1/suppliers", { preHandler: ro }, async () => service.listSuppliers());
  fastify.post("/api/v1/suppliers", { preHandler: rw }, async (request, reply) => {
    const parsed = supplierSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return reply.status(201).send(await service.createSupplier(parsed.data));
  });
  fastify.patch("/api/v1/suppliers/:id", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = supplierPatchSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return reply.status(200).send(await service.updateSupplier(id, parsed.data));
  });

  fastify.get("/api/v1/purchases", { preHandler: ro }, async (request, reply) => {
    const { branchId } = request.query as { branchId?: string };
    if (!branchId) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "branchId es requerido" });
    return service.listPurchases(branchId);
  });
  const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato esperado: YYYY-MM-DD");
  const searchSchema = z.object({
    branchId: z.string().min(1), query: z.string().max(200).optional(), supplierId: z.string().optional(),
    status: z.enum(["DRAFT", "SII_SENT", "SII_ACCEPTED", "SII_REJECTED"]).optional(),
    from: isoDay.optional(), to: isoDay.optional(), sort: z.enum(["date", "amount"]).default("date"),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
    limit: z.coerce.number().int().min(1).max(5000).default(25),
  });
  fastify.get("/api/v1/purchases/search", { preHandler: ro }, async (request, reply) => {
    const parsed = searchSchema.safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    const { branchId, ...filters } = parsed.data;
    return service.searchPurchases(branchId, filters);
  });
  fastify.post("/api/v1/purchases", { preHandler: rw }, async (request, reply) => {
    const parsed = createPurchaseSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    try {
      const { branchId, supplierId, invoiceNumber, invoiceDate, notes, lines, payment } = parsed.data;
      const invoice = await service.createPurchase(branchId, supplierId, invoiceNumber, invoiceDate, notes, lines, request.user.sub, payment);
      return reply.status(201).send(invoice);
    } catch (err) { return handleError(err, reply, request); }
  });
  // ---- Cuentas por pagar ----
  fastify.get("/api/v1/payables", { preHandler: rw }, async (request, reply) => {
    const parsed = payableQuery.safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    const { branchId, status, supplierId } = parsed.data;
    return payables.list(branchId ? [branchId] : request.user.branchIds, status, supplierId);
  });
  fastify.get("/api/v1/purchases/:id/payments", { preHandler: rw }, async (request) => {
    const { id } = request.params as { id: string };
    return payables.payments(id);
  });
  fastify.post("/api/v1/purchases/:id/payments", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = paySchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    try {
      return reply.status(201).send(await payables.pay(id, parsed.data, request.user.sub));
    } catch (err) {
      if (err instanceof PayableConflictError) return reply.status(409).send({ error: "PAYABLE_CONFLICT", message: err.message });
      throw err;
    }
  });
  fastify.put("/api/v1/purchases/:id/due-date", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = z.object({ dueDate: day.nullable() }).safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message });
    try {
      return await payables.setDueDate(id, parsed.data.dueDate, request.user.sub);
    } catch (err) {
      if (err instanceof PayableConflictError) return reply.status(409).send({ error: "PAYABLE_CONFLICT", message: err.message });
      throw err;
    }
  });

  fastify.patch("/api/v1/purchases/:id", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = updatePurchaseSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    try { return reply.status(200).send(await service.updatePurchaseInvoice(id, parsed.data, request.user.sub)); } catch (err) { return handleError(err, reply, request); }
  });
  fastify.post("/api/v1/purchases/:id/send-sii", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try { return reply.status(200).send(await service.sendPurchaseInvoiceToSII(id, request.user.sub)); } catch (err) { return handleError(err, reply, request); }
  });
  // Último proveedor de cada producto (para filtrar por proveedor al cambiar precios).
  fastify.get("/api/v1/purchases/last-suppliers", { preHandler: ro }, async (request) => service.lastSuppliers(request.user.branchIds));

  fastify.get("/api/v1/purchases/:id/lines", { preHandler: ro }, async (request) => {
    const { id } = request.params as { id: string };
    return service.getPurchaseLines(id);
  });
}
