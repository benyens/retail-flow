import type { Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay } from "../reports/report.service.js";
import { branchPriceListId } from "../catalog/price-list.js";

export class QuoteNotFoundError extends Error {
  readonly statusCode = 404;
  constructor() { super("La cotización no existe"); }
}
export class QuoteConflictError extends Error {
  readonly statusCode = 409;
}

export type QuoteListStatus = "open" | "expired" | "sold" | "cancelled" | "all";
export type QuoteInput = {
  branchId: string;
  customerId?: string | null;
  customerName?: string;
  customerContact?: string;
  validUntil: string;
  notes?: string;
  lines: { variantId: string; quantity: number; discountAmount: number }[];
};
type Actor = { id: string; role: string };

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const label = (v: { name: string; product: { name: string } }) => (v.name && v.name !== "Única" ? `${v.product.name} · ${v.name}` : v.product.name);
const todayUtc = () => new Date(`${chileDay(new Date())}T00:00:00Z`);

const listInclude = {
  customer: { select: { name: true, rut: true } },
  branch: { select: { name: true } },
  _count: { select: { lines: true } },
} satisfies Prisma.QuoteInclude;
type QuoteRow = Prisma.QuoteGetPayload<{ include: typeof listInclude }>;

/**
 * Cotizaciones. El servidor calcula los precios igual que `createSale` (lista del local y
 * mayorista por grupo) y solo acepta del cliente cantidades y descuentos; el cajero tiene el
 * mismo tope de descuento que en la caja. Al venderla en el POS queda SOLD (`createSale`).
 */
export class QuoteService {
  constructor(private readonly prisma: PrismaClient) {}

  private toListDTO(q: QuoteRow, names: Map<string, string>, today: Date) {
    return {
      id: q.id, number: q.number, branchId: q.branchId, branchName: q.branch.name,
      customerId: q.customerId ?? undefined, customerName: q.customer?.name ?? q.customerName ?? "", customerRut: q.customer?.rut,
      customerContact: q.customerContact ?? undefined, validUntil: ymd(q.validUntil), status: q.status,
      expired: q.status === "OPEN" && q.validUntil < today, total: Number(q.total), discountTotal: Number(q.discountTotal),
      linesCount: q._count.lines, notes: q.notes ?? undefined, createdAt: q.createdAt.toISOString(),
      createdByName: names.get(q.createdBy) ?? "", salesDocumentId: q.salesDocumentId ?? undefined, soldAt: q.soldAt?.toISOString(),
    };
  }

