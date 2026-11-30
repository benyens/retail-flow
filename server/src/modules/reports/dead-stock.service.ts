import type { Prisma, PrismaClient } from '@prisma/client';
import { branchPriceListId } from '../catalog/price-list.js';

const DAY = 86_400_000;
const label = (product: string, variant: string) => (variant && variant !== 'Única' && variant !== product ? `${product} · ${variant}` : product);

/**
 * Productos sin movimiento de un local: tienen stock, no se venden hace `days` días (o nunca)
 * y llevan al menos esos días en el local (desde su primera entrada registrada; lo recién
 * llegado no cuenta). El capital detenido es stock × último costo neto. Para cada uno dice
 * en qué otros locales del usuario sí se vendió en el mismo período (para trasladarlo).
 */
export class DeadStockService {
  constructor(private readonly prisma: PrismaClient) {}

  async report(branchId: string, days: number, userBranchIds: string[]) {
    const now = Date.now();
    const cutoff = new Date(now - days * DAY);
    const base = { branchId, days, generatedAt: new Date(now).toISOString() };
    const stocks = await this.prisma.stock.findMany({ where: { branchId, quantity: { gt: 0 } }, select: { variantId: true, quantity: true } });
    const ids = stocks.map((s) => s.variantId);
    const empty = { ...base, totals: { items: 0, units: 0, costValue: 0, priceValue: 0, withoutCost: 0 }, items: [] };
    if (!ids.length) return empty;

    const [sales, entries] = await Promise.all([
      this.prisma.$queryRaw<{ variantId: string; lastSale: Date }[]>`
        SELECT l."variantId", max(d."createdAt") AS "lastSale"
        FROM sales_lines l JOIN sales_documents d ON d.id = l."salesDocumentId"
        WHERE d."branchId" = ${branchId} AND d.status = 'ISSUED' AND d."docType" <> 'CREDIT_NOTE'
          AND l."variantId" = ANY(${ids}::text[])
        GROUP BY l."variantId"`,
      // Entradas = cualquier movimiento que subió el stock (compra, traslado recibido, ajuste, devolución, importación).
      this.prisma.$queryRaw<{ variantId: string; firstEntry: Date; lastEntry: Date }[]>`
        SELECT il."variantId", min(m."createdAt") AS "firstEntry", max(m."createdAt") AS "lastEntry"
        FROM inventory_lines il JOIN inventory_movements m ON m.id = il."movementId"
        WHERE m."branchId" = ${branchId} AND il."newStock" > il."previousStock" AND il."variantId" = ANY(${ids}::text[])
        GROUP BY il."variantId"`,
    ]);
    const lastSaleBy = new Map(sales.map((s) => [s.variantId, s.lastSale]));
    const entryBy = new Map(entries.map((e) => [e.variantId, e]));
    const stockBy = new Map(stocks.map((s) => [s.variantId, Number(s.quantity)]));
    const candidates = ids.filter((id) => {
      const last = lastSaleBy.get(id), first = entryBy.get(id)?.firstEntry;
      return (!last || last < cutoff) && (!first || first < cutoff);
    });
    if (!candidates.length) return empty;

    const others = userBranchIds.filter((id) => id !== branchId);
    const listId = await branchPriceListId(this.prisma, branchId);
    const [variants, prices, lastPurchase, elsewhere, branches] = await Promise.all([
      this.prisma.variant.findMany({
        where: { id: { in: candidates } },
        select: { id: true, name: true, sku: true, barcode: true, unit: true, isActive: true, lastPurchaseCost: true,
          product: { select: { name: true, isActive: true, category: { select: { id: true, name: true } } } } },
      }),
      this.prisma.salesVariantPrice.findMany({ where: { priceListId: listId, variantId: { in: candidates } }, select: { variantId: true, price: true } }),
      this.prisma.$queryRaw<{ variantId: string; supplierId: string }[]>`
        SELECT DISTINCT ON (pl."variantId") pl."variantId", pi."supplierId"
        FROM purchase_lines pl JOIN purchase_invoices pi ON pi.id = pl."purchaseInvoiceId"
        WHERE pl."variantId" = ANY(${candidates}::text[])
        ORDER BY pl."variantId", (pi."branchId" = ${branchId}) DESC, pi."invoiceDate" DESC, pi."createdAt" DESC`,
      others.length
        ? this.prisma.$queryRaw<{ branchId: string; variantId: string; units: Prisma.Decimal }[]>`
            SELECT d."branchId", l."variantId", SUM(CASE WHEN d."docType" = 'CREDIT_NOTE' THEN -l.quantity ELSE l.quantity END) AS units
            FROM sales_lines l JOIN sales_documents d ON d.id = l."salesDocumentId"
            WHERE d."branchId" = ANY(${others}::text[]) AND d.status = 'ISSUED' AND d."createdAt" >= ${cutoff}
              AND l."variantId" = ANY(${candidates}::text[])
            GROUP BY d."branchId", l."variantId"
            HAVING SUM(CASE WHEN d."docType" = 'CREDIT_NOTE' THEN -l.quantity ELSE l.quantity END) > 0`
        : Promise.resolve([] as { branchId: string; variantId: string; units: Prisma.Decimal }[]),
      this.prisma.branch.findMany({ where: { id: { in: others } }, select: { id: true, name: true } }),
    ]);
    const priceBy = new Map(prices.map((p) => [p.variantId, Number(p.price)]));
    const suppliers = await this.prisma.supplier.findMany({ where: { id: { in: [...new Set(lastPurchase.map((p) => p.supplierId))] } }, select: { id: true, name: true } });
    const supplierName = new Map(suppliers.map((s) => [s.id, s.name]));
    const supplierBy = new Map(lastPurchase.map((p) => [p.variantId, supplierName.get(p.supplierId) ?? null]));
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    const elsewhereBy = new Map<string, { branchId: string; branchName: string; units: number }[]>();
    for (const e of elsewhere) {
      const list = elsewhereBy.get(e.variantId) ?? [];
      list.push({ branchId: e.branchId, branchName: branchName.get(e.branchId) ?? e.branchId, units: Number(e.units) });
      elsewhereBy.set(e.variantId, list);
    }

    const items = variants.map((v) => {
      const stock = stockBy.get(v.id) ?? 0;
      const unitCost = v.lastPurchaseCost == null ? null : Number(v.lastPurchaseCost);
      const price = priceBy.get(v.id) ?? null;
      const lastSale = lastSaleBy.get(v.id) ?? null;
      const entry = entryBy.get(v.id);
      return {
        variantId: v.id, name: label(v.product.name, v.name), sku: v.sku, barcode: v.barcode ?? undefined, unit: v.unit,
        categoryId: v.product.category?.id ?? null, categoryName: v.product.category?.name ?? null, isActive: v.isActive && v.product.isActive,
        stock, unitCost, price,
        costValue: unitCost == null ? null : Math.round(stock * unitCost),
        priceValue: price == null ? null : Math.round(stock * price),
        lastSale: lastSale?.toISOString() ?? null,
        daysWithoutSale: lastSale ? Math.floor((now - lastSale.getTime()) / DAY) : null,
        firstEntry: entry?.firstEntry.toISOString() ?? null,
        lastEntry: entry?.lastEntry.toISOString() ?? null,
        supplierName: supplierBy.get(v.id) ?? null,
        soldElsewhere: (elsewhereBy.get(v.id) ?? []).sort((a, b) => b.units - a.units),
      };
    });
    items.sort((a, b) => (b.costValue ?? -1) - (a.costValue ?? -1) || (b.priceValue ?? 0) - (a.priceValue ?? 0) || a.name.localeCompare(b.name));
    const totals = items.reduce((t, i) => ({
      items: t.items + 1, units: t.units + i.stock,
      costValue: t.costValue + (i.costValue ?? 0), priceValue: t.priceValue + (i.priceValue ?? 0),
      withoutCost: t.withoutCost + (i.unitCost == null ? 1 : 0),
    }), { items: 0, units: 0, costValue: 0, priceValue: 0, withoutCost: 0 });
    totals.units = Math.round(totals.units * 1000) / 1000;
    return { ...base, totals, items };
  }
}
