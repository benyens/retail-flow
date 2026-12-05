import type { Prisma, PrismaClient, PromotionType } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay } from "../reports/report.service.js";
import { describePromotion, type PromoDef } from "../../shared/promotion-engine.js";

export class PromotionNotFoundError extends Error {
  readonly statusCode = 404;
  constructor() { super("La promoción no existe"); }
}
export class PromotionConflictError extends Error {
  readonly statusCode = 409;
}

type Db = PrismaClient | Prisma.TransactionClient;
export type PromotionInput = {
  name: string; type: PromotionType; buyQty?: number; payQty?: number; bundlePrice?: number; percent?: number;
  categoryId?: string | null; variantIds: string[]; branchIds: string[]; startsOn: string; endsOn: string; isActive: boolean;
};

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const todayUtc = () => new Date(`${chileDay(new Date())}T00:00:00Z`);
const label = (v: { name: string; product: { name: string } }) => (v.name && v.name !== "Única" ? `${v.product.name} · ${v.name}` : v.product.name);

const toDef = (p: { id: string; name: string; type: PromotionType; buyQty: number | null; payQty: number | null; bundlePrice: unknown; percent: unknown; categoryId: string | null; items: { variantId: string }[] }): PromoDef => ({
  id: p.id, name: p.name, type: p.type, buyQty: p.buyQty, payQty: p.payQty,
  bundlePrice: p.bundlePrice == null ? null : Number(p.bundlePrice), percent: p.percent == null ? null : Number(p.percent),
  categoryId: p.categoryId, variantIds: p.items.map((i) => i.variantId),
});

/** Promociones vigentes hoy (horario de Chile) en un local: activas, dentro de fechas y para ese local o todos. */
/** Promociones vigentes en el local el día (en Chile) de `at`; por defecto hoy. */
export async function loadActivePromotions(db: Db, branchId: string, at?: Date): Promise<PromoDef[]> {
  const today = at ? new Date(`${chileDay(at)}T00:00:00Z`) : todayUtc();
  const promos = await db.promotion.findMany({
    where: { isActive: true, startsOn: { lte: today }, endsOn: { gte: today }, OR: [{ branches: { none: {} } }, { branches: { some: { branchId } } }] },
    include: { items: { select: { variantId: true } } },
    orderBy: { id: "asc" },
  });
  return promos.map(toDef);
}

const include = {
  items: { include: { variant: { select: { name: true, sku: true, product: { select: { name: true } } } } } },
  branches: { include: { branch: { select: { name: true } } } },
  category: { select: { name: true } },
} satisfies Prisma.PromotionInclude;

