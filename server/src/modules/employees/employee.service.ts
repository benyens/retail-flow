import type { AbsenceType, Prisma, PrismaClient } from "@prisma/client";
import { AuditService } from "../reports/audit.service.js";
import { chileDay } from "../reports/report.service.js";

export class EmployeeConflictError extends Error { readonly statusCode = 409; }
export class EmployeeNotFoundError extends Error { readonly statusCode = 404; }

type Db = PrismaClient | Prisma.TransactionClient;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
/** Días calendario entre dos fechas AAAA-MM-DD, ambos incluidos. */
export const spanDays = (from: string, to: string) => Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86_400_000) + 1;

export const ABSENCE_LABEL: Record<AbsenceType, string> = {
  UNJUSTIFIED: "Falta sin justificar", SICK_LEAVE: "Licencia médica", PAID_LEAVE: "Permiso con goce",
  UNPAID_LEAVE: "Permiso sin goce", VACATION: "Vacaciones", LATE: "Atraso",
};

type EmployeeRow = {
  id: string; branchId: string; name: string; rut: string; position: string; isActive: boolean;
  baseSalary: Prisma.Decimal | null; allowances: Prisma.Decimal | null; weeklyHours: number; hireDate: Date | null;
};
/** El sueldo y la colación solo viajan a un ADMIN (`showPay`). */
export function toEmployeeDTO(e: EmployeeRow, showPay: boolean) {
  return {
    id: e.id, branchId: e.branchId, name: e.name, rut: e.rut, position: e.position, isActive: e.isActive,
    weeklyHours: e.weeklyHours, hireDate: e.hireDate ? ymd(e.hireDate) : null,
    ...(showPay ? { baseSalary: e.baseSalary == null ? null : Number(e.baseSalary), allowances: e.allowances == null ? null : Number(e.allowances) } : {}),
  };
}

type AdvanceRow = {
  id: string; employeeId: string; cashSessionId: string | null; cashMovementId: string | null; type: string; method: string;
  amount: Prisma.Decimal; reason: string; paidAt: Date; createdAt: Date; createdBy: string | null; voidedAt: Date | null; voidedBy: string | null;
  employee?: { name: string };
};
export function toAdvanceDTO(a: AdvanceRow, names: Map<string, string> = new Map()) {
  return {
    id: a.id, employeeId: a.employeeId, employeeName: a.employee?.name, cashSessionId: a.cashSessionId, cashMovementId: a.cashMovementId,
    type: a.type as "ADVANCE" | "BONUS", method: a.method as "CASH" | "TRANSFER" | "OTHER", amount: Number(a.amount), reason: a.reason,
    paidAt: ymd(a.paidAt), createdAt: a.createdAt.toISOString(), createdByName: a.createdBy ? names.get(a.createdBy) : undefined,
    voidedAt: a.voidedAt?.toISOString() ?? null, voidedByName: a.voidedBy ? names.get(a.voidedBy) : undefined,
  };
}
export type AdvanceDTO = ReturnType<typeof toAdvanceDTO>;

type AbsenceRow = {
  id: string; employeeId: string; type: AbsenceType; startDate: Date; endDate: Date; days: Prisma.Decimal; minutes: number;
  note: string | null; document: string | null; createdBy: string; createdAt: Date; updatedAt: Date; employee: { name: string };
};
export function toAbsenceDTO(a: AbsenceRow, names: Map<string, string> = new Map()) {
  return {
    id: a.id, employeeId: a.employeeId, employeeName: a.employee.name, type: a.type, startDate: ymd(a.startDate), endDate: ymd(a.endDate),
    days: Number(a.days), minutes: a.minutes, note: a.note ?? undefined, document: a.document ?? undefined,
    createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString(), createdByName: names.get(a.createdBy),
  };
}
export type AbsenceDTO = ReturnType<typeof toAbsenceDTO>;

