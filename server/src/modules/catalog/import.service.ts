import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";

export class ImportConflictError extends Error {
  readonly statusCode = 409;
}

export type ImportRow = {
  /** Fila del archivo (para que el usuario ubique el error). */
  row: number;
  sku?: string;
  barcode?: string;
  name?: string;
  variantName?: string;
  category?: string;
  unit?: string;
  /** Precio de venta con IVA, en la lista elegida. */
  price?: number;
  /** Costo neto (queda como último costo de compra). */
  cost?: number;
  /** Stock que queda en el local elegido (fija el valor, no suma). */
  stock?: number;
  minStock?: number;
  /** Meses de garantía del producto (0 = sin garantía). */
  warrantyMonths?: number;
};

/** "12 meses", "1 mes" o "sin garantía". */
const months = (n: number | null | undefined) => (!n ? "sin garantía" : n === 1 ? "1 mes" : `${n} meses`);

export type ImportInput = {
  dryRun: boolean;
  /** Si es false, los productos que ya existen se dejan como están. */
  updateExisting: boolean;
  priceListId?: string;
  branchId?: string;
  rows: ImportRow[];
};

type Action = "create" | "update" | "unchanged" | "error";
type Existing = Prisma.VariantGetPayload<{ include: { product: { include: { category: true; _count: { select: { variants: true } } } }; prices: true; stocks: true } }>;
type Plan = { row: ImportRow; sku: string; action: Action; messages: string[]; existing?: Existing };

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const clean = (s?: string) => (s ?? "").trim().replace(/\s+/g, " ");

/**
 * Carga masiva del catálogo desde una planilla. Cada fila crea o actualiza una variante
 * (busca por SKU y, si no, por código de barras). `dryRun` solo informa qué pasaría.
 * Al aplicar, todo el lote va en una transacción: o entra completo o no entra nada.
 */
export class CatalogImportService {
  constructor(private readonly prisma: PrismaClient) {}

  async run(input: ImportInput, userId: string) {
    const needsList = input.rows.some(r => r.price != null);
    const needsBranch = input.rows.some(r => r.stock != null || r.minStock != null);
    if (needsList) {
      if (!input.priceListId) throw new ImportConflictError("Elige la lista de precios donde quedan los precios");
      if (!await this.prisma.priceList.findUnique({ where: { id: input.priceListId } })) throw new ImportConflictError("La lista de precios no existe");
    }
    if (needsBranch) {
      if (!input.branchId) throw new ImportConflictError("Elige el local donde queda el stock");
      const branch = await this.prisma.branch.findUnique({ where: { id: input.branchId } });
      if (!branch?.isActive) throw new ImportConflictError("El local no existe o está desactivado");
    }

    const plan = await this.plan(input);
    if (!input.dryRun && plan.some(p => p.action === "create" || p.action === "update")) {
      await this.prisma.$transaction((tx) => this.apply(tx, plan, input, userId), { timeout: 120_000, maxWait: 15_000 });
    }
    const count = (a: Action) => plan.filter(p => p.action === a).length;
    return {
      dryRun: input.dryRun,
      created: count("create"), updated: count("update"), unchanged: count("unchanged"), errors: count("error"),
      rows: plan.map(p => ({ row: p.row.row, sku: p.sku, name: clean(p.row.name) || p.existing?.product.name || "", action: p.action, messages: p.messages })),
    };
  }

