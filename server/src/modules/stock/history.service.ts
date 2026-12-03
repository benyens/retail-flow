import type { InventoryMovementType, Prisma, PrismaClient } from "@prisma/client";
import { chileDayStart, nextDay } from "../reports/report.service.js";

/** Como máximo se devuelven los movimientos más nuevos del período (los totales cuentan todo). */
export const MAX_HISTORY_ENTRIES = 1000;
const EPS = 0.0005;
const DOC_LABEL: Record<string, string> = { BOLETA: "Boleta", FACTURA: "Factura", CREDIT_NOTE: "Nota de crédito" };

const lineSelect = {
  id: true, quantity: true, previousStock: true, newStock: true,
  movement: { select: { id: true, type: true, referenceId: true, referenceType: true, notes: true, createdAt: true, createdBy: true } },
} as const;
type Line = Prisma.InventoryLineGetPayload<{ select: typeof lineSelect }>;

const num = (d: Prisma.Decimal | number) => Math.round(Number(d) * 1000) / 1000;
const differs = (a: number, b: number) => Math.abs(a - b) > EPS;

/**
 * Dos movimientos casi simultáneos del mismo producto pueden quedar con la hora invertida
 * (la hora es la del inicio de cada transacción). Si un movimiento no calza con el saldo del
 * anterior y uno de los siguientes, de los mismos segundos, sí calza, se adelanta ese.
 */
function fixNearSimultaneous(lines: Line[]) {
  for (let i = 1; i < lines.length; i++) {
    const expected = num(lines[i - 1]!.newStock);
    if (!differs(num(lines[i]!.previousStock), expected)) continue;
    const at = lines[i]!.movement.createdAt.getTime();
    for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
      if (lines[j]!.movement.createdAt.getTime() - at > 5000) break;
      if (!differs(num(lines[j]!.previousStock), expected)) {
        lines.splice(i, 0, ...lines.splice(j, 1));
        break;
      }
    }
  }
}

/** Historial de stock (kardex) de un producto en un local: cada entrada y salida con su saldo. */
export class StockHistoryService {
  constructor(private prisma: PrismaClient) {}