export class PromotionService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Para la caja: lo vigente hoy en el local, con su descripción. */
  async active(branchId: string) {
    return (await loadActivePromotions(this.prisma, branchId)).map((p) => ({ ...p, description: describePromotion(p) }));
  }

  /** Todas (ADMIN) o las que tocan los locales del encargado (las de todos los locales también). */
  async list(branchIds: string[] | null) {
    const where: Prisma.PromotionWhereInput = branchIds ? { OR: [{ branches: { none: {} } }, { branches: { some: { branchId: { in: branchIds } } } }] } : {};
    const promos = await this.prisma.promotion.findMany({ where, include, orderBy: [{ isActive: "desc" }, { endsOn: "desc" }], take: 500 });
    const usage = promos.length ? await this.prisma.salesLine.groupBy({
      by: ["promotionId"],
      where: { promotionId: { in: promos.map((p) => p.id) }, salesDocument: { status: "ISSUED", docType: { not: "CREDIT_NOTE" } } },
      _sum: { quantity: true, promoDiscount: true }, _count: { _all: true },
    }) : [];
    const today = todayUtc();
    return promos.map((p) => {
      const u = usage.find((x) => x.promotionId === p.id);
      const status = !p.isActive ? "PAUSED" : p.endsOn < today ? "ENDED" : p.startsOn > today ? "SCHEDULED" : "ACTIVE";
      return {
        ...toDef(p), description: describePromotion(toDef(p)), categoryName: p.category?.name,
        startsOn: ymd(p.startsOn), endsOn: ymd(p.endsOn), isActive: p.isActive, status,
        branchIds: p.branches.map((b) => b.branchId), branchNames: p.branches.map((b) => b.branch.name),
        items: p.items.map((i) => ({ variantId: i.variantId, name: label(i.variant), sku: i.variant.sku })),
        usage: { lines: u?._count._all ?? 0, units: Number(u?._sum.quantity ?? 0), discount: Math.round(Number(u?._sum.promoDiscount ?? 0)) },
        createdAt: p.createdAt.toISOString(),
      };
    });
  }

  /** Locales de una promoción ([] = todos) o null si no existe. */
  async branchesOf(id: string) {
    const p = await this.prisma.promotion.findUnique({ where: { id }, select: { branches: { select: { branchId: true } } } });
    return p ? p.branches.map((b) => b.branchId) : null;
  }

  private data(input: PromotionInput) {
    const t = input.type;
    return {
      name: input.name.trim(), type: t,
      buyQty: t === "PERCENT_OFF" ? null : input.buyQty ?? null,
      payQty: t === "BUY_X_PAY_Y" ? input.payQty ?? null : null,
      bundlePrice: t === "X_FOR_PRICE" ? input.bundlePrice ?? null : null,
      percent: t === "PERCENT_OFF" ? input.percent ?? null : null,
      categoryId: input.categoryId || null,
      startsOn: new Date(`${input.startsOn}T00:00:00Z`), endsOn: new Date(`${input.endsOn}T00:00:00Z`), isActive: input.isActive,
    };
  }

  private async checkRefs(tx: Prisma.TransactionClient, input: PromotionInput) {
    const variantIds = [...new Set(input.variantIds)];
    if (input.categoryId && !(await tx.productCategory.findUnique({ where: { id: input.categoryId }, select: { id: true } }))) {
      throw new PromotionConflictError("La categoría no existe");
    }
    if (variantIds.length && (await tx.variant.count({ where: { id: { in: variantIds } } })) !== variantIds.length) {
      throw new PromotionConflictError("Algún producto de la promoción no existe");
    }
    return variantIds;
  }

  async create(input: PromotionInput, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const variantIds = await this.checkRefs(tx, input);
      const promo = await tx.promotion.create({
        data: {
          ...this.data(input), createdBy: actorId,
          items: { create: input.categoryId ? [] : variantIds.map((variantId) => ({ variantId })) },
          branches: { create: [...new Set(input.branchIds)].map((branchId) => ({ branchId })) },
        },
      });
      await AuditService.log(tx, { userId: actorId, action: "CREATE_PROMOTION", entityType: "Promotion", entityId: promo.id, afterData: { ...input } });
      return { id: promo.id };
    });
  }

  async update(id: string, input: PromotionInput, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.promotion.findUnique({ where: { id }, include: { items: true, branches: true } });
      if (!before) throw new PromotionNotFoundError();
      const variantIds = await this.checkRefs(tx, input);
      await tx.promotionItem.deleteMany({ where: { promotionId: id } });
      await tx.promotionBranch.deleteMany({ where: { promotionId: id } });
      await tx.promotion.update({
        where: { id },
        data: {
          ...this.data(input),
          items: { create: input.categoryId ? [] : variantIds.map((variantId) => ({ variantId })) },
          branches: { create: [...new Set(input.branchIds)].map((branchId) => ({ branchId })) },
        },
      });
      await AuditService.log(tx, {
        userId: actorId, action: "UPDATE_PROMOTION", entityType: "Promotion", entityId: id,
        beforeData: { ...toDef(before), startsOn: ymd(before.startsOn), endsOn: ymd(before.endsOn), isActive: before.isActive, branchIds: before.branches.map((b) => b.branchId) },
        afterData: { ...input },
      });
      return { id };
    });
  }

  async setActive(id: string, isActive: boolean, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.promotion.updateMany({ where: { id }, data: { isActive } });
      if (!result.count) throw new PromotionNotFoundError();
      await AuditService.log(tx, { userId: actorId, action: isActive ? "RESUME_PROMOTION" : "PAUSE_PROMOTION", entityType: "Promotion", entityId: id });
      return { id, isActive };
    });
  }

  /** Solo si nunca se usó en una venta (si no, se pausa). */
  async remove(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const promo = await tx.promotion.findUnique({ where: { id } });
      if (!promo) throw new PromotionNotFoundError();
      if (await tx.salesLine.count({ where: { promotionId: id } })) {
        throw new PromotionConflictError("Esta promoción ya se usó en ventas: páusala en vez de eliminarla");
      }
      await tx.promotion.delete({ where: { id } });
      await AuditService.log(tx, { userId: actorId, action: "DELETE_PROMOTION", entityType: "Promotion", entityId: id, beforeData: { name: promo.name } });
      return { id };
    });
  }
}