type ItemRow = { id: string; employeeId: string; month: string; kind: string; concept: string; amount: Prisma.Decimal; createdAt: Date };
export function toItemDTO(i: ItemRow) {
  return { id: i.id, employeeId: i.employeeId, month: i.month, kind: i.kind as "EARNING" | "DEDUCTION", concept: i.concept, amount: Number(i.amount), createdAt: i.createdAt.toISOString() };
}

export type AbsenceInput = { type: AbsenceType; startDate: string; endDate: string; days: number; minutes: number; note?: string; document?: string };
export type AdvanceInput = { type: "ADVANCE" | "BONUS"; method: "TRANSFER" | "OTHER"; amount: number; reason: string; paidAt: string };
export type ItemInput = { month: string; kind: "EARNING" | "DEDUCTION"; concept: string; amount: number };

export async function userNames(db: Db, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map<string, string>();
  const users = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Reglas de una falta, permiso, licencia, vacaciones o atraso (también tras editar). */
function checkAbsence(a: AbsenceInput) {
  if (a.endDate < a.startDate) throw new EmployeeConflictError("La fecha de término es anterior a la de inicio");
  const span = spanDays(a.startDate, a.endDate);
  if (span > 366) throw new EmployeeConflictError("Un registro no puede pasar de un año: divídelo");
  if (a.type === "LATE") {
    if (a.startDate !== a.endDate) throw new EmployeeConflictError("Un atraso es de un solo día");
    if (!(a.minutes > 0)) throw new EmployeeConflictError("Indica los minutos de atraso");
    if (a.days !== 0) throw new EmployeeConflictError("Un atraso no cuenta días");
  } else {
    if (a.minutes !== 0) throw new EmployeeConflictError("Los minutos son solo para atrasos");
    if (!(a.days > 0)) throw new EmployeeConflictError("Indica cuántos días cuenta");
    if (a.days > span) throw new EmployeeConflictError(`Son ${span} día(s) entre esas fechas: no puede contar más`);
    if (Math.round(a.days * 2) !== a.days * 2) throw new EmployeeConflictError("Los días van enteros o en medios días");
  }
}

export class EmployeeService {
  constructor(private readonly prisma: PrismaClient) {}

  async listEmployees(branchId: string, showPay: boolean) {
    const rows = await this.prisma.employee.findMany({ where: { branchId }, orderBy: { name: "asc" } });
    return rows.map((e) => toEmployeeDTO(e, showPay));
  }

  async createEmployee(input: { branchId: string; name: string; rut: string; position: string; isActive: boolean; baseSalary?: number | null; allowances?: number | null; weeklyHours?: number; hireDate?: string | null }, showPay: boolean) {
    const { hireDate, ...rest } = input;
    const created = await this.prisma.employee.create({ data: { ...rest, hireDate: hireDate ? asDate(hireDate) : hireDate } });
    return toEmployeeDTO(created, showPay);
  }

  async updateEmployee(id: string, patch: Record<string, unknown>, showPay: boolean) {
    const { hireDate, ...rest } = patch as { hireDate?: string | null } & Record<string, unknown>;
    const data: Record<string, unknown> = { ...rest };
    if (hireDate !== undefined) data.hireDate = hireDate ? asDate(hireDate) : null;
    const updated = await this.prisma.employee.update({ where: { id }, data });
    return toEmployeeDTO(updated, showPay);
  }

  /** Local del empleado (para revisar acceso desde rutas sin :id de empleado). */
  async branchOfEmployee(id: string) {
    return (await this.prisma.employee.findUnique({ where: { id }, select: { branchId: true } }))?.branchId ?? null;
  }

  // ---------------- Anticipos y bonos ----------------

  async getEmployeeAdvances(employeeId: string) {
    const rows = await this.prisma.employeeAdvance.findMany({ where: { employeeId }, include: { employee: { select: { name: true } } }, orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }] });
    const names = await userNames(this.prisma, rows.flatMap((r) => [r.createdBy, r.voidedBy]));
    return rows.map((r) => toAdvanceDTO(r, names));
  }

  async listAdvances(branchId: string, month: string) {
    const { first, last } = monthBounds(month);
    const rows = await this.prisma.employeeAdvance.findMany({
      where: { employee: { branchId }, paidAt: { gte: asDate(first), lte: asDate(last) } },
      include: { employee: { select: { name: true } } }, orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
    });
    const names = await userNames(this.prisma, rows.flatMap((r) => [r.createdBy, r.voidedBy]));
    return rows.map((r) => toAdvanceDTO(r, names));
  }

  /** Anticipo o bono que no salió de la caja (los de caja nacen en `CashService.createMovement`). */
  async createAdvance(employeeId: string, input: AdvanceInput, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findUnique({ where: { id: employeeId } });
      if (!employee) throw new EmployeeNotFoundError("El empleado no existe");
      if (!employee.isActive) throw new EmployeeConflictError(`${employee.name} está inactivo`);
      if (input.paidAt > chileDay(new Date())) throw new EmployeeConflictError("El anticipo ya tiene que estar entregado: la fecha no puede ser futura");
      const row = await tx.employeeAdvance.create({
        data: { employeeId, type: input.type, method: input.method, amount: input.amount, reason: input.reason, paidAt: asDate(input.paidAt), createdBy: actorId },
        include: { employee: { select: { name: true } } },
      });
      const dto = toAdvanceDTO(row, await userNames(tx, [actorId]));
      await AuditService.log(tx, { userId: actorId, action: "CREATE_EMPLOYEE_ADVANCE", entityType: "EmployeeAdvance", entityId: row.id, afterData: dto });
      return dto;
    });
  }

  async advanceReceipt(id: string) {
    const row = await this.prisma.employeeAdvance.findUnique({ where: { id }, include: { employee: { select: { name: true, rut: true, branchId: true } } } });
    if (!row) throw new EmployeeNotFoundError("El anticipo no existe");
    const [branch, company, names] = await Promise.all([
      this.prisma.branch.findUnique({ where: { id: row.employee.branchId }, select: { name: true } }),
      this.prisma.company.findFirst({ orderBy: { id: "asc" }, select: { name: true, rut: true } }),
      userNames(this.prisma, [row.createdBy, row.voidedBy]),
    ]);
    return { ...toAdvanceDTO(row, names), employeeRut: row.employee.rut, branchName: branch?.name ?? "", companyName: company?.name ?? "", companyRut: company?.rut ?? "" };
  }

  async branchOfAdvance(id: string) {
    return (await this.prisma.employeeAdvance.findUnique({ where: { id }, select: { employee: { select: { branchId: true } } } }))?.employee.branchId ?? null;
  }

  /**
   * Anula un anticipo o bono. Uno de caja se anula devolviendo la plata: entra a la caja abierta
   * de quien anula (del mismo local del empleado) como un ingreso, para que el arqueo siga calzando.
   */
  async voidAdvance(id: string, actorId: string, sessionId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.employeeAdvance.findUnique({ where: { id }, include: { employee: { select: { name: true, branchId: true } } } });
      if (!row) throw new EmployeeNotFoundError("El anticipo no existe");
      if (row.voidedAt) throw new EmployeeConflictError("El anticipo ya estaba anulado");
      if (row.method === "CASH") {
        if (!sessionId) throw new EmployeeConflictError("Salió de la caja: para anularlo abre tu caja, la plata vuelve a ella");
        await tx.$queryRaw`SELECT id FROM cash_sessions WHERE id = ${sessionId} FOR UPDATE`;
        const session = await tx.cashSession.findUnique({ where: { id: sessionId }, include: { cashRegister: { select: { branchId: true } } } });
        if (!session || session.status !== "OPEN") throw new EmployeeConflictError("La caja no está abierta");
        if (session.userId !== actorId) throw new EmployeeConflictError("Solo quien abrió la caja puede recibir la devolución en ella");
        if (session.cashRegister.branchId !== row.employee.branchId) throw new EmployeeConflictError("La caja es de otro local: usa una del local del empleado");
      }
      const done = await tx.employeeAdvance.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedBy: actorId } });
      if (done.count === 0) throw new EmployeeConflictError("El anticipo ya estaba anulado");
      if (row.method === "CASH") {
        const amount = Number(row.amount);
        await tx.cashSession.update({ where: { id: sessionId! }, data: { expectedCash: { increment: amount } } });
        await tx.cashMovement.create({
          data: { cashSessionId: sessionId!, type: "IN", concept: "OTHER", amount, employeeId: row.employeeId, authorizedBy: actorId,
            reason: `Devolución de ${row.type === "BONUS" ? "bono" : "anticipo"} de ${row.employee.name} (anulado)` },
        });
      }
      const after = await tx.employeeAdvance.findUniqueOrThrow({ where: { id }, include: { employee: { select: { name: true } } } });
      const dto = toAdvanceDTO(after, await userNames(tx, [after.createdBy, actorId]));
      await AuditService.log(tx, { userId: actorId, action: "VOID_EMPLOYEE_ADVANCE", entityType: "EmployeeAdvance", entityId: id, beforeData: toAdvanceDTO(row), afterData: dto });
      return dto;
    });
  }

  // ---------------- Asistencia (por excepción) ----------------

  async listAbsences(branchId: string, from: string, to: string, employeeId?: string) {
    const rows = await this.prisma.employeeAbsence.findMany({
      where: { employee: { branchId }, ...(employeeId ? { employeeId } : {}), startDate: { lte: asDate(to) }, endDate: { gte: asDate(from) } },
      include: { employee: { select: { name: true } } }, orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
    });
    const names = await userNames(this.prisma, rows.map((r) => r.createdBy));
    return rows.map((r) => toAbsenceDTO(r, names));
  }

  /** Un día no puede tener dos registros (contaría doble): se bloquea por empleado y se revisa el cruce. */
  private async assertNoOverlap(tx: Prisma.TransactionClient, employeeId: string, a: AbsenceInput, exceptId?: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`absence|${employeeId}`}))`;
    const clash = await tx.employeeAbsence.findFirst({
      where: { employeeId, ...(exceptId ? { id: { not: exceptId } } : {}), startDate: { lte: asDate(a.endDate) }, endDate: { gte: asDate(a.startDate) } },
      select: { type: true, startDate: true, endDate: true },
    });
    if (clash) {
      const when = ymd(clash.startDate) === ymd(clash.endDate) ? ymd(clash.startDate) : `${ymd(clash.startDate)} al ${ymd(clash.endDate)}`;
      throw new EmployeeConflictError(`Ya hay un registro que cruza esas fechas (${ABSENCE_LABEL[clash.type].toLowerCase()}, ${when}): corrígelo en vez de anotar otro`);
    }
  }

  async createAbsence(employeeId: string, input: AbsenceInput, actorId: string) {
    checkAbsence(input);
    return this.prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true } });
      if (!employee) throw new EmployeeNotFoundError("El empleado no existe");
      await this.assertNoOverlap(tx, employeeId, input);
      const row = await tx.employeeAbsence.create({
        data: { employeeId, type: input.type, startDate: asDate(input.startDate), endDate: asDate(input.endDate), days: input.days, minutes: input.minutes,
          note: input.note || null, document: input.document || null, createdBy: actorId },
        include: { employee: { select: { name: true } } },
      });
      const dto = toAbsenceDTO(row, await userNames(tx, [actorId]));
      await AuditService.log(tx, { userId: actorId, action: "CREATE_EMPLOYEE_ABSENCE", entityType: "EmployeeAbsence", entityId: row.id, afterData: dto });
      return dto;
    });
  }

  /** Corregir o justificar. Queda en la auditoría con el antes y el después. */
  async updateAbsence(id: string, patch: Partial<AbsenceInput>, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.employeeAbsence.findUnique({ where: { id }, include: { employee: { select: { name: true } } } });
      if (!row) throw new EmployeeNotFoundError("El registro no existe");
      const before = toAbsenceDTO(row);
      const merged: AbsenceInput = {
        type: patch.type ?? row.type, startDate: patch.startDate ?? before.startDate, endDate: patch.endDate ?? before.endDate,
        days: patch.days ?? before.days, minutes: patch.minutes ?? before.minutes,
        note: patch.note !== undefined ? patch.note : before.note, document: patch.document !== undefined ? patch.document : before.document,
      };
      // Pasar de atraso a falta (o al revés) cambia qué se cuenta.
      if (patch.type && patch.type !== row.type) {
        if (merged.type === "LATE" && patch.days === undefined) merged.days = 0;
        if (merged.type !== "LATE" && patch.minutes === undefined) merged.minutes = 0;
        if (merged.type !== "LATE" && row.type === "LATE" && patch.days === undefined) merged.days = spanDays(merged.startDate, merged.endDate);
      }
      checkAbsence(merged);
      await this.assertNoOverlap(tx, row.employeeId, merged, id);
      const updated = await tx.employeeAbsence.update({
        where: { id },
        data: { type: merged.type, startDate: asDate(merged.startDate), endDate: asDate(merged.endDate), days: merged.days, minutes: merged.minutes,
          note: merged.note || null, document: merged.document || null },
        include: { employee: { select: { name: true } } },
      });
      const dto = toAbsenceDTO(updated, await userNames(tx, [updated.createdBy]));
      await AuditService.log(tx, { userId: actorId, action: "UPDATE_EMPLOYEE_ABSENCE", entityType: "EmployeeAbsence", entityId: id, beforeData: before, afterData: dto });
      return dto;
    });
  }

  async removeAbsence(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.employeeAbsence.findUnique({ where: { id }, include: { employee: { select: { name: true } } } });
      if (!row) throw new EmployeeNotFoundError("El registro no existe");
      await tx.employeeAbsence.delete({ where: { id } });
      await AuditService.log(tx, { userId: actorId, action: "DELETE_EMPLOYEE_ABSENCE", entityType: "EmployeeAbsence", entityId: id, beforeData: toAbsenceDTO(row) });
      return { ok: true };
    });
  }

  async branchOfAbsence(id: string) {
    return (await this.prisma.employeeAbsence.findUnique({ where: { id }, select: { employee: { select: { branchId: true } } } }))?.employee.branchId ?? null;
  }

  // ---------------- Haberes y descuentos a mano (solo ADMIN) ----------------

  async createItem(employeeId: string, input: ItemInput, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true } });
      if (!employee) throw new EmployeeNotFoundError("El empleado no existe");
      const row = await tx.employeePayrollItem.create({ data: { employeeId, ...input, createdBy: actorId } });
      await AuditService.log(tx, { userId: actorId, action: "CREATE_PAYROLL_ITEM", entityType: "EmployeePayrollItem", entityId: row.id, afterData: toItemDTO(row) });
      return toItemDTO(row);
    });
  }

  async removeItem(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.employeePayrollItem.findUnique({ where: { id } });
      if (!row) throw new EmployeeNotFoundError("El ajuste no existe");
      await tx.employeePayrollItem.delete({ where: { id } });
      await AuditService.log(tx, { userId: actorId, action: "DELETE_PAYROLL_ITEM", entityType: "EmployeePayrollItem", entityId: id, beforeData: toItemDTO(row) });
      return { ok: true };
    });
  }

  async branchOfItem(id: string) {
    return (await this.prisma.employeePayrollItem.findUnique({ where: { id }, select: { employee: { select: { branchId: true } } } }))?.employee.branchId ?? null;
  }
}

/** Primer y último día (AAAA-MM-DD) de un mes AAAA-MM y cuántos días tiene. */
export function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const calendarDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(calendarDays).padStart(2, "0")}`, calendarDays };
}
