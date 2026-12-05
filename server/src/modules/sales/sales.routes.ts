import type { FastifyInstance } from "fastify";
import { AccountConflictError } from "./customer-account.service.js";
import { z } from "zod";
import { SaleService, SaleConflictError, InsufficientStockError } from "./sale.service.js";

const saleLineSchema = z.object({
  variantId: z.string().min(1),
  variantGroupId: z.string().min(1),
  quantity: z.number().finite().positive(),
  unitPrice: z.number().finite().nonnegative(),
  priceSource: z.enum(["NORMAL", "WHOLESALE", "MANUAL"]),
  wholesaleMinQtyApplied: z.number().finite().int().positive().optional(),
  wholesaleUnitPriceApplied: z.number().finite().nonnegative().optional(),
  discountAmount: z.number().finite().int().nonnegative().optional(),
  subtotal: z.number().finite().nonnegative(),
});
const paymentSchema = z.object({
  method: z.enum(["CASH", "CARD", "TRANSFER", "CHECK", "OTHER", "ACCOUNT"]),
  amount: z.number().finite().positive(),
  reference: z.string().optional(),
});
const createSaleSchema = z.object({
  branchId: z.string().min(1),
  sessionId: z.string().min(1),
  customerId: z.string().nullable(),
  docType: z.enum(["BOLETA", "FACTURA"]),
  lines: z.array(saleLineSchema).min(1).max(500, "Máximo 500 productos por venta"),
  payments: z.array(paymentSchema).min(1).max(20, "Máximo 20 pagos por venta"),
  discountReason: z.string().trim().max(200).optional(),
  /** Autorización de encargado (POST /discount-approvals) si el cajero supera su tope. */
  discountApprovalId: z.string().min(1).max(64).optional(),
  /** Cotización que se está vendiendo: queda SOLD con esta venta (si sigue vigente y es del local). */
  quoteId: z.string().min(1).max(64).optional(),
  /** Clave que genera la caja: un reintento con la misma clave devuelve la venta ya hecha. */
  clientId: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/, "Clave de venta inválida").optional(),
  /** Hora (ISO) de una venta hecha sin conexión; exige clientId. */
  offlineAt: z.string().max(40).optional(),
});
const voidSaleSchema = z.object({ reason: z.string().min(1) });
const creditNoteSchema = z.object({
  originalSaleId: z.string().min(1),
  refType: z.enum(["ANULACION_TOTAL", "DEVOLUCION_PARCIAL", "CORRECCION_MONTO"]),
  lines: z.array(z.object({ variantId: z.string().min(1), quantity: z.number().finite().positive() })).min(1).max(500),
  refundMethod: z.enum(["CASH", "CARD", "TRANSFER", "CHECK", "OTHER", "ACCOUNT"]),
});

export async function salesRoutes(fastify: FastifyInstance) {
  const service = new SaleService(fastify.prisma);
  const ro = [fastify.authenticate];

  function handleError(err: unknown, reply: import("fastify").FastifyReply, request: import("fastify").FastifyRequest) {
    if (err instanceof SaleConflictError) return reply.status(err.statusCode).send({ error: "SALE_CONFLICT", message: err.message });
    if (err instanceof InsufficientStockError) return reply.status(err.statusCode).send({ error: "INSUFFICIENT_STOCK", message: err.message });
    if (err instanceof AccountConflictError) return reply.status(err.statusCode).send({ error: "ACCOUNT_CONFLICT", message: err.message });
    request.log.error(err);
    return reply.status(500).send({ error: "INTERNAL_ERROR" });
  }

  fastify.post("/api/v1/sales", { preHandler: ro }, async (request, reply) => {
    const parsed = createSaleSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    try {
      const { branchId, sessionId, customerId, docType, lines, payments, discountReason, discountApprovalId, quoteId, clientId, offlineAt } = parsed.data;
      const result = await service.createSale(branchId, sessionId, customerId, docType, lines, payments, request.user.sub, discountReason, discountApprovalId, quoteId, { clientId, offlineAt });
      return reply.status(201).send(result);
    } catch (err) { return handleError(err, reply, request); }
  });

  fastify.get("/api/v1/sales", { preHandler: ro }, async (request, reply) => {
    const { branchId, sessionId } = request.query as { branchId?: string; sessionId?: string };
    if (!branchId) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "branchId es requerido" });
    return service.getSales(branchId, sessionId);
  });

  fastify.get("/api/v1/sales/:id/receipt", { preHandler: ro }, async (request) => {
    const { id } = request.params as { id: string };
    return service.getReceipt(id);
  });
  fastify.get("/api/v1/sales/:id", { preHandler: ro }, async (request) => {
    const { id } = request.params as { id: string };
    return service.getSaleDetail(id);
  });

  fastify.post("/api/v1/sales/:id/void", { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = voidSaleSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    try {
      const result = await service.voidSaleInternal(id, parsed.data.reason, request.user.sub);
      return reply.status(200).send(result);
    } catch (err) { return handleError(err, reply, request); }
  });

  fastify.post(
    "/api/v1/sales/credit-notes",
    { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] },
    async (request, reply) => {
      const parsed = creditNoteSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
      try {
        const { originalSaleId, refType, lines, refundMethod } = parsed.data;
        const result = await service.createCreditNote(originalSaleId, refType, lines, refundMethod, request.user.sub);
        return reply.status(201).send(result);
      } catch (err) { return handleError(err, reply, request); }
    },
  );

  fastify.post(
    "/api/v1/dte-requests/:id/retry",
    { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return reply.status(200).send(await service.retryDTE(id));
      } catch (err) { return handleError(err, reply, request); }
    },
  );
}