  private async plan(input: ImportInput): Promise<Plan[]> {
    const skus = [...new Set(input.rows.map(r => clean(r.sku)).filter(Boolean))];
    const barcodes = [...new Set(input.rows.map(r => clean(r.barcode)).filter(Boolean))];
    const include = {
      product: { include: { category: true, _count: { select: { variants: true } } } },
      prices: { where: { priceListId: input.priceListId ?? "" } },
      stocks: { where: { branchId: input.branchId ?? "" } },
    } as const;
    const found = await this.prisma.variant.findMany({
      where: { OR: [{ sku: { in: skus } }, { barcode: { in: barcodes } }] },
      include,
    });
    // Para avisar si una fila nueva se llama igual que un producto que ya existe (típico al
    // reimportar un archivo sin SKU: se duplicaría todo).
    const names = [...new Set(input.rows.filter(r => !clean(r.sku) && !clean(r.barcode)).map(r => clean(r.name)).filter(Boolean))];
    const sameName = names.length ? await this.prisma.product.findMany({
      where: { name: { in: names, mode: "insensitive" } }, select: { name: true, variants: { select: { sku: true }, take: 1 } },
    }) : [];
    const byName = new Map(sameName.map(p => [p.name.toLowerCase(), p.variants[0]?.sku ?? ""]));
    const bySku = new Map(found.map(v => [v.sku, v]));
    const byBarcode = new Map(found.filter(v => v.barcode).map(v => [v.barcode!, v]));
    const seenSku = new Set<string>(), seenBarcode = new Set<string>();

    return input.rows.map((row): Plan => {
      const sku = clean(row.sku), barcode = clean(row.barcode), name = clean(row.name);
      const messages: string[] = [];
      const fail = (msg: string): Plan => ({ row, sku, action: "error", messages: [msg] });
      if (sku && seenSku.has(sku)) return fail(`El SKU ${sku} se repite en el archivo`);
      if (barcode && seenBarcode.has(barcode)) return fail(`El código de barras ${barcode} se repite en el archivo`);
      if (sku) seenSku.add(sku);
      if (barcode) seenBarcode.add(barcode);
      for (const [label, value] of [["precio", row.price], ["costo", row.cost], ["stock", row.stock], ["stock mínimo", row.minStock]] as const) {
        if (value != null && (!Number.isFinite(value) || value < 0)) return fail(`El ${label} debe ser un número de 0 o más`);
      }
      if (row.warrantyMonths != null && (!Number.isInteger(row.warrantyMonths) || row.warrantyMonths < 0 || row.warrantyMonths > 120)) {
        return fail("La garantía va en meses enteros, de 0 (sin garantía) a 120");
      }
      if (name.length > 200 || clean(row.variantName).length > 100 || clean(row.category).length > 100) return fail("Hay un texto demasiado largo (nombre hasta 200 caracteres)");
      if (sku.length > 64 || barcode.length > 64 || clean(row.unit).length > 10) return fail("SKU o código de barras demasiado largo");

      let existing = sku ? bySku.get(sku) : undefined;
      const withBarcode = barcode ? byBarcode.get(barcode) : undefined;
      if (!existing && withBarcode) {
        if (sku) return fail(`El código de barras ${barcode} ya es de "${withBarcode.product.name}" (SKU ${withBarcode.sku})`);
        existing = withBarcode;
      }
      if (existing && barcode && withBarcode && withBarcode.id !== existing.id) {
        return fail(`El código de barras ${barcode} ya es de "${withBarcode.product.name}" (SKU ${withBarcode.sku})`);
      }

      if (!existing) {
        if (!name) return fail("Falta el nombre del producto");
        messages.push("Producto nuevo");
        const twin = !sku && !barcode ? byName.get(name.toLowerCase()) : undefined;
        if (twin !== undefined) messages.push(`Ojo: ya existe un producto con este nombre${twin ? ` (SKU ${twin})` : ""}; sin SKU ni código se creará otro`);
        if (row.price == null) messages.push("Sin precio: no se podrá vender hasta ponerle uno");
        else messages.push(`precio ${clp(row.price)}`);
        if (row.stock != null) messages.push(`stock ${qty.format(row.stock)}`);
        if (row.warrantyMonths) messages.push(`garantía ${months(row.warrantyMonths)}`);
        return { row, sku: sku || "(se genera)", action: "create", messages };
      }
      if (!input.updateExisting) return { row, sku: existing.sku, action: "unchanged", messages: ["Ya existe; no se actualiza"], existing };

      if (name && name !== existing.product.name) messages.push(`nombre "${existing.product.name}" → "${name}"`);
      const variantName = clean(row.variantName);
      if (variantName && variantName !== existing.name) messages.push(`variante "${existing.name}" → "${variantName}"`);
      const category = clean(row.category);
      if (category && category.toLowerCase() !== (existing.product.category?.name ?? "").toLowerCase()) {
        messages.push(`categoría ${existing.product.category?.name ?? "(sin categoría)"} → ${category}`);
      }
      const unit = clean(row.unit).toUpperCase();
      if (unit && unit !== existing.unit) messages.push(`unidad ${existing.unit} → ${unit}`);
      if (row.warrantyMonths != null && (row.warrantyMonths || null) !== (existing.product.warrantyMonths ?? null)) {
        messages.push(`garantía ${months(existing.product.warrantyMonths)} → ${months(row.warrantyMonths)}`);
      }
      if (barcode && barcode !== existing.barcode) messages.push(`código de barras ${existing.barcode ?? "(ninguno)"} → ${barcode}`);
      const currentPrice = existing.prices[0] ? Number(existing.prices[0].price) : null;
      if (row.price != null && Math.round(row.price) !== currentPrice) messages.push(`precio ${currentPrice == null ? "(sin precio)" : clp(currentPrice)} → ${clp(row.price)}`);
      const currentCost = existing.lastPurchaseCost == null ? null : Number(existing.lastPurchaseCost);
      if (row.cost != null && row.cost !== currentCost) messages.push(`costo ${currentCost == null ? "(sin costo)" : clp(currentCost)} → ${clp(row.cost)}`);
      const stockRow = existing.stocks[0];
      if (row.stock != null && row.stock !== Number(stockRow?.quantity ?? 0)) messages.push(`stock ${qty.format(Number(stockRow?.quantity ?? 0))} → ${qty.format(row.stock)}`);
      const currentMin = stockRow?.minQuantity == null ? null : Number(stockRow.minQuantity);
      if (row.minStock != null && row.minStock !== currentMin) messages.push(`mínimo ${currentMin == null ? "(sin mínimo)" : qty.format(currentMin)} → ${qty.format(row.minStock)}`);
      return messages.length
        ? { row, sku: existing.sku, action: "update", messages, existing }
        : { row, sku: existing.sku, action: "unchanged", messages: ["Sin cambios"], existing };
    });
  }

