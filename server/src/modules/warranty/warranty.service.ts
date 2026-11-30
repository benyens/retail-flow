import type { Prisma, PrismaClient, WarrantyClaimStatus, WarrantyResolution } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay } from "../reports/report.service.js";
import { addMonthsToDay, normalizeSerial, warrantyUntilFor } from "./serials.js";

export class WarrantyNotFoundError extends Error {
  readonly statusCode = 404;
}
export class WarrantyConflictError extends Error {
  readonly statusCode = 409;
}

/** A qué estados puede pasar un reclamo desde cada uno. */
export const NEXT_STATUS: Record<WarrantyClaimStatus, WarrantyClaimStatus[]> = {
  RECEIVED: ["IN_REPAIR", "READY", "CANCELLED"],
  IN_REPAIR: ["READY"],
  READY: ["DELIVERED", "IN_REPAIR"],
  DELIVERED: [],
  CANCELLED: [],
};
const OPEN: WarrantyClaimStatus[] = ["RECEIVED", "IN_REPAIR", "READY"];

const label = (product: string, variant: string) => (variant && variant !== "Única" && variant !== product ? `${product} · ${variant}` : product);
/** Fechas de solo día guardadas a medianoche UTC. */
const dayOf = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const dayDate = (day: string) => new Date(`${day}T00:00:00Z`);
const DAY = 86_400_000;
/** RUT como se guarda: sin puntos ni espacios, con guion y K mayúscula. */
export function normalizeRut(value: string): string | null {
  const clean = value.replace(/[.\s]/g, "").toUpperCase();
  const m = /^(\d{7,8})-?([\dK])$/.exec(clean);
  return m ? `${m[1]}-${m[2]}` : null;
}

type ClaimRow = Prisma.WarrantyClaimGetPayload<{
  include: {
    branch: { select: { name: true; address: true; company: { select: { name: true; rut: true } } } };
    salesLine: { include: { salesDocument: { select: { id: true; folio: true; docType: true; createdAt: true } } } };
  };
}>;

export interface ClaimInput {
  branchId: string;
  salesLineId?: string | null;
  variantId?: string | null;
  productName?: string;
  serialNumber?: string;
  customerName?: string;
  customerPhone?: string;
  customerRut?: string;
  purchaseDate?: string;
  problem: string;
  accessories?: string;
}

