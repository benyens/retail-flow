import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { EmployeeConflictError, EmployeeNotFoundError, EmployeeService } from "./employee.service.js";
import { PayrollService } from "./payroll.service.js";

const validDay = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)").refine(validDay, "Fecha inválida");
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes inválido (AAAA-MM)");
const pesos = z.number().int("Va en pesos enteros").min(0, "No puede ser negativo").max(100_000_000, "Monto demasiado grande");

const employeeSchema = z.object({
  branchId: z.string().min(1), name: z.string().trim().min(1, "Falta el nombre").max(120), rut: z.string().trim().min(1, "Falta el RUT").max(30),
  position: z.string().trim().min(1, "Falta el cargo").max(80), isActive: z.boolean().default(true),
  baseSalary: pesos.nullable().optional(), allowances: pesos.nullable().optional(),
  weeklyHours: z.number().int().min(1, "Horas semanales inválidas").max(60, "Horas semanales inválidas").optional(),
  hireDate: day.nullable().optional(),
});
// zod 4 aplica los .default() dentro de .partial(): sin redefinir isActive, editar cualquier campo lo reactivaría.
const employeePatchSchema = employeeSchema.extend({ isActive: z.boolean() }).partial();

const ABSENCE_TYPES = ["UNJUSTIFIED", "SICK_LEAVE", "PAID_LEAVE", "UNPAID_LEAVE", "VACATION", "LATE"] as const;
const absenceSchema = z.object({
  type: z.enum(ABSENCE_TYPES),
  startDate: day, endDate: day,
  days: z.number().min(0).max(366),
  minutes: z.number().int().min(0).max(600, "Más de 10 horas de atraso: anótalo como falta"),
  note: z.string().trim().max(300).optional(),
  document: z.string().trim().max(100).optional(),
});
const absencePatchSchema = absenceSchema.partial();

const advanceSchema = z.object({
  type: z.enum(["ADVANCE", "BONUS"]),
  method: z.enum(["TRANSFER", "OTHER"], "Los anticipos en efectivo se registran en Movimientos de caja"),
  amount: z.number().int("Va en pesos enteros").positive("El monto tiene que ser mayor que cero").max(100_000_000),
  reason: z.string().trim().min(1, "Indica el motivo").max(200),
  paidAt: day,
});
const itemSchema = z.object({
  month, kind: z.enum(["EARNING", "DEDUCTION"]),
  concept: z.string().trim().min(1, "Indica el concepto").max(120),
  amount: z.number().int("Va en pesos enteros").positive("El monto tiene que ser mayor que cero").max(100_000_000),
});

const invalid = (reply: FastifyReply, error: z.ZodError) =>
  reply.status(422).send({ error: "VALIDATION_ERROR", message: error.issues[0]?.message, issues: error.flatten() });

export async function employeesRoutes(fastify: FastifyInstance) {
  const service = new EmployeeService(fastify.prisma);
  const payroll = new PayrollService(fastify.prisma);
  const ro = [fastify.authenticate];
  const rw = [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])];
  const adminOnly = [fastify.authenticate, fastify.authorize(["ADMIN"])];

  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof EmployeeConflictError) return reply.status(409).send({ error: "EMPLOYEE_CONFLICT", message: err.message });
    if (err instanceof EmployeeNotFoundError) return reply.status(404).send({ error: "NOT_FOUND", message: err.message });
    throw err;
  };
  /** Solo un ADMIN ve o cambia sueldos: un encargado que los manda recibe 403, no se ignoran en silencio. */
  const touchesPay = (body: { baseSalary?: unknown; allowances?: unknown }) => body.baseSalary !== undefined || body.allowances !== undefined;

  fastify.get("/api/v1/employees", { preHandler: ro }, async (request, reply) => {
    const { branchId } = request.query as { branchId?: string };
    if (!branchId) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "branchId es requerido" });
    return service.listEmployees(branchId, request.user.role === "ADMIN");
  });
  fastify.post("/api/v1/employees", { preHandler: rw }, async (request, reply) => {
    const parsed = employeeSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    if (request.user.role !== "ADMIN" && touchesPay(parsed.data)) return reply.status(403).send({ error: "FORBIDDEN", message: "Solo un administrador puede ver o cambiar sueldos" });
    return reply.status(201).send(await service.createEmployee(parsed.data, request.user.role === "ADMIN"));
  });
  fastify.patch("/api/v1/employees/:id", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = employeePatchSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    if (request.user.role !== "ADMIN" && touchesPay(parsed.data)) return reply.status(403).send({ error: "FORBIDDEN", message: "Solo un administrador puede ver o cambiar sueldos" });
    return reply.status(200).send(await service.updateEmployee(id, parsed.data, request.user.role === "ADMIN"));
  });
  fastify.get("/api/v1/employees/:id/advances", { preHandler: rw }, async (request) => {
    const { id } = request.params as { id: string };
    return service.getEmployeeAdvances(id);
  });

  // ---------------- Asistencia por excepción (ADMIN/MANAGER del local) ----------------
  fastify.get("/api/v1/employee-absences", { preHandler: rw }, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1), from: day, to: day, employeeId: z.string().min(1).optional() })
      .refine((q) => q.from <= q.to, "Rango inválido").safeParse(request.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { branchId, from, to, employeeId } = parsed.data;
    return service.listAbsences(branchId, from, to, employeeId);
  });
  fastify.post("/api/v1/employees/:id/absences", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = absenceSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return reply.status(201).send(await service.createAbsence(id, parsed.data, request.user.sub)); } catch (err) { return fail(reply, err); }
  });
  fastify.patch("/api/v1/employee-absences/:id", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = absencePatchSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return await service.updateAbsence(id, parsed.data, request.user.sub); } catch (err) { return fail(reply, err); }
  });
  fastify.delete("/api/v1/employee-absences/:id", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try { return await service.removeAbsence(id, request.user.sub); } catch (err) { return fail(reply, err); }
  });

  // ---------------- Anticipos y bonos ----------------
  fastify.get("/api/v1/employee-advances", { preHandler: rw }, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1), month }).safeParse(request.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    return service.listAdvances(parsed.data.branchId, parsed.data.month);
  });
  fastify.post("/api/v1/employees/:id/advances", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = advanceSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return reply.status(201).send(await service.createAdvance(id, parsed.data, request.user.sub)); } catch (err) { return fail(reply, err); }
  });
  fastify.get("/api/v1/employee-advances/:id", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try { return await service.advanceReceipt(id); } catch (err) { return fail(reply, err); }
  });
  fastify.post("/api/v1/employee-advances/:id/void", { preHandler: rw }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = z.object({ sessionId: z.string().min(1).optional() }).safeParse(request.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return await service.voidAdvance(id, request.user.sub, parsed.data.sessionId); } catch (err) { return fail(reply, err); }
  });

  // ---------------- Pre-liquidación (solo ADMIN) ----------------
  fastify.get("/api/v1/payroll", { preHandler: adminOnly }, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1), month }).safeParse(request.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    return payroll.month(parsed.data.branchId, parsed.data.month);
  });
  fastify.post("/api/v1/employees/:id/payroll-items", { preHandler: adminOnly }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = itemSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    try { return reply.status(201).send(await service.createItem(id, parsed.data, request.user.sub)); } catch (err) { return fail(reply, err); }
  });
  fastify.delete("/api/v1/payroll-items/:id", { preHandler: adminOnly }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try { return await service.removeItem(id, request.user.sub); } catch (err) { return fail(reply, err); }
  });
}
