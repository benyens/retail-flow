import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CatalogImportService, ImportConflictError } from "./import.service.js";

// Los textos largos y números negativos no rechazan el lote entero: el servicio los
// informa fila por fila para que el usuario corrija solo esas.
const text = z.string().max(1000).optional();
const num = z.number().finite().optional();
const importSchema = z.object({
  dryRun: z.boolean(),
  updateExisting: z.boolean().default(true),
  priceListId: z.string().min(1).optional(),
  branchId: z.string().min(1).optional(),
  rows: z.array(z.object({
    row: z.number().int().positive(),
    sku: text, barcode: text, name: text, variantName: text, category: text, unit: text,
    price: num, cost: num, stock: num, minStock: num, warrantyMonths: num,
  })).min(1).max(500, "Máximo 500 filas por envío"),
});

export async function catalogImportRoutes(fastify: FastifyInstance) {
  const service = new CatalogImportService(fastify.prisma);
  fastify.post("/api/v1/catalog/import", { preHandler: [fastify.authenticate, fastify.authorize(["ADMIN", "MANAGER"])] }, async (request, reply) => {
    const parsed = importSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message, issues: parsed.error.flatten() });
    }
    try {
      return await service.run(parsed.data, request.user.sub);
    } catch (err) {
      if (err instanceof ImportConflictError) return reply.status(409).send({ error: "IMPORT_CONFLICT", message: err.message });
      throw err;
    }
  });
}
