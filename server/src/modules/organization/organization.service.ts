import type { PrismaClient } from "@prisma/client";

function toCompanyDTO(c: {
  id: string; name: string; rut: string; address: string; maxCashierDiscountPct: unknown;
  giro: string | null; acteco: string | null; comuna: string | null; city: string | null;
}) {
  return {
    id: c.id, name: c.name, rut: c.rut, address: c.address, maxCashierDiscountPct: Number(c.maxCashierDiscountPct),
    giro: c.giro ?? undefined, acteco: c.acteco ?? undefined, comuna: c.comuna ?? undefined, city: c.city ?? undefined,
  };
}

type TaxFields = { giro: string | null; acteco: string | null; comuna: string | null; city: string | null };
type BranchFields = { comuna?: string | null; city?: string | null; siiCode?: string | null };

export class OrganizationConflictError extends Error {
  readonly statusCode = 409;
}

/** Empresa, sucursales y cajas. Solo ADMIN (ver organization.routes.ts). */
export class OrganizationService {
  constructor(private readonly prisma: PrismaClient) {}

  /** La app maneja una sola empresa (la del seed). */
  async getCompany() {
    return toCompanyDTO(await this.prisma.company.findFirstOrThrow({ orderBy: { id: "asc" } }));
  }

  async updateCompany(patch: Partial<{ name: string; rut: string; address: string; maxCashierDiscountPct: number } & TaxFields>) {
    const company = await this.getCompany();
    return toCompanyDTO(await this.prisma.company.update({ where: { id: company.id }, data: patch }));
  }

  /** Lo que el POS necesita saber de la empresa (cualquier usuario autenticado). */
  async posSettings() {
    const company = await this.getCompany();
    // Los datos del comprobante van también aquí: la caja los guarda para imprimir ventas sin conexión.
    return { maxCashierDiscountPct: company.maxCashierDiscountPct, company: { name: company.name, rut: company.rut, address: company.address, giro: company.giro } };
  }

  /** Todas las sucursales (también inactivas) con sus cajas, para administrarlas. */
  async listBranches() {
    return this.prisma.branch.findMany({
      orderBy: { name: "asc" },
      include: { cashRegisters: { orderBy: { name: "asc" } } },
    });
  }

  /**
   * Crea la sucursal con una "Caja 1" y la asigna a todos los ADMIN activos, para que
   * aparezca de inmediato en sus selectores. Encargados y cajeros se asignan en Usuarios.
   */
  async createBranch(input: { name: string; address: string } & BranchFields) {
    const company = await this.getCompany();
    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.create({ data: { companyId: company.id, ...input } });
      await tx.cashRegister.create({ data: { branchId: branch.id, name: "Caja 1", code: "C1" } });
      const admins = await tx.user.findMany({ where: { role: "ADMIN", isActive: true }, select: { id: true } });
      await tx.userBranch.createMany({ data: admins.map((a) => ({ userId: a.id, branchId: branch.id })), skipDuplicates: true });
      return tx.branch.findUniqueOrThrow({ where: { id: branch.id }, include: { cashRegisters: true } });
    });
  }

  /**
   * Nueva lista de venta (p. ej. "Minimarket"). `copyFromId` copia todos los precios
   * de otra lista como punto de partida; sin él parte vacía y no muestra productos.
   */
  async createPriceList(input: { name: string; copyFromId?: string }) {
    return this.prisma.$transaction(async (tx) => {
      const list = await tx.priceList.create({ data: { name: input.name, type: "NORMAL" } });
      if (input.copyFromId) {
        const prices = await tx.salesVariantPrice.findMany({ where: { priceListId: input.copyFromId } });
        await tx.salesVariantPrice.createMany({ data: prices.map((p) => ({ variantId: p.variantId, priceListId: list.id, price: p.price })) });
      }
      return list;
    });
  }

  async renamePriceList(id: string, name: string) {
    return this.prisma.priceList.update({ where: { id }, data: { name } });
  }

  async updateBranch(id: string, patch: Partial<{ name: string; address: string; isActive: boolean; priceListId: string | null }> & BranchFields) {
    if (patch.priceListId) {
      const list = await this.prisma.priceList.findUnique({ where: { id: patch.priceListId } });
      if (list?.type !== "NORMAL") throw new OrganizationConflictError("La sucursal debe usar una lista de precios de venta (no mayorista).");
    }
    if (patch.isActive === false) {
      const open = await this.prisma.cashSession.count({ where: { status: "OPEN", cashRegister: { branchId: id } } });
      if (open) throw new OrganizationConflictError("La sucursal tiene cajas abiertas. Ciérralas antes de desactivarla.");
      const remaining = await this.prisma.branch.count({ where: { isActive: true, id: { not: id } } });
      if (!remaining) throw new OrganizationConflictError("Debe quedar al menos una sucursal activa.");
    }
    return this.prisma.branch.update({ where: { id }, data: patch, include: { cashRegisters: true } });
  }

  async createRegister(branchId: string, input: { name: string; code: string }) {
    await this.prisma.branch.findUniqueOrThrow({ where: { id: branchId } });
    return this.prisma.cashRegister.create({ data: { branchId, name: input.name, code: input.code } });
  }

  async updateRegister(id: string, patch: Partial<{ name: string; code: string; isActive: boolean }>) {
    if (patch.isActive === false) {
      const open = await this.prisma.cashSession.count({ where: { status: "OPEN", cashRegisterId: id } });
      if (open) throw new OrganizationConflictError("La caja está abierta. Ciérrala antes de desactivarla.");
    }
    return this.prisma.cashRegister.update({ where: { id }, data: patch });
  }
}
