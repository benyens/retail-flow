import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CustomerAccountService, toCustomerDTO } from "./customer-account.service.js";

// El cupo y la deuda no se editan por aquí: el cupo tiene su ruta (ADMIN/MANAGER) y la
// deuda solo se mueve con ventas, abonos y ajustes auditados. Zod descarta campos extra.
const customerSchema = z.object({
  name: z.string().min(1),
  rut: z.string().min(1),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  // Los pide la factura electrónica (largos del SII para el receptor).
  giro: z.string().trim().max(40, "El giro va hasta 40 caracteres").optional(),
  comuna: z.string().trim().max(20, "La comuna va hasta 20 caracteres").optional(),
  city: z.string().trim().max(20, "La ciudad va hasta 20 caracteres").optional(),
});
const customerPatchSchema = customerSchema.partial();
const amount = z.number().int().positive().max(100_000_000);
const paymentSchema = z.object({
  branchId: z.string().min(1),
  amount,
  method: z.enum(["CASH", "CARD", "TRANSFER", "CHECK", "OTHER"]),
  sessionId: z.string().min(1).optional(),
  notes: z.string().trim().max(200).optional(),
});
const adjustmentSchema = z.object({
  branchId: z.string().min(1),
  amount: z.number().int().refine((n) => n !== 0 && Math.abs(n) <= 100_000_000, "El ajuste no puede ser 0"),
  notes: z.string().trim().min(1, "Explica el ajuste").max(200),
});
const creditSchema = z.object({ creditLimit: z.number().int().min(0).max(100_000_000).nullable() });

export async function customersRoutes(fastify: FastifyInstance) {
  const ro = [fastify.authenticate];
  const managers = [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])];
  const accounts = new CustomerAccountService(fastify.prisma);
  const invalid = (reply: { status: (n: number) => { send: (b: unknown) => unknown } }, error: z.ZodError) =>
    reply.status(422).send({ error: "VALIDATION_ERROR", message: error.issues[0]?.message, issues: error.flatten() });

  fastify.get("/api/v1/customers", { preHandler: ro }, async () => accounts.list());

  fastify.get("/api/v1/customers/search", { preHandler: ro }, async (request, reply) => {
    const { q } = request.query as { q?: string };
    if (!q) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "q es requerido" });
    return accounts.search(q);
  });

  fastify.post("/api/v1/customers", { preHandler: ro }, async (request, reply) => {
    const parsed = customerSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const customer = await fastify.prisma.customer.create({ data: parsed.data });
    return reply.status(201).send(toCustomerDTO(customer));
  });

  fastify.patch("/api/v1/customers/:id", { preHandler: ro }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = customerPatchSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const customer = await fastify.prisma.customer.update({ where: { id }, data: parsed.data });
    return reply.status(200).send(toCustomerDTO(customer));
  });

  // ---- Fiado / cuenta corriente ----
  fastify.get("/api/v1/customers/:id/account", { preHandler: ro }, async (request) => {
    const { id } = request.params as { id: string };
    return accounts.account(id);
  });

  fastify.put("/api/v1/customers/:id/credit", { preHandler: managers }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = creditSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    return accounts.setCreditLimit(id, parsed.data.creditLimit, request.user.sub);
  });

  // Abonos: cualquier usuario del local (el cajero los recibe en su caja). El acceso al
  // branchId lo revisa AccessService; la caja se valida en el servicio.
  fastify.post("/api/v1/customers/:id/account/payments", { preHandler: ro }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = paymentSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    return reply.status(201).send(await accounts.registerPayment({ customerId: id, ...parsed.data }, request.user.sub));
  });

  fastify.post("/api/v1/customers/:id/account/adjustments", { preHandler: managers }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = adjustmentSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    return reply.status(201).send(await accounts.adjust({ customerId: id, ...parsed.data }, request.user.sub));
  });
}
