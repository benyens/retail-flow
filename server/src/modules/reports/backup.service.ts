import type { PrismaClient } from "@prisma/client";
import { AuditService } from "./audit.service.js";
import { chileDayStart } from "./report.service.js";
import { REASON_LABEL } from "../stock/loss.service.js";
import { RETURN_REASON_LABEL } from "../purchases/supplier-return.service.js";
import { ABSENCE_LABEL } from "../employees/employee.service.js";

export class BackupTooLargeError extends Error {
  readonly statusCode = 422;
}

/** Líneas de venta máximas por descarga (para no tumbar el servidor ni el navegador). */
export const MAX_SALE_LINES = 60_000;

/** Tipo de columna: el navegador lo usa para dejar fechas y montos como tales en Excel. */
export type BackupColumnKind = "text" | "number" | "money" | "date" | "datetime";
export type BackupCell = string | number | null;
export interface BackupSheet { name: string; columns: { header: string; kind: BackupColumnKind }[]; rows: BackupCell[][] }

type Col<T> = [header: string, kind: BackupColumnKind, value: (row: T) => BackupCell];
const sheet = <T>(name: string, items: T[], cols: Col<T>[]): BackupSheet => ({
  name,
  columns: cols.map(([header, kind]) => ({ header, kind })),
  rows: items.map((item) => cols.map(([, , value]) => value(item))),
});

