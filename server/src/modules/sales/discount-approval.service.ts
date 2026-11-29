import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { AuditService } from "../reports/audit.service.js";
import { DUMMY_HASH } from "../auth/auth.routes.js";

/** Minutos que dura una autorización sin usarse. */
export const APPROVAL_TTL_MINUTES = 15;

export class ApprovalDeniedError extends Error {
  readonly statusCode = 403;
  constructor() {
    super("Contraseña incorrecta, o esa persona no puede autorizar descuentos en este local");
  }
}

export type DiscountApprovalInput = { branchId: string; approverId: string; password: string; maxExcess: number; reason: string };

/**
 * Un cajero que quiere descontar más que su tope le pide a un encargado o admin del local
 * que escriba su contraseña en la misma caja. No se abre sesión del encargado: solo queda
 * una autorización de un uso, a nombre del cajero, que `createSale` reclama al vender.
 */
export class DiscountApprovalService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Encargados y admins activos con acceso al local (para elegir quién autoriza). */
  async listApprovers(branchId: string) {
    const users = await this.prisma.user.findMany({
      where: { isActive: true, role: { in: ["ADMIN", "MANAGER"] }, branches: { some: { branchId } } },
      select: { id: true, name: true, role: true },
      orderBy: [{ role: "desc" }, { name: "asc" }],
    });
    return users;
  }

  async approve(input: DiscountApprovalInput, cashierId: string) {
    const approver = await this.prisma.user.findUnique({
      where: { id: input.approverId },
      include: { branches: { include: { branch: { select: { isActive: true } } } } },
    });
    // Siempre se compara contra un hash (uno ficticio si no existe) para que la respuesta
    // tarde lo mismo y no delate qué ids existen.
    const valid = await bcrypt.compare(input.password, approver?.passwordHash ?? DUMMY_HASH);
    const allowed = approver && approver.isActive && approver.id !== cashierId && (approver.role === "ADMIN" || approver.role === "MANAGER")
      && approver.branches.some(b => b.branchId === input.branchId && b.branch.isActive);
    if (!valid || !allowed) throw new ApprovalDeniedError();

    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.discountApproval.create({
        data: {
          branchId: input.branchId, cashierId, approverId: approver.id, maxExcess: input.maxExcess, reason: input.reason,
          expiresAt: new Date(Date.now() + APPROVAL_TTL_MINUTES * 60_000),
        },
      });
      // Quien autoriza es el responsable: el registro queda a su nombre.
      await AuditService.log(tx, { userId: approver.id, action: "APPROVE_DISCOUNT", entityType: "DiscountApproval", entityId: approval.id,
        afterData: { branchId: input.branchId, cashierId, maxExcess: input.maxExcess, reason: input.reason } });
      return {
        id: approval.id, approverId: approver.id, approverName: approver.name,
        maxExcess: Number(approval.maxExcess), expiresAt: approval.expiresAt.toISOString(),
      };
    });
  }
}