export class WarrantyService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Busca lo vendido por número de serie, folio de la boleta/factura o RUT del cliente, en los
   * locales del usuario. Por RUT solo trae productos con garantía o serie; por serie y folio, todo.
   */
  async search(q: string, branchIds: string[]) {
    const text = q.trim();
    const inBranches = { branchId: { in: branchIds }, docType: { not: "CREDIT_NOTE" as const } };
    const include = {
      salesDocument: { include: { customer: true, branch: { select: { name: true } } } },
      warrantyClaims: { select: { id: true, number: true, status: true }, orderBy: { number: "desc" as const } },
    };
    const found = new Map<string, Prisma.SalesLineGetPayload<{ include: typeof include }>>();
    const add = (rows: Prisma.SalesLineGetPayload<{ include: typeof include }>[]) => rows.forEach((r) => found.set(r.id, r));

    const serial = normalizeSerial(text);
    add(await this.prisma.salesLine.findMany({ where: { serialNumbers: { has: serial }, salesDocument: inBranches }, include, take: 50 }));
    const folio = text.replace(/^(n[°º.]?\s*|#)/i, "");
    if (/^\d{1,12}$/.test(folio)) {
      add(await this.prisma.salesLine.findMany({ where: { salesDocument: { ...inBranches, folio } }, include, take: 50 }));
    }
    const rut = normalizeRut(text);
    if (rut) {
      add(await this.prisma.salesLine.findMany({
        where: {
          salesDocument: { ...inBranches, customer: { rut } },
          OR: [{ warrantyMonths: { not: null } }, { serialNumbers: { isEmpty: false } }],
        },
        include, take: 50, orderBy: { salesDocument: { createdAt: "desc" } },
      }));
    }
    const lines = [...found.values()].sort((a, b) => b.salesDocument.createdAt.getTime() - a.salesDocument.createdAt.getTime()).slice(0, 50);
    if (!lines.length) return [];

    const [variants, returns] = await Promise.all([
      this.prisma.variant.findMany({ where: { id: { in: lines.map((l) => l.variantId) } }, select: { id: true, name: true, sku: true, product: { select: { name: true } } } }),
      this.prisma.$queryRaw<{ originalDocumentId: string; variantId: string; qty: Prisma.Decimal }[]>`
        SELECT r."originalDocumentId", l."variantId", SUM(l.quantity) AS qty
        FROM sales_document_references r
        JOIN sales_documents cn ON cn.id = r."creditNoteId"
        JOIN sales_lines l ON l."salesDocumentId" = cn.id
        WHERE r."originalDocumentId" = ANY(${[...new Set(lines.map((l) => l.salesDocumentId))]}::text[])
          AND cn.status IN ('ISSUED', 'PENDING_ISSUE')
        GROUP BY r."originalDocumentId", l."variantId"`,
    ]);
    const variantBy = new Map(variants.map((v) => [v.id, v]));
    const returnedBy = new Map(returns.map((r) => [`${r.originalDocumentId}|${r.variantId}`, Number(r.qty)]));
    const today = chileDay(new Date());
    return lines.map((l) => {
      const d = l.salesDocument;
      const v = variantBy.get(l.variantId);
      const until = warrantyUntilFor(d.createdAt, l.warrantyMonths);
      return {
        salesLineId: l.id, salesDocumentId: d.id, folio: d.folio ?? undefined, docType: d.docType, documentStatus: d.status,
        branchId: d.branchId, branchName: d.branch.name, soldAt: d.createdAt.toISOString(),
        customerName: d.customer?.name, customerRut: d.customer?.rut, customerPhone: d.customer?.phone ?? undefined,
        variantId: l.variantId, productName: v ? label(v.product.name, v.name) : l.variantId, sku: v?.sku ?? "",
        quantity: Number(l.quantity), serialNumbers: l.serialNumbers,
        warrantyMonths: l.warrantyMonths ?? undefined, warrantyUntil: until ?? undefined,
        inWarranty: until != null && today <= until,
        daysLeft: until != null ? Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY) : undefined,
        returnedQuantity: returnedBy.get(`${d.id}|${l.variantId}`) ?? 0,
        claims: l.warrantyClaims,
      };
    });
  }

  async list(branchIds: string[], filters: { branchId?: string; status: "open" | "closed" | "all"; search?: string }) {
    const where: Prisma.WarrantyClaimWhereInput = { branchId: filters.branchId ? filters.branchId : { in: branchIds } };
    if (filters.status === "open") where.status = { in: OPEN };
    if (filters.status === "closed") where.status = { in: ["DELIVERED", "CANCELLED"] };
    const q = filters.search?.trim();
    if (q) {
      const number = /^\d{1,9}$/.test(q.replace(/^(n[°º.]?\s*|#)/i, "")) ? Number(q.replace(/^(n[°º.]?\s*|#)/i, "")) : null;
      where.OR = [
        ...(number != null ? [{ number }] : []),
        { productName: { contains: q, mode: "insensitive" } },
        { customerName: { contains: q, mode: "insensitive" } },
        { serialNumber: { contains: normalizeSerial(q) } },
        { customerPhone: { contains: q } },
      ];
    }
    const rows = await this.prisma.warrantyClaim.findMany({ where, include: this.include, orderBy: { createdAt: "desc" }, take: 200 });
    const names = await this.userNames(rows.map((r) => r.createdBy));
    return rows.map((r) => this.toDTO(r, names));
  }

  async get(id: string) {
    const row = await this.prisma.warrantyClaim.findUnique({ where: { id }, include: { ...this.include, events: { orderBy: { createdAt: "asc" } } } });
    if (!row) throw new WarrantyNotFoundError("Reclamo no encontrado");
    const names = await this.userNames([row.createdBy, ...row.events.map((e) => e.createdBy)]);
    return {
      ...this.toDTO(row, names),
      events: row.events.map((e) => ({ id: e.id, status: e.status, note: e.note ?? undefined, createdAt: e.createdAt.toISOString(), createdByName: names.get(e.createdBy) ?? "" })),
    };
  }

  async create(input: ClaimInput, actorId: string) {
    let productName = input.productName?.trim() ?? "";
    let variantId = input.variantId ?? null;
    let serial = input.serialNumber ? normalizeSerial(input.serialNumber) : "";
    let customerName = input.customerName?.trim() ?? "";
    let customerPhone = input.customerPhone?.trim() ?? "";
    let customerRut = input.customerRut ? normalizeRut(input.customerRut) ?? input.customerRut.trim() : "";
    let purchaseDate: string | null = input.purchaseDate ?? null;
    let warrantyUntil: string | null = null;

    if (input.salesLineId) {
      const line = await this.prisma.salesLine.findUnique({
        where: { id: input.salesLineId },
        include: { salesDocument: { include: { customer: true } } },
      });
      if (!line || line.salesDocument.docType === "CREDIT_NOTE") throw new WarrantyNotFoundError("No se encontró esa venta");
      const v = await this.prisma.variant.findUnique({ where: { id: line.variantId }, select: { name: true, product: { select: { name: true } } } });
      productName = v ? label(v.product.name, v.name) : productName;
      variantId = line.variantId;
      if (serial && line.serialNumbers.length && !line.serialNumbers.includes(serial)) {
        throw new WarrantyConflictError(`El número de serie ${serial} no es de esa venta (tiene ${line.serialNumbers.join(", ")})`);
      }
      if (!serial && line.serialNumbers.length === 1) serial = line.serialNumbers[0]!;
      const c = line.salesDocument.customer;
      customerName ||= c?.name ?? "";
      customerPhone ||= c?.phone ?? "";
      customerRut ||= c?.rut ?? "";
      purchaseDate = chileDay(line.salesDocument.createdAt);
      warrantyUntil = warrantyUntilFor(line.salesDocument.createdAt, line.warrantyMonths);
    } else {
      if (variantId) {
        const v = await this.prisma.variant.findUnique({ where: { id: variantId }, select: { name: true, product: { select: { name: true, warrantyMonths: true } } } });
        if (!v) throw new WarrantyNotFoundError("Producto no encontrado");
        productName ||= label(v.product.name, v.name);
        if (purchaseDate && v.product.warrantyMonths) warrantyUntil = addMonthsToDay(purchaseDate, v.product.warrantyMonths);
      }
      if (!productName) throw new WarrantyConflictError("Indica qué producto es");
      if (purchaseDate && purchaseDate > chileDay(new Date())) throw new WarrantyConflictError("La fecha de compra no puede ser futura");
    }
    if (!customerName) throw new WarrantyConflictError("Indica el nombre del cliente");
    const today = chileDay(new Date());
    const inWarranty = warrantyUntil != null && today <= warrantyUntil;

    const claim = await this.prisma.$transaction(async (tx) => {
      const created = await tx.warrantyClaim.create({
        data: {
          branchId: input.branchId, salesLineId: input.salesLineId ?? null, variantId, productName,
          serialNumber: serial || null, customerName, customerPhone: customerPhone || null, customerRut: customerRut || null,
          purchaseDate: purchaseDate ? dayDate(purchaseDate) : null, warrantyUntil: warrantyUntil ? dayDate(warrantyUntil) : null,
          inWarranty, problem: input.problem.trim(), accessories: input.accessories?.trim() || null, createdBy: actorId,
          events: { create: { status: "RECEIVED", note: "Recibido en el local", createdBy: actorId } },
        },
      });
      await AuditService.log(tx, {
        userId: actorId, action: "CREATE_WARRANTY_CLAIM", entityType: "WarrantyClaim", entityId: created.id,
        afterData: { number: created.number, productName, serialNumber: serial || null, inWarranty, salesLineId: input.salesLineId ?? null },
      });
      return created;
    });
    return this.get(claim.id);
  }

  async setStatus(id: string, input: { status: WarrantyClaimStatus; note?: string; resolution?: WarrantyResolution; resolutionNotes?: string }, actorId: string) {
    const claim = await this.prisma.warrantyClaim.findUnique({ where: { id } });
    if (!claim) throw new WarrantyNotFoundError("Reclamo no encontrado");
    if (!NEXT_STATUS[claim.status].includes(input.status)) {
      throw new WarrantyConflictError(`El reclamo N° ${claim.number} no puede pasar de ${claim.status} a ${input.status}`);
    }
    if (input.status === "READY" && !input.resolution) throw new WarrantyConflictError("Indica cómo se resolvió (reparado, cambiado, etc.)");
    await this.prisma.$transaction(async (tx) => {
      // Cambio condicionado al estado leído: dos personas no lo mueven a la vez.
      const updated = await tx.warrantyClaim.updateMany({
        where: { id, status: claim.status },
        data: {
          status: input.status,
          ...(input.status === "READY" ? { resolution: input.resolution, resolutionNotes: input.resolutionNotes?.trim() || null } : {}),
          ...(input.status === "IN_REPAIR" && claim.status === "READY" ? { resolution: null } : {}),
          closedAt: input.status === "DELIVERED" || input.status === "CANCELLED" ? new Date() : null,
        },
      });
      if (updated.count === 0) throw new WarrantyConflictError("Alguien más cambió este reclamo. Recarga y vuelve a intentar.");
      await tx.warrantyClaimEvent.create({ data: { claimId: id, status: input.status, note: input.note?.trim() || null, createdBy: actorId } });
      await AuditService.log(tx, {
        userId: actorId, action: "UPDATE_WARRANTY_CLAIM", entityType: "WarrantyClaim", entityId: id,
        beforeData: { status: claim.status }, afterData: { status: input.status, resolution: input.resolution ?? null, note: input.note ?? null },
      });
    });
    return this.get(id);
  }

  private readonly include = {
    branch: { select: { name: true, address: true, company: { select: { name: true, rut: true } } } },
    salesLine: { include: { salesDocument: { select: { id: true, folio: true, docType: true, createdAt: true } } } },
  } as const;

  private async userNames(ids: string[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private toDTO(r: ClaimRow, names: Map<string, string>) {
    const doc = r.salesLine?.salesDocument;
    return {
      id: r.id, number: r.number, branchId: r.branchId, branchName: r.branch.name, branchAddress: r.branch.address ?? undefined,
      companyName: r.branch.company.name, companyRut: r.branch.company.rut,
      salesLineId: r.salesLineId ?? undefined, salesDocumentId: doc?.id, folio: doc?.folio ?? undefined, docType: doc?.docType,
      variantId: r.variantId ?? undefined, productName: r.productName, serialNumber: r.serialNumber ?? undefined,
      customerName: r.customerName, customerPhone: r.customerPhone ?? undefined, customerRut: r.customerRut ?? undefined,
      purchaseDate: dayOf(r.purchaseDate) ?? undefined, warrantyUntil: dayOf(r.warrantyUntil) ?? undefined, inWarranty: r.inWarranty,
      problem: r.problem, accessories: r.accessories ?? undefined,
      status: r.status, resolution: r.resolution ?? undefined, resolutionNotes: r.resolutionNotes ?? undefined,
      createdAt: r.createdAt.toISOString(), createdByName: names.get(r.createdBy) ?? "",
      updatedAt: r.updatedAt.toISOString(), closedAt: r.closedAt?.toISOString(),
    };
  }
}
