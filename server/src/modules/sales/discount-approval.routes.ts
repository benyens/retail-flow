import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApprovalDeniedError, DiscountApprovalService } from "./discount-approval.service.js";

const approveSchema = z.object({
  branchId: z.string().min(1),
  approverId: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
  /** Pesos por sobre el tope del cajero que se autorizan para la venta. */
  maxExcess: z.number().int().positive().max(100_000_000),
  reason: z.string().trim().min(1, "Indica el motivo del descuento").max(200),
});
const TOO_MANY = { error: "TOO_MANY_ATTEMPTS", message: "Demasiados intentos. Espera un minuto antes de volver a probar." };

/**
 * Autorización de descuentos sobre el tope del cajero. La contraseña del encargado no abre
 * una sesión: solo crea una autorización de un uso (ver DiscountApprovalService). El acceso
 * del cajero al `branchId` lo revisa AccessService como en el resto de la API.
 */
export async function discountApprovalRoutes(fastify: FastifyInstance) {
  const service = new DiscountApprovalService(fastify.prisma);
  const cashier = { preHandler: [fastify.authenticate, fastify.authorize(["CASHIER"])] };
  // Igual que en el login: un límite por la cuenta que autoriza (no depende de la IP, así
  // nadie prueba contraseñas de un encargado sin freno) y otro por cajero.
  const perApprover = fastify.createRateLimit({
    max: 5, timeWindow: "1 minute",
    keyGenerator: (req) => `discount-approver:${String((req.body as { approverId?: unknown })?.approverId ?? "")}`,
  });
  const perCashier = fastify.createRateLimit({
    max: 10, timeWindow: "1 minute",
    keyGenerator: (req) => `discount-cashier:${(req.user as { sub?: string } | undefined)?.sub ?? req.ip}`,
  });

  fastify.get("/api/v1/discount-approvers", cashier, async (request, reply) => {
    const { branchId } = request.query as { branchId?: string };
    if (!branchId) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "branchId es requerido" });
    return service.listApprovers(branchId);
  });

  fastify.post("/api/v1/discount-approvals", cashier, async (request, reply) => {
    const parsed = approveSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    }
    const byCashier = await perCashier(request);
    if (!byCashier.isAllowed && byCashier.isExceeded) return reply.status(429).send(TOO_MANY);
    const byApprover = await perApprover(request);
    if (!byApprover.isAllowed && byApprover.isExceeded) return reply.status(429).send(TOO_MANY);
    try {
      return reply.status(201).send(await service.approve(parsed.data, request.user.sub));
    } catch (err) {
      if (err instanceof ApprovalDeniedError) return reply.status(403).send({ error: "APPROVAL_DENIED", message: err.message });
      throw err;
    }
  });
}