// Fechas como texto "AAAA-MM-DD HH:MM" en horario de Chile (o "AAAA-MM-DD" para las de solo día,
// que se guardan a medianoche UTC). El navegador las convierte en fechas de Excel.
const chileParts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const at = (d: Date | null | undefined): BackupCell => {
  if (!d) return null;
  const p = Object.fromEntries(chileParts.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};
const day = (d: Date | null | undefined): BackupCell => (d ? d.toISOString().slice(0, 10) : null);
const num = (v: unknown): BackupCell => (v == null ? null : Number(v));
const dayAfter = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const label = (v: { name: string; product: { name: string } }) => (v.name && v.name !== "Única" ? `${v.product.name} · ${v.name}` : v.product.name);

const DOC: Record<string, string> = { BOLETA: "Boleta", FACTURA: "Factura", CREDIT_NOTE: "Nota de crédito" };
const STATUS: Record<string, string> = { ISSUED: "Emitida", VOID_INTERNAL: "Anulada", PENDING_ISSUE: "Pendiente", REJECTED: "Rechazada" };
const METHOD: Record<string, string> = { CASH: "Efectivo", CARD: "Tarjeta", TRANSFER: "Transferencia", CHECK: "Cheque", OTHER: "Otro", ACCOUNT: "Fiado" };
const CONCEPT: Record<string, string> = {
  WITHDRAW_TO_SAFE: "Retiro a bóveda", PETTY_CASH_EXPENSE: "Gasto menor", ADVANCE_EMPLOYEE: "Adelanto trabajador", BONUS_AGUINALDO: "Aguinaldo",
  REFUND_CUSTOMER: "Reembolso cliente", OTHER: "Otro", ACCOUNT_PAYMENT: "Abono de fiado", SUPPLIER_PAYMENT: "Pago a proveedor",
};
const ENTRY: Record<string, string> = { CHARGE: "Compra fiada", PAYMENT: "Abono", ADJUSTMENT: "Ajuste", VOID: "Venta anulada", REFUND: "Devolución" };
const EXPENSE: Record<string, string> = {
  RENT: "Arriendo", SALARIES: "Sueldos y leyes sociales", UTILITIES: "Luz, agua y gas", TELECOM: "Internet y teléfono", TAXES: "Patentes, permisos e impuestos",
  SERVICES: "Servicios", BANK: "Comisiones bancarias", MAINTENANCE: "Mantención y reparaciones", SUPPLIES: "Insumos del local", TRANSPORT: "Transporte y fletes",
  MARKETING: "Publicidad", OTHER: "Otros",
};
const yesNo = (b: boolean) => (b ? "Sí" : "No");
/** "Precio Normal" y no "Precio Precio Normal" cuando la lista ya se llama así. */
export const priceHeader = (list: string) => (/^precio\b/i.test(list.trim()) ? list.trim() : `Precio ${list.trim()}`);

/**
 * Respaldo para descargar como Excel (el navegador arma el archivo con estas hojas): maestros
 * completos (productos con precios y costo, clientes, proveedores), stock de los locales del
 * usuario y, del rango pedido, ventas con su detalle, compras, gastos, movimientos y cierres de
 * caja y fiado de esos locales. Solo ADMIN; cada descarga queda en la auditoría.
 */
export class BackupService {
  constructor(private readonly prisma: PrismaClient) {}

  async export(branchIds: string[], from: string, to: string, actorId: string) {
    const inRange = { gte: chileDayStart(from), lt: chileDayStart(dayAfter(to)) };
    const daysInRange = { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${dayAfter(to)}T00:00:00Z`) };
    const inBranches = { in: branchIds };
    const lineCount = await this.prisma.salesLine.count({ where: { salesDocument: { createdAt: inRange, branchId: inBranches } } });
    if (lineCount > MAX_SALE_LINES) {
      throw new BackupTooLargeError(`El período tiene ${lineCount.toLocaleString("es-CL")} líneas de venta. Descárgalo en partes más cortas (hasta ${MAX_SALE_LINES.toLocaleString("es-CL")}).`);
    }

    const [company, branches, lists, variants, prices, stocks, customers, suppliers, users, registers, promotions, tiers] = await Promise.all([
      this.prisma.company.findFirst({ orderBy: { id: "asc" } }),
      this.prisma.branch.findMany({ select: { id: true, name: true } }),
      this.prisma.priceList.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }] }),
      this.prisma.variant.findMany({ include: { product: { include: { category: true } } }, orderBy: [{ product: { name: "asc" } }, { name: "asc" }] }),
      this.prisma.salesVariantPrice.findMany({ select: { variantId: true, priceListId: true, price: true } }),
      this.prisma.stock.findMany({ where: { branchId: inBranches }, select: { branchId: true, variantId: true, quantity: true, minQuantity: true } }),
      this.prisma.customer.findMany({ orderBy: { name: "asc" } }),
      this.prisma.supplier.findMany({ orderBy: { name: "asc" } }),
      this.prisma.user.findMany({ select: { id: true, name: true } }),
      this.prisma.cashRegister.findMany({ select: { id: true, name: true } }),
      this.prisma.promotion.findMany({ select: { id: true, name: true } }),
      this.prisma.wholesaleTier.findMany({
        include: { priceList: true, variantGroup: { include: { variants: { select: { name: true, product: { select: { name: true } } } } } } },
        orderBy: [{ variantGroup: { name: "asc" } }, { minQty: "asc" }],
      }),
    ]);
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const registerName = new Map(registers.map((r) => [r.id, r.name]));
    const promoName = new Map(promotions.map((p) => [p.id, p.name]));
    const variantById = new Map(variants.map((v) => [v.id, v]));
    const customerById = new Map(customers.map((c) => [c.id, c]));
    const priceOf = new Map(prices.map((p) => [`${p.variantId}|${p.priceListId}`, Number(p.price)]));
    const listsWithPrices = new Set(prices.map((p) => p.priceListId));

    const [docs, purchases, expenses, movements, sessions, entries, losses, returnLines, employees, absences, advances] = await Promise.all([
      this.prisma.salesDocument.findMany({
        where: { createdAt: inRange, branchId: inBranches }, orderBy: { createdAt: "asc" },
        include: { lines: true, payments: true, cashSession: { select: { cashRegisterId: true } } },
      }),
      this.prisma.purchaseInvoice.findMany({ where: { invoiceDate: daysInRange, branchId: inBranches }, include: { supplier: true }, orderBy: { invoiceDate: "asc" } }),
      this.prisma.expense.findMany({ where: { date: daysInRange, branchId: inBranches }, orderBy: { date: "asc" } }),
      this.prisma.cashMovement.findMany({
        where: { createdAt: inRange, cashSession: { cashRegister: { branchId: inBranches } } },
        include: { cashSession: { include: { cashRegister: true } } }, orderBy: { createdAt: "asc" },
      }),
      this.prisma.cashSession.findMany({ where: { closedAt: inRange, cashRegister: { branchId: inBranches } }, include: { cashRegister: true }, orderBy: { closedAt: "asc" } }),
      this.prisma.customerAccountEntry.findMany({ where: { createdAt: inRange, branchId: inBranches }, orderBy: { createdAt: "asc" } }),
      this.prisma.stockLoss.findMany({ where: { createdAt: inRange, branchId: inBranches }, orderBy: { createdAt: "asc" } }),
      this.prisma.supplierReturnLine.findMany({
        where: { supplierReturn: { createdAt: inRange, branchId: inBranches } },
        include: { supplierReturn: { include: { supplier: { select: { name: true } }, purchaseInvoice: { select: { invoiceNumber: true } } } } },
        orderBy: [{ supplierReturn: { createdAt: "asc" } }, { id: "asc" }],
      }),
      // Personal de esos locales (el respaldo es solo para ADMIN: lleva los sueldos).
      this.prisma.employee.findMany({ where: { branchId: inBranches }, orderBy: [{ branchId: "asc" }, { name: "asc" }] }),
      this.prisma.employeeAbsence.findMany({
        where: { employee: { branchId: inBranches }, startDate: { lt: daysInRange.lt }, endDate: { gte: daysInRange.gte } },
        include: { employee: { select: { name: true, rut: true, branchId: true } } }, orderBy: [{ startDate: "asc" }, { id: "asc" }],
      }),
      this.prisma.employeeAdvance.findMany({
        where: { employee: { branchId: inBranches }, paidAt: daysInRange },
        include: { employee: { select: { name: true, rut: true, branchId: true } } }, orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
      }),
    ]);

    type V = (typeof variants)[number];
    const stockRows = stocks
      .map((s) => ({ ...s, variant: variantById.get(s.variantId), branch: branchName.get(s.branchId) ?? "" }))
      .sort((a, b) => a.branch.localeCompare(b.branch) || (a.variant ? label(a.variant) : "").localeCompare(b.variant ? label(b.variant) : ""));
    type D = (typeof docs)[number];
    const lineRows = docs.flatMap((d) => d.lines.map((line) => ({ d, line, v: variantById.get(line.variantId) })));

    const sheets: BackupSheet[] = [
      sheet<V>("Productos", variants, [
        ["SKU", "text", (v) => v.sku],
        ["Código de barras", "text", (v) => v.barcode ?? null],
        ["Producto", "text", (v) => v.product.name],
        ["Variante", "text", (v) => v.name],
        ["Categoría", "text", (v) => v.product.category?.name ?? null],
        ["Activo", "text", (v) => yesNo(v.isActive && v.product.isActive)],
        ["Costo neto", "money", (v) => num(v.lastPurchaseCost)],
        ...lists.filter((l) => listsWithPrices.has(l.id)).map((l): Col<V> => [priceHeader(l.name), "money", (v) => priceOf.get(`${v.id}|${l.id}`) ?? null]),
      ]),
      sheet("Precios mayoristas", tiers, [
        ["Grupo", "text", (t) => t.variantGroup.name],
        ["Productos del grupo", "text", (t) => {
          const names = t.variantGroup.variants.map(label);
          return names.slice(0, 8).join(" / ") + (names.length > 8 ? ` y ${names.length - 8} más` : "") || null;
        }],
        ["Lista", "text", (t) => t.priceList.name],
        ["Desde (unidades)", "number", (t) => t.minQty],
        ["Precio unitario", "money", (t) => Number(t.unitPrice)],
      ]),
      sheet("Stock", stockRows, [
        ["Local", "text", (s) => s.branch],
        ["SKU", "text", (s) => s.variant?.sku ?? null],
        ["Producto", "text", (s) => (s.variant ? label(s.variant) : s.variantId)],
        ["Stock", "number", (s) => Number(s.quantity)],
        ["Mínimo", "number", (s) => num(s.minQuantity)],
      ]),
      sheet("Clientes", customers, [
        ["Nombre", "text", (c) => c.name],
        ["RUT", "text", (c) => c.rut],
        ["Correo", "text", (c) => c.email ?? null],
        ["Teléfono", "text", (c) => c.phone ?? null],
        ["Dirección", "text", (c) => c.address ?? null],
        ["Cupo fiado", "money", (c) => num(c.creditLimit)],
        ["Deuda", "money", (c) => Number(c.balance)],
      ]),
      sheet("Proveedores", suppliers, [
        ["Nombre", "text", (s) => s.name],
        ["RUT", "text", (s) => s.rut],
        ["Correo", "text", (s) => s.email ?? null],
        ["Teléfono", "text", (s) => s.phone ?? null],
        ["Dirección", "text", (s) => s.address ?? null],
        ["Rubro", "text", (s) => s.businessLine ?? null],
        ["Activo", "text", (s) => yesNo(s.isActive)],
      ]),
      sheet<D>("Ventas", docs, [
        ["Fecha", "datetime", (d) => at(d.createdAt)],
        ["Local", "text", (d) => branchName.get(d.branchId) ?? null],
        ["Caja", "text", (d) => registerName.get(d.cashSession.cashRegisterId) ?? null],
        ["Cajero/a", "text", (d) => userName.get(d.createdBy) ?? null],
        ["Documento", "text", (d) => DOC[d.docType] ?? d.docType],
        ["Folio", "text", (d) => d.folio ?? null],
        ["Estado", "text", (d) => STATUS[d.status] ?? d.status],
        ["Cliente", "text", (d) => (d.customerId ? customerById.get(d.customerId)?.name ?? null : null)],
        ["RUT cliente", "text", (d) => (d.customerId ? customerById.get(d.customerId)?.rut ?? null : null)],
        ["Neto", "money", (d) => Number(d.subtotal)],
        ["IVA", "money", (d) => Number(d.tax)],
        ["Total", "money", (d) => Number(d.total)],
        ["Descuento", "money", (d) => Number(d.discountTotal)],
        ["Motivo descuento", "text", (d) => d.discountReason ?? null],
        ["Pagos", "text", (d) => d.payments.map((p) => `${METHOD[p.method] ?? p.method} ${Number(p.amount).toLocaleString("es-CL")}`).join(" + ") || null],
      ]),
      sheet("Detalle ventas", lineRows, [
        ["Fecha", "datetime", ({ d }) => at(d.createdAt)],
        ["Local", "text", ({ d }) => branchName.get(d.branchId) ?? null],
        ["Documento", "text", ({ d }) => DOC[d.docType] ?? d.docType],
        ["Folio", "text", ({ d }) => d.folio ?? null],
        ["Estado", "text", ({ d }) => STATUS[d.status] ?? d.status],
        ["SKU", "text", ({ v }) => v?.sku ?? null],
        ["Producto", "text", ({ v, line }) => (v ? label(v) : line.variantId)],
        ["Cantidad", "number", ({ line }) => Number(line.quantity)],
        ["Precio unitario", "money", ({ line }) => Number(line.unitPrice)],
        ["Descuento", "money", ({ line }) => Number(line.discountAmount)],
        ["Subtotal", "money", ({ line }) => Number(line.subtotal)],
        ["Costo neto unitario", "money", ({ line }) => num(line.unitCost)],
        ["Promoción", "text", ({ line }) => (line.promotionId ? promoName.get(line.promotionId) ?? null : null)],
      ]),
      sheet("Compras", purchases, [
        ["Fecha", "date", (p) => day(p.invoiceDate)],
        ["Local", "text", (p) => branchName.get(p.branchId) ?? null],
        ["Proveedor", "text", (p) => p.supplier.name],
        ["RUT proveedor", "text", (p) => p.supplier.rut],
        ["N° factura", "text", (p) => p.invoiceNumber],
        ["Neto", "money", (p) => Number(p.subtotal)],
        ["IVA", "money", (p) => Number(p.tax)],
        ["Total", "money", (p) => Number(p.total)],
        ["Pagado", "money", (p) => Number(p.paidAmount)],
        ["Vence", "date", (p) => day(p.dueDate)],
      ]),
      sheet("Gastos", expenses, [
        ["Fecha", "date", (e) => day(e.date)],
        ["Local", "text", (e) => branchName.get(e.branchId) ?? null],
        ["Categoría", "text", (e) => EXPENSE[e.category] ?? e.category],
        ["Descripción", "text", (e) => e.description],
        ["Medio", "text", (e) => METHOD[e.method] ?? e.method],
        ["Monto", "money", (e) => Number(e.amount)],
        ["Nota", "text", (e) => e.notes ?? null],
      ]),
      sheet("Movimientos de caja", movements, [
        ["Fecha", "datetime", (m) => at(m.createdAt)],
        ["Local", "text", (m) => branchName.get(m.cashSession.cashRegister.branchId) ?? null],
        ["Caja", "text", (m) => m.cashSession.cashRegister.name],
        ["Tipo", "text", (m) => (m.type === "IN" ? "Ingreso" : "Egreso")],
        ["Concepto", "text", (m) => CONCEPT[m.concept] ?? m.concept],
        ["Monto", "money", (m) => Number(m.amount)],
        ["Motivo", "text", (m) => m.reason],
        ["Autorizó", "text", (m) => userName.get(m.authorizedBy ?? "") ?? null],
      ]),
      sheet("Cierres de caja", sessions, [
        ["Apertura", "datetime", (s) => at(s.openedAt)],
        ["Cierre", "datetime", (s) => at(s.closedAt)],
        ["Local", "text", (s) => branchName.get(s.cashRegister.branchId) ?? null],
        ["Caja", "text", (s) => s.cashRegister.name],
        ["Abrió", "text", (s) => userName.get(s.userId) ?? null],
        ["Fondo inicial", "money", (s) => Number(s.initialFund)],
        ["Esperado", "money", (s) => Number(s.expectedCash)],
        ["Contado", "money", (s) => num(s.declaredCash)],
        ["Diferencia", "money", (s) => num(s.difference)],
        ["Tarjetas sistema", "money", (s) => num(s.cardExpected)],
        ["Tarjetas máquina", "money", (s) => num(s.cardDeclared)],
        ["Diferencia tarjetas", "money", (s) => num(s.cardDifference)],
        ["Nota", "text", (s) => s.closingNotes ?? null],
      ]),
      sheet("Fiado", entries, [
        ["Fecha", "datetime", (e) => at(e.createdAt)],
        ["Local", "text", (e) => branchName.get(e.branchId) ?? null],
        ["Cliente", "text", (e) => customerById.get(e.customerId)?.name ?? null],
        ["RUT", "text", (e) => customerById.get(e.customerId)?.rut ?? null],
        ["Movimiento", "text", (e) => ENTRY[e.type] ?? e.type],
        ["Monto", "money", (e) => Number(e.amount)],
        ["Deuda después", "money", (e) => Number(e.balanceAfter)],
        ["Nota", "text", (e) => e.notes ?? null],
      ]),
      sheet("Mermas", losses, [
        ["Fecha", "datetime", (l) => at(l.createdAt)],
        ["Local", "text", (l) => branchName.get(l.branchId) ?? null],
        ["SKU", "text", (l) => variantById.get(l.variantId)?.sku ?? null],
        ["Producto", "text", (l) => { const v = variantById.get(l.variantId); return v ? label(v) : l.variantId; }],
        ["Motivo", "text", (l) => REASON_LABEL[l.reason]],
        ["Cantidad", "number", (l) => Number(l.quantity)],
        ["Costo neto unitario", "money", (l) => num(l.unitCost)],
        ["Valor a costo", "money", (l) => (l.unitCost == null ? null : Math.round(Number(l.quantity) * Number(l.unitCost)))],
        ["Nota", "text", (l) => l.notes ?? null],
        ["Registró", "text", (l) => userName.get(l.createdBy) ?? null],
        ["Origen", "text", (l) => (l.lotId ? "Vencimientos" : "Mermas")],
        ["Estado", "text", (l) => (l.voidedAt ? "Anulada" : "Vigente")],
      ]),
      sheet("Devoluciones a proveedor", returnLines, [
        ["Fecha", "datetime", (l) => at(l.supplierReturn.createdAt)],
        ["Local", "text", (l) => branchName.get(l.supplierReturn.branchId) ?? null],
        ["N°", "number", (l) => l.supplierReturn.number],
        ["Proveedor", "text", (l) => l.supplierReturn.supplier.name],
        ["Factura", "text", (l) => l.supplierReturn.purchaseInvoice?.invoiceNumber ?? null],
        ["Nota de crédito", "text", (l) => l.supplierReturn.creditNoteNumber ?? null],
        ["Motivo", "text", (l) => RETURN_REASON_LABEL[l.supplierReturn.reason]],
        ["SKU", "text", (l) => variantById.get(l.variantId)?.sku ?? null],
        ["Producto", "text", (l) => { const v = variantById.get(l.variantId); return v ? label(v) : l.variantId; }],
        ["Cantidad", "number", (l) => Number(l.quantity)],
        ["Costo neto unitario", "money", (l) => Number(l.unitCost)],
        ["Subtotal neto", "money", (l) => Number(l.subtotal)],
        ["Estado", "text", (l) => (l.supplierReturn.voidedAt ? "Anulada" : "Vigente")],
      ]),
      sheet("Personal", employees, [
        ["Local", "text", (e) => branchName.get(e.branchId) ?? null],
        ["Nombre", "text", (e) => e.name],
        ["RUT", "text", (e) => e.rut],
        ["Cargo", "text", (e) => e.position],
        ["Ingreso", "date", (e) => day(e.hireDate)],
        ["Sueldo base", "money", (e) => num(e.baseSalary)],
        ["Colación y movilización", "money", (e) => num(e.allowances)],
        ["Horas semanales", "number", (e) => e.weeklyHours],
        ["Estado", "text", (e) => (e.isActive ? "Activo" : "Inactivo")],
      ]),
      sheet("Asistencia", absences, [
        ["Local", "text", (a) => branchName.get(a.employee.branchId) ?? null],
        ["Empleado", "text", (a) => a.employee.name],
        ["RUT", "text", (a) => a.employee.rut],
        ["Tipo", "text", (a) => ABSENCE_LABEL[a.type]],
        ["Desde", "date", (a) => day(a.startDate)],
        ["Hasta", "date", (a) => day(a.endDate)],
        ["Días", "number", (a) => Number(a.days)],
        ["Minutos de atraso", "number", (a) => a.minutes || null],
        ["Respaldo", "text", (a) => a.document ?? null],
        ["Motivo", "text", (a) => a.note ?? null],
        ["Anotó", "text", (a) => userName.get(a.createdBy) ?? null],
      ]),
      sheet("Anticipos y bonos", advances, [
        ["Fecha", "date", (a) => day(a.paidAt)],
        ["Local", "text", (a) => branchName.get(a.employee.branchId) ?? null],
        ["Empleado", "text", (a) => a.employee.name],
        ["RUT", "text", (a) => a.employee.rut],
        ["Tipo", "text", (a) => (a.type === "BONUS" ? "Bono" : "Anticipo")],
        ["Medio", "text", (a) => (a.method === "CASH" ? "Caja" : a.method === "TRANSFER" ? "Transferencia" : "Otro")],
        ["Monto", "money", (a) => Number(a.amount)],
        ["Motivo", "text", (a) => a.reason],
        ["Registró", "text", (a) => (a.createdBy ? userName.get(a.createdBy) ?? null : null)],
        ["Estado", "text", (a) => (a.voidedAt ? "Anulado" : "Vigente")],
      ]),
    ];

    await AuditService.log(this.prisma, {
      userId: actorId, action: "EXPORT_BACKUP", entityType: "Backup", entityId: `${from}_${to}`,
      afterData: { from, to, branchIds, rows: Object.fromEntries(sheets.map((s) => [s.name, s.rows.length])) },
    });
    return {
      company: company?.name ?? "", from, to, generatedAt: new Date().toISOString(),
      branches: branchIds.map((id) => branchName.get(id) ?? id), sheets,
    };
  }
}
