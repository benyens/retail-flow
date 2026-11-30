import type { Prisma, PrismaClient } from '@prisma/client';

const label = (product: string, variant: string) => (variant && variant !== 'Única' && variant !== product ? `${product} · ${variant}` : product);

/**
 * Pedido sugerido de un local: cuánto comprar de cada producto para cubrir `coverDays` días
 * al ritmo de venta de los últimos `days` (y nunca bajo el stock mínimo), descontando lo que
 * ya viene en traslados. Se agrupa por el último proveedor al que se le compró.
 */
export class ReorderService {
  constructor(private readonly prisma: PrismaClient) {}

  async suggest(branchId: string, days: number, coverDays: number) {
    const from = new Date(Date.now() - days * 86_400_000);
    const [sold, stocks, incoming] = await Promise.all([
      this.prisma.$queryRaw<{ variantId: string; sold: Prisma.Decimal }[]>`
        SELECT l."variantId", SUM(CASE WHEN d."docType" = 'CREDIT_NOTE' THEN -l.quantity ELSE l.quantity END) AS sold
        FROM sales_lines l JOIN sales_documents d ON d.id = l."salesDocumentId"
        WHERE d."branchId" = ${branchId} AND d.status = 'ISSUED' AND d."createdAt" >= ${from}
        GROUP BY l."variantId"`,
      this.prisma.stock.findMany({ where: { branchId }, select: { variantId: true, quantity: true, minQuantity: true } }),
      this.prisma.stockTransferLine.groupBy({
        by: ['variantId'], where: { transfer: { toBranchId: branchId, status: 'IN_TRANSIT' } }, _sum: { quantity: true },
      }),
    ]);
    const soldBy = new Map(sold.map(s => [s.variantId, Math.max(0, Number(s.sold))]));
    const stockBy = new Map(stocks.map(s => [s.variantId, s]));
    const incomingBy = new Map(incoming.map(i => [i.variantId, Number(i._sum.quantity ?? 0)]));
    const candidates = [...new Set([...soldBy.keys(), ...stocks.filter(s => s.minQuantity != null).map(s => s.variantId)])];
    if (!candidates.length) return { branchId, days, coverDays, generatedAt: new Date().toISOString(), groups: [] };

    const [variants, lastPurchase] = await Promise.all([
      this.prisma.variant.findMany({
        where: { id: { in: candidates }, isActive: true, product: { isActive: true } },
        select: { id: true, name: true, sku: true, barcode: true, unit: true, lastPurchaseCost: true, product: { select: { name: true } } },
      }),
      // Último proveedor de cada producto: primero las compras de este local, después las de otros.
      this.prisma.$queryRaw<{ variantId: string; supplierId: string; unitCost: Prisma.Decimal }[]>`
        SELECT DISTINCT ON (pl."variantId") pl."variantId", pi."supplierId", pl."unitCost"
        FROM purchase_lines pl JOIN purchase_invoices pi ON pi.id = pl."purchaseInvoiceId"
        WHERE pl."variantId" = ANY(${candidates}::text[])
        ORDER BY pl."variantId", (pi."branchId" = ${branchId}) DESC, pi."invoiceDate" DESC, pi."createdAt" DESC`,
    ]);
    const purchaseBy = new Map(lastPurchase.map(p => [p.variantId, p]));
    const suppliers = await this.prisma.supplier.findMany({
      where: { id: { in: [...new Set(lastPurchase.map(p => p.supplierId))] } }, select: { id: true, name: true, phone: true },
    });
    const supplierBy = new Map(suppliers.map(s => [s.id, s]));

    type Item = {
      variantId: string; name: string; sku: string; barcode?: string; unit: string; stock: number; minQuantity: number | null;
      incoming: number; soldUnits: number; dailyRate: number; daysLeft: number | null; suggested: number; unitCost: number | null;
    };
    const groups = new Map<string, { supplierId: string | null; supplierName: string; supplierPhone?: string; items: Item[]; estimatedCost: number }>();
    for (const v of variants) {
      const stockRow = stockBy.get(v.id);
      const stock = Number(stockRow?.quantity ?? 0);
      const min = stockRow?.minQuantity == null ? null : Number(stockRow.minQuantity);
      const soldUnits = soldBy.get(v.id) ?? 0;
      const dailyRate = soldUnits / days;
      const coming = incomingBy.get(v.id) ?? 0;
      const target = Math.max(min ?? 0, Math.ceil(dailyRate * coverDays));
      const suggested = Math.max(0, Math.ceil(target - stock - coming));
      if (suggested <= 0) continue;
      const purchase = purchaseBy.get(v.id);
      const unitCost = purchase ? Number(purchase.unitCost) : v.lastPurchaseCost == null ? null : Number(v.lastPurchaseCost);
      const supplier = purchase ? supplierBy.get(purchase.supplierId) : undefined;
      const key = supplier?.id ?? '';
      if (!groups.has(key)) groups.set(key, { supplierId: supplier?.id ?? null, supplierName: supplier?.name ?? 'Sin proveedor registrado', supplierPhone: supplier?.phone ?? undefined, items: [], estimatedCost: 0 });
      const group = groups.get(key)!;
      group.items.push({
        variantId: v.id, name: label(v.product.name, v.name), sku: v.sku, barcode: v.barcode ?? undefined, unit: v.unit,
        stock, minQuantity: min, incoming: coming, soldUnits, dailyRate: Math.round(dailyRate * 100) / 100,
        daysLeft: dailyRate > 0 ? Math.floor(Math.max(0, stock) / dailyRate) : null, suggested, unitCost,
      });
      group.estimatedCost += unitCost == null ? 0 : Math.round(unitCost * suggested);
    }
    const result = [...groups.values()];
    for (const g of result) g.items.sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.name.localeCompare(b.name));
    result.sort((a, b) => (a.supplierId ? 0 : 1) - (b.supplierId ? 0 : 1) || a.supplierName.localeCompare(b.supplierName));
    return { branchId, days, coverDays, generatedAt: new Date().toISOString(), groups: result };
  }
}