  private async apply(tx: Prisma.TransactionClient, plan: Plan[], input: ImportInput, userId: string) {
    const categories = new Map((await tx.productCategory.findMany()).map(c => [c.name.toLowerCase(), c.id]));
    const categoryId = async (name: string) => {
      const key = name.toLowerCase();
      if (!categories.has(key)) categories.set(key, (await tx.productCategory.create({ data: { name } })).id);
      return categories.get(key)!;
    };
    const movementLines: { variantId: string; quantity: number; previousStock: number; newStock: number }[] = [];
    const changed: string[] = [];

    for (const p of plan) {
      if (p.action !== "create" && p.action !== "update") continue;
      const { row } = p;
      const name = clean(row.name), category = clean(row.category), barcode = clean(row.barcode);
      const variantName = clean(row.variantName), unit = clean(row.unit).toUpperCase();
      let variantId: string;
      if (p.action === "create") {
        const product = await tx.product.create({ data: { name, categoryId: category ? await categoryId(category) : null, warrantyMonths: row.warrantyMonths || null } });
        const group = await tx.variantGroup.create({ data: { name: "Única" } });
        const sku = clean(row.sku) || `SKU-${randomUUID().slice(0, 8).toUpperCase()}`;
        const variant = await tx.variant.create({
          data: {
            productId: product.id, variantGroupId: group.id, sku, name: variantName || "Única", attributes: {},
            unit: unit || "UN", barcode: barcode || null, lastPurchaseCost: row.cost ?? null,
          },
        });
        variantId = variant.id;
        p.sku = sku;
      } else {
        const existing = p.existing!;
        variantId = existing.id;
        const productData: Prisma.ProductUpdateInput = {};
        if (name && name !== existing.product.name) productData.name = name;
        if (category && category.toLowerCase() !== (existing.product.category?.name ?? "").toLowerCase()) {
          productData.category = { connect: { id: await categoryId(category) } };
        }
        if (row.warrantyMonths != null && (row.warrantyMonths || null) !== (existing.product.warrantyMonths ?? null)) {
          productData.warrantyMonths = row.warrantyMonths || null;
        }
        if (Object.keys(productData).length) await tx.product.update({ where: { id: existing.productId }, data: productData });
        const variantData: Prisma.VariantUpdateInput = {};
        if (variantName && variantName !== existing.name) variantData.name = variantName;
        if (unit && unit !== existing.unit) variantData.unit = unit;
        if (barcode && barcode !== existing.barcode) variantData.barcode = barcode;
        if (row.cost != null) variantData.lastPurchaseCost = row.cost;
        if (Object.keys(variantData).length) await tx.variant.update({ where: { id: existing.id }, data: variantData });
      }
      changed.push(p.sku);

      const current = p.existing?.prices[0] ? Number(p.existing.prices[0].price) : null;
      if (row.price != null && input.priceListId && Math.round(row.price) !== current) {
        await tx.salesVariantPrice.upsert({
          where: { variantId_priceListId: { variantId, priceListId: input.priceListId } },
          create: { variantId, priceListId: input.priceListId, price: Math.round(row.price) },
          update: { price: Math.round(row.price), changedAt: new Date() },
        });
      }
      if ((row.stock != null || row.minStock != null) && input.branchId) {
        const branchId = input.branchId;
        // Se bloquea la fila: si se vende justo ahora, la venta espera y no se pierde.
        const locked = await tx.$queryRaw<{ quantity: Prisma.Decimal }[]>`
          SELECT quantity FROM stocks WHERE "branchId" = ${branchId} AND "variantId" = ${variantId} FOR UPDATE`;
        const previous = locked[0] ? Number(locked[0].quantity) : 0;
        const delta = row.stock != null ? row.stock - previous : 0;
        await tx.stock.upsert({
          where: { branchId_variantId: { branchId, variantId } },
          create: { branchId, variantId, quantity: row.stock ?? 0, minQuantity: row.minStock ?? null },
          update: { quantity: { increment: delta }, ...(row.minStock != null ? { minQuantity: row.minStock } : {}) },
        });
        if (delta !== 0) movementLines.push({ variantId, quantity: delta, previousStock: previous, newStock: previous + delta });
      }
    }

    if (movementLines.length && input.branchId) {
      await tx.inventoryMovement.create({
        data: {
          branchId: input.branchId, type: "ADJUSTMENT", notes: "Importación de catálogo", referenceType: "CatalogImport", createdBy: userId,
          lines: { create: movementLines },
        },
      });
    }
    await AuditService.log(tx, {
      userId, action: "IMPORT_CATALOG", entityType: "CatalogImport", entityId: randomUUID(),
      afterData: {
        priceListId: input.priceListId ?? null, branchId: input.branchId ?? null,
        created: plan.filter(p => p.action === "create").length, updated: plan.filter(p => p.action === "update").length,
        skus: changed.slice(0, 500),
      },
    });
  }
}