  private async userNames(ids: string[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  async list(branchIds: string[], status: QuoteListStatus, search?: string) {
    const today = todayUtc();
    const where: Prisma.QuoteWhereInput = { branchId: { in: branchIds } };
    if (status === "open") Object.assign(where, { status: "OPEN", validUntil: { gte: today } });
    else if (status === "expired") Object.assign(where, { status: "OPEN", validUntil: { lt: today } });
    else if (status === "sold") where.status = "SOLD";
    else if (status === "cancelled") where.status = "CANCELLED";
    const q = search?.trim();
    if (q) {
      where.OR = [
        ...(/^\d{1,9}$/.test(q) ? [{ number: Number(q) }] : []),
        { customerName: { contains: q, mode: "insensitive" } },
        { customer: { name: { contains: q, mode: "insensitive" } } },
        { customer: { rut: { contains: q } } },
      ];
    }
    const rows = await this.prisma.quote.findMany({ where, include: listInclude, orderBy: { createdAt: "desc" }, take: 300 });
    const names = await this.userNames(rows.map((r) => r.createdBy));
    return rows.map((r) => this.toListDTO(r, names, today));
  }

  async get(id: string) {
    const q = await this.prisma.quote.findUnique({
      where: { id },
      include: {
        ...listInclude,
        branch: { select: { name: true, address: true } },
        customer: { select: { name: true, rut: true, email: true, phone: true } },
        lines: { orderBy: { position: "asc" }, include: { variant: { select: { sku: true, barcode: true, variantGroupId: true, isActive: true } } } },
      },
    });
    if (!q) throw new QuoteNotFoundError();
    const [names, company, listId] = await Promise.all([
      this.userNames([q.createdBy]),
      this.prisma.company.findFirst({ orderBy: { id: "asc" }, select: { name: true, rut: true, address: true } }),
      branchPriceListId(this.prisma, q.branchId),
    ]);
    const variantIds = q.lines.map((l) => l.variantId);
    const [prices, stocks] = await Promise.all([
      this.prisma.salesVariantPrice.findMany({ where: { priceListId: listId, variantId: { in: variantIds } }, select: { variantId: true, price: true } }),
      this.prisma.stock.findMany({ where: { branchId: q.branchId, variantId: { in: variantIds } }, select: { variantId: true, quantity: true } }),
    ]);
    const priceOf = new Map(prices.map((p) => [p.variantId, Number(p.price)]));
    const stockOf = new Map(stocks.map((s) => [s.variantId, Number(s.quantity)]));
    return {
      ...this.toListDTO(q, names, todayUtc()),
      customerEmail: q.customer?.email ?? undefined, customerPhone: q.customer?.phone ?? undefined,
      branchAddress: q.branch.address,
      company: company ? { name: company.name, rut: company.rut, address: company.address } : undefined,
      lines: q.lines.map((l) => ({
        id: l.id, variantId: l.variantId, variantGroupId: l.variant.variantGroupId, description: l.description, sku: l.variant.sku, barcode: l.variant.barcode ?? undefined,
        quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), priceSource: l.priceSource as "NORMAL" | "WHOLESALE",
        discountAmount: Number(l.discountAmount), subtotal: Number(l.subtotal),
        currentPrice: priceOf.get(l.variantId), stock: stockOf.get(l.variantId) ?? 0, available: l.variant.isActive && priceOf.has(l.variantId),
      })),
    };
  }

  /** Precios del servidor por línea (lista del local; mayorista si el grupo llega al tramo) y tope del cajero. */
  private async priceLines(tx: Prisma.TransactionClient, branchId: string, lines: QuoteInput["lines"], actor: Actor) {
    if (new Set(lines.map((l) => l.variantId)).size !== lines.length) throw new QuoteConflictError("Hay productos repetidos: junta las cantidades en una sola línea");
    const variants = await tx.variant.findMany({
      where: { id: { in: lines.map((l) => l.variantId) } },
      include: { product: { include: { allowedBranches: true } }, prices: true, variantGroup: { include: { wholesaleTiers: true } } },
    });
    const listId = await branchPriceListId(tx, branchId);
    const company = await tx.company.findFirstOrThrow({ orderBy: { id: "asc" } });
    const cap = Number(company.maxCashierDiscountPct);
    const groupOf = new Map(variants.map((v) => [v.id, v.variantGroupId]));
    return lines.map((line, position) => {
      const v = variants.find((x) => x.id === line.variantId);
      if (!v || !v.isActive || !v.product.isActive || (v.product.allowedBranches.length && !v.product.allowedBranches.some((b) => b.branchId === branchId))) {
        throw new QuoteConflictError(`${v ? label(v) : "Un producto"} no se vende en este local`);
      }
      const listPrice = v.prices.find((p) => p.priceListId === listId)?.price;
      if (listPrice == null) throw new QuoteConflictError(`${label(v)} no tiene precio en la lista de este local`);
      const groupQty = lines.filter((l) => groupOf.get(l.variantId) === v.variantGroupId).reduce((s, l) => s + l.quantity, 0);
      const tier = v.variantGroup.wholesaleTiers.filter((t) => t.minQty <= groupQty).sort((a, b) => b.minQty - a.minQty)[0];
      const unitPrice = Number(tier?.unitPrice ?? listPrice);
      const gross = Math.round(unitPrice * line.quantity);
      const discount = line.discountAmount;
      if (discount > gross) throw new QuoteConflictError(`El descuento de ${label(v)} es mayor que su precio`);
      if (actor.role === "CASHIER" && discount > Math.ceil((gross * cap) / 100)) {
        throw new QuoteConflictError(`El descuento de ${label(v)} supera tu tope de ${cap}% por producto. Pide a un encargado que haga esta cotización.`);
      }
      return {
        variantId: v.id, description: label(v), quantity: line.quantity, unitPrice, priceSource: tier ? "WHOLESALE" : "NORMAL",
        discountAmount: discount, subtotal: gross - discount, position,
      };
    });
  }

  private async checkHeader(tx: Prisma.TransactionClient, input: QuoteInput) {
    if (input.validUntil < chileDay(new Date())) throw new QuoteConflictError("La fecha de validez ya pasó");
    if (input.customerId && !(await tx.customer.findUnique({ where: { id: input.customerId }, select: { id: true } }))) {
      throw new QuoteConflictError("El cliente no existe");
    }
  }

  private header(input: QuoteInput, priced: { subtotal: number; discountAmount: number }[]) {
    return {
      customerId: input.customerId || null,
      customerName: input.customerName?.trim() || null,
      customerContact: input.customerContact?.trim() || null,
      validUntil: new Date(`${input.validUntil}T00:00:00Z`),
      notes: input.notes?.trim() || null,
      total: priced.reduce((s, l) => s + l.subtotal, 0),
      discountTotal: priced.reduce((s, l) => s + l.discountAmount, 0),
    };
  }

  async create(input: QuoteInput, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      await this.checkHeader(tx, input);
      const priced = await this.priceLines(tx, input.branchId, input.lines, actor);
      const quote = await tx.quote.create({
        data: { branchId: input.branchId, createdBy: actor.id, ...this.header(input, priced), lines: { create: priced } },
      });
      await AuditService.log(tx, {
        userId: actor.id, action: "CREATE_QUOTE", entityType: "Quote", entityId: quote.id,
        afterData: { number: quote.number, branchId: input.branchId, total: Number(quote.total), discountTotal: Number(quote.discountTotal), lines: priced.length },
      });
      return { id: quote.id, number: quote.number, total: Number(quote.total) };
    });
  }

  async update(id: string, input: QuoteInput, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${id} FOR UPDATE`;
      const current = await tx.quote.findUnique({ where: { id } });
      if (!current) throw new QuoteNotFoundError();
      if (current.status !== "OPEN") throw new QuoteConflictError(current.status === "SOLD" ? "La cotización ya se vendió" : "La cotización está anulada");
      await this.checkHeader(tx, input);
      const priced = await this.priceLines(tx, current.branchId, input.lines, actor);
      await tx.quoteLine.deleteMany({ where: { quoteId: id } });
      const quote = await tx.quote.update({ where: { id }, data: { ...this.header(input, priced), lines: { create: priced } } });
      await AuditService.log(tx, {
        userId: actor.id, action: "UPDATE_QUOTE", entityType: "Quote", entityId: id,
        beforeData: { total: Number(current.total), validUntil: ymd(current.validUntil) },
        afterData: { total: Number(quote.total), validUntil: ymd(quote.validUntil), lines: priced.length },
      });
      return { id, number: quote.number, total: Number(quote.total) };
    });
  }

  async cancel(id: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.quote.updateMany({ where: { id, status: "OPEN" }, data: { status: "CANCELLED", cancelledAt: new Date() } });
      if (result.count === 0) {
        const q = await tx.quote.findUnique({ where: { id }, select: { status: true } });
        if (!q) throw new QuoteNotFoundError();
        throw new QuoteConflictError(q.status === "SOLD" ? "La cotización ya se vendió" : "La cotización ya está anulada");
      }
      await AuditService.log(tx, { userId: actor.id, action: "CANCEL_QUOTE", entityType: "Quote", entityId: id });
      return { id };
    });
  }

  /** Branch de una cotización (para la regla de acceso). */
  async branchOf(id: string) {
    return (await this.prisma.quote.findUnique({ where: { id }, select: { branchId: true } }))?.branchId ?? null;
  }
}
