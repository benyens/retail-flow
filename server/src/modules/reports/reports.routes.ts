import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ReportService } from "./report.service.js";
import { ReorderService } from "./reorder.service.js";
import { DeadStockService } from "./dead-stock.service.js";
import { DaySummaryService } from "./day-summary.service.js";
import { VatService } from "./vat.service.js";
import { PatternsService } from "./patterns.service.js";
import { BackupService, BackupTooLargeError } from "./backup.service.js";
import { AuditService } from "./audit.service.js";

const dailySalesQuerySchema = z.object({
  branchId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato esperado: YYYY-MM-DD"),
});

const auditQuerySchema = z.object({
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  action: z.string().optional(),
  userId: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(`${v}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Fecha inválida');
const reportQuery = z.object({ branchId: z.string().min(1), from: day, to: day,
  docType: z.enum(['BOLETA', 'FACTURA', 'CREDIT_NOTE']).optional(),
  status: z.enum(['ISSUED', 'PENDING_ISSUE', 'REJECTED', 'VOID_INTERNAL']).optional(),
  query: z.string().max(200).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(0).max(5000).default(25),
}).refine(v => v.from <= v.to && +new Date(v.to) - +new Date(v.from) <= 366 * 86400000,
  'El rango debe estar ordenado y abarcar como máximo 366 días');

export async function reportsRoutes(fastify: FastifyInstance) {
  const reportService = new ReportService(fastify.prisma);
  const reorderService = new ReorderService(fastify.prisma);
  const auditService = new AuditService(fastify.prisma);
  fastify.get('/api/v1/reports/sales', { preHandler: [fastify.authenticate, fastify.authorize(['ADMIN', 'MANAGER'])] }, async (request, reply) => {
    const parsed = reportQuery.safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() });
    return reportService.getSalesReport(parsed.data.branchId, parsed.data);
  });

  // Ganancia: una sucursal (branchId) o todas las del usuario (sin branchId).
  fastify.get('/api/v1/reports/profit', { preHandler: [fastify.authenticate, fastify.authorize(['ADMIN', 'MANAGER'])] }, async (request, reply) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: YYYY-MM-DD');
    const parsed = z.object({
      branchId: z.string().min(1).optional(), from: day, to: day,
      groupBy: z.enum(['product', 'category', 'branch']).default('product'),
    }).refine(q => q.from <= q.to, 'La fecha inicial debe ser anterior a la final')
      .refine(q => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 366, 'El período máximo es de un año')
      .safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    const { branchId, from, to, groupBy } = parsed.data;
    return reportService.getProfitReport(branchId ? [branchId] : request.user.branchIds, from, to, groupBy);
  });

  // Ventas por hora y día de la semana, y desempeño por cajero/a.
  const patterns = new PatternsService(fastify.prisma);
  fastify.get('/api/v1/reports/sales-patterns', { preHandler: [fastify.authenticate, fastify.authorize(['ADMIN', 'MANAGER'])] }, async (request, reply) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: YYYY-MM-DD');
    const parsed = z.object({ branchId: z.string().min(1).optional(), from: day, to: day })
      .refine(q => q.from <= q.to, 'La fecha inicial debe ser anterior a la final')
      .refine(q => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 366, 'El período máximo es de un año')
      .safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message });
    const { branchId, from, to } = parsed.data;
    return patterns.report(branchId ? [branchId] : request.user.branchIds, from, to);
  });

  // Respaldo descargable: el navegador arma el Excel con estas hojas. Solo ADMIN, de sus locales,
  // hasta un año por descarga y 3 descargas por minuto (cada una queda en la auditoría).
  const backup = new BackupService(fastify.prisma);
  const backupLimit = fastify.createRateLimit({
    max: 3, timeWindow: '1 minute',
    keyGenerator: (req) => `backup:${(req.user as { sub?: string } | undefined)?.sub ?? req.ip}`,
  });
  fastify.get('/api/v1/backup', { preHandler: [fastify.authenticate, fastify.authorize(['ADMIN'])] }, async (request, reply) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: YYYY-MM-DD');
    const parsed = z.object({ from: day, to: day })
      .refine(q => q.from <= q.to, 'La fecha inicial debe ser anterior a la final')
      .refine(q => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 366, 'El período máximo es de un año')
      .safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message });
    const limit = await backupLimit(request);
    if (!limit.isAllowed && limit.isExceeded) {
      return reply.status(429).send({ error: 'TOO_MANY_ATTEMPTS', message: 'Ya descargaste varios respaldos. Espera un minuto.' });
    }
    try {
      return await backup.export(request.user.branchIds, parsed.data.from, parsed.data.to, request.user.sub);
    } catch (err) {
      if (err instanceof BackupTooLargeError) return reply.status(422).send({ error: 'BACKUP_TOO_LARGE', message: err.message });
      throw err;
    }
  });

  // Pedido sugerido: qué comprar para cubrir `coverDays` días al ritmo de los últimos `days`.
  fastify.get('/api/v1/reports/reorder', { preHandler: [fastify.authenticate, fastify.authorize(['ADMIN', 'MANAGER'])] }, async (request, reply) => {
    const parsed = z.object({
      branchId: z.string().min(1),
      days: z.coerce.number().int().min(7).max(180).default(30),
      coverDays: z.coerce.number().int().min(1).max(90).default(14),
    }).safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    return reorderService.suggest(parsed.data.branchId, parsed.data.days, parsed.data.coverDays);
  });

  // Productos sin movimiento: stock que no se vende hace `days` días (capital detenido).
  const deadStock = new DeadStockService(fastify.prisma);
  fastify.get('/api/v1/reports/dead-stock', { preHandler: [fastify.authenticate, fastify.authorize(['ADMIN', 'MANAGER'])] }, async (request, reply) => {
    const parsed = z.object({
      branchId: z.string().min(1),
      days: z.coerce.number().int().min(15).max(365).default(90),
    }).safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    return deadStock.report(parsed.data.branchId, parsed.data.days, request.user.branchIds);
  });

  // Todas las sucursales a las que el usuario tiene acceso (authenticate ya las filtró a activas).
  fastify.get('/api/v1/reports/overview', { preHandler: [fastify.authenticate, fastify.authorize(['ADMIN', 'MANAGER'])] }, async (request) => {
    return reportService.getOverview(request.user.branchIds);
  });

  fastify.get('/api/v1/reports/dashboard', { preHandler: [fastify.authenticate, fastify.authorize(['ADMIN', 'MANAGER'])] }, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1) }).safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: 'VALIDATION_ERROR', message: 'branchId es requerido' });
    return reportService.getDashboard(parsed.data.branchId);
  });

  // IVA estimado del mes (débito de ventas − crédito de compras), solo ADMIN, de sus locales.
  const vat = new VatService(fastify.prisma);
  fastify.get("/api/v1/reports/vat", { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN"])] }, async (request, reply) => {
    const parsed = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes inválido (AAAA-MM)") }).safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    return vat.month(request.user.branchIds, parsed.data.month);
  });

  // Resumen del día de un local (para imprimir o mandar por WhatsApp).
  const daySummary = new DaySummaryService(fastify.prisma);
  fastify.get("/api/v1/reports/day-summary", { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] }, async (request, reply) => {
    const parsed = z.object({ branchId: z.string().min(1), date: day }).safeParse(request.query);
    if (!parsed.success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    return daySummary.summary(parsed.data.branchId, parsed.data.date);
  });

  fastify.get(
    "/api/v1/reports/daily-sales",
    { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] },
    async (request, reply) => {
      const parsed = dailySalesQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
      }
      if (!day.safeParse(parsed.data.date).success) return reply.status(422).send({ error: "VALIDATION_ERROR", message: "Fecha inválida" });
      return reportService.getDailySalesReport(parsed.data.branchId, parsed.data.date);
    },
  );

  fastify.get(
    "/api/v1/audit-logs",
    { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN"])] },
    async (request, reply) => {
      const parsed = auditQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(422).send({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
      }
      return auditService.getAuditLogs(parsed.data.entityType, parsed.data.entityId, parsed.data);
    },
  );
}