  async history(branchId: string, variantId: string, from: string, to: string) {
    const variant = await this.prisma.variant.findUnique({
      where: { id: variantId }, select: { id: true, sku: true, name: true, product: { select: { name: true } } },
    });
    if (!variant) return null;
    const start = chileDayStart(from), end = chileDayStart(nextDay(to));
    const inRange = { variantId, movement: { branchId, createdAt: { gte: start, lt: end } } };
    const newestFirst = [{ movement: { createdAt: "desc" as const } }, { id: "desc" as const }];
    const oldestFirst = [{ movement: { createdAt: "asc" as const } }, { id: "asc" as const }];

    const [branch, stock, newest, first, before, after, sums] = await Promise.all([
      this.prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { name: true } }),
      this.prisma.stock.findUnique({ where: { branchId_variantId: { branchId, variantId } }, select: { quantity: true } }),
      this.prisma.inventoryLine.findMany({ where: inRange, select: lineSelect, orderBy: newestFirst, take: MAX_HISTORY_ENTRIES + 1 }),
      this.prisma.inventoryLine.findFirst({ where: inRange, select: lineSelect, orderBy: oldestFirst }),
      this.prisma.inventoryLine.findFirst({ where: { variantId, movement: { branchId, createdAt: { lt: start } } }, select: lineSelect, orderBy: newestFirst }),
      this.prisma.inventoryLine.findFirst({ where: { variantId, movement: { branchId, createdAt: { gte: end } } }, select: lineSelect, orderBy: oldestFirst }),
      this.prisma.$queryRaw<{ type: InventoryMovementType; inq: Prisma.Decimal | null; outq: Prisma.Decimal | null; count: bigint }[]>`
        SELECT m.type, SUM(GREATEST(l.quantity, 0)) AS inq, SUM(GREATEST(-l.quantity, 0)) AS outq, COUNT(*) AS count
        FROM inventory_lines l JOIN inventory_movements m ON m.id = l."movementId"
        WHERE l."variantId" = ${variantId} AND m."branchId" = ${branchId} AND m."createdAt" >= ${start} AND m."createdAt" < ${end}
        GROUP BY m.type`,
    ]);

    const truncated = newest.length > MAX_HISTORY_ENTRIES;
    const lines = newest.slice(0, MAX_HISTORY_ENTRIES).reverse();
    // Para revisar el primero se usa el movimiento anterior al período (si se muestra todo).
    const chain = !truncated && before ? [before, ...lines] : lines;
    fixNearSimultaneous(chain);
    const ordered = !truncated && before ? chain.slice(1) : chain;

    const currentStock = num(stock?.quantity ?? 0);
    // Inicio y cierre según el orden ya corregido (si se muestra todo el período).
    const opening = !truncated && ordered[0] ? num(ordered[0].previousStock)
      : first ? num(first.previousStock) : before ? num(before.newStock) : after ? num(after.previousStock) : currentStock;
    const last = ordered[ordered.length - 1];
    const closing = last ? num(last.newStock) : opening;

    // Para qué es cada movimiento: documentos de venta y facturas de compra, y quién lo hizo.
    const refIds = (type: string) => [...new Set(ordered.filter((l) => l.movement.referenceType === type && l.movement.referenceId).map((l) => l.movement.referenceId!))];
    const [docs, invoices, users] = await Promise.all([
      this.prisma.salesDocument.findMany({ where: { id: { in: refIds("SalesDocument") } }, select: { id: true, docType: true, folio: true } }),
      this.prisma.purchaseInvoice.findMany({ where: { id: { in: refIds("PurchaseInvoice") } }, select: { id: true, invoiceNumber: true, supplier: { select: { name: true } } } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(ordered.map((l) => l.movement.createdBy))] } }, select: { id: true, name: true } }),
    ]);
    const docById = new Map(docs.map((d) => [d.id, d]));
    const invoiceById = new Map(invoices.map((i) => [i.id, i]));
    const userName = new Map(users.map((u) => [u.id, u.name]));

    const describe = (l: Line): { label: string; detail?: string; link?: string } => {
      const m = l.movement;
      const notes = m.notes ?? undefined;
      if (m.referenceType === "SalesDocument" && m.referenceId) {
        const d = docById.get(m.referenceId);
        const doc = d ? `${DOC_LABEL[d.docType] ?? d.docType}${d.folio ? ` N° ${d.folio}` : ""}` : "Venta";
        const link = `/comprobante/${m.referenceId}`;
        if (m.type === "SALE") return { label: doc, link };
        if (d?.docType === "CREDIT_NOTE") return { label: doc, link };
        return { label: `Anulación de ${doc.toLowerCase()}`, detail: notes?.replace(/^Anulación interna:\s*/, "") || undefined, link };
      }
      if (m.referenceType === "PurchaseInvoice" && m.referenceId) {
        const inv = invoiceById.get(m.referenceId);
        return { label: inv ? `Compra · factura ${inv.invoiceNumber} de ${inv.supplier.name}` : "Compra", detail: notes, link: "/admin/facturas" };
      }
      switch (m.referenceType) {
        case "StockTransfer": return { label: notes ?? "Traslado", link: "/admin/traslados" };
        case "StockCount": return { label: notes ?? "Toma de inventario", link: m.referenceId ? `/admin/inventario/${m.referenceId}` : "/admin/inventario" };
        case "StockLoss":
        case "StockLossVoid": return { label: notes ?? "Merma", link: "/admin/mermas" };
        case "StockLot": return { label: notes ?? "Baja de lote vencido", link: "/admin/vencimientos" };
        case "SupplierReturn":
        case "SupplierReturnVoid": return { label: notes ?? "Devolución a proveedor", link: "/admin/devoluciones-proveedor" };
        case "CatalogImport": return { label: "Carga desde Excel" };
        default: return { label: m.type === "ADJUSTMENT" ? "Ajuste manual" : m.type, detail: notes };
      }
    };

    let gaps = 0;
    const entries = ordered.map((l, i) => {
      const prev = i > 0 ? ordered[i - 1] : !truncated ? before : null;
      const gap = prev && differs(num(l.previousStock), num(prev.newStock)) ? num(num(l.previousStock) - num(prev.newStock)) : undefined;
      if (gap !== undefined) gaps++;
      return {
        id: l.id, movementId: l.movement.id, createdAt: l.movement.createdAt.toISOString(), type: l.movement.type,
        ...describe(l),
        quantity: num(l.quantity), previousStock: num(l.previousStock), newStock: num(l.newStock),
        userName: userName.get(l.movement.createdBy) ?? "",
        ...(gap !== undefined ? { gap } : {}),
      };
    }).reverse();

    // Si el período llega hasta hoy, el último saldo debería ser el stock actual.
    const currentGap = !after && differs(currentStock, closing) ? num(currentStock - closing) : undefined;
    const byType = sums.map((r) => ({ type: r.type, in: num(r.inq ?? 0), out: num(r.outq ?? 0), count: Number(r.count) }))
      .sort((a, b) => b.count - a.count);

    return {
      branchId, branchName: branch.name, variantId, sku: variant.sku,
      productName: variant.name && variant.name !== "Única" && variant.name !== variant.product.name ? `${variant.product.name} · ${variant.name}` : variant.product.name,
      currentStock, from, to, opening, closing,
      totals: {
        in: num(byType.reduce((t, r) => t + r.in, 0)), out: num(byType.reduce((t, r) => t + r.out, 0)),
        count: byType.reduce((t, r) => t + r.count, 0), gaps,
      },
      byType, entries, truncated,
      ...(currentGap !== undefined ? { currentGap } : {}),
    };
  }
}
