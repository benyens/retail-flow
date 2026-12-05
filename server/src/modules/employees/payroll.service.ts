import type { PrismaClient } from "@prisma/client";
import {
  type AbsenceDTO, type AdvanceDTO, monthBounds, spanDays, toAbsenceDTO, toAdvanceDTO, toEmployeeDTO, toItemDTO, userNames,
} from "./employee.service.js";

/** Días del mes para el cálculo: 30, como en las liquidaciones chilenas. */
export const PERIOD_DAYS = 30;
const round1 = (n: number) => Math.round(n * 10) / 10;
const toNum = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86_400_000;

/**
 * Cuántos de los días de un registro caen en el mes. Si cruza meses se reparte en proporción a
 * los días calendario; si cubre el mes completo cuenta como el mes entero (30), aunque el mes
 * tenga 28 o 31 días.
 */
export function daysInMonth(a: { startDate: string; endDate: string; days: number }, first: string, last: string) {
  const s = Math.max(toNum(a.startDate), toNum(first));
  const e = Math.min(toNum(a.endDate), toNum(last));
  if (e < s) return 0;
  const span = spanDays(a.startDate, a.endDate);
  if (s === toNum(first) && e === toNum(last)) return (PERIOD_DAYS * a.days) / span;
  return (a.days * (e - s + 1)) / span;
}

type Pay = { baseSalary?: number | null; allowances?: number | null; weeklyHours?: number; hireDate?: string | null };

/**
 * Pre-liquidación de un empleado en un mes. Sueldo proporcional a los días trabajados
 * (30 − faltas sin justificar − permisos sin goce − licencias − días antes de ingresar),
 * colación y movilización igual, atrasos al valor del minuto (valor hora legal:
 * sueldo / 30 × 28 / (horas semanales × 4)), bonos y anticipos entregados, y ajustes a mano.
 * No calcula AFP, salud, cesantía ni impuesto: eso lo hace el contador.
 */
export function computeLine(
  employee: Pay, month: string,
  absences: AbsenceDTO[], advances: AdvanceDTO[], items: { kind: "EARNING" | "DEDUCTION"; amount: number }[],
) {
  const { first, last } = monthBounds(month);
  const bucket = { UNJUSTIFIED: 0, UNPAID_LEAVE: 0, SICK_LEAVE: 0, PAID_LEAVE: 0, VACATION: 0 };
  let lateMinutes = 0;
  for (const a of absences) {
    if (a.type === "LATE") {
      if (a.startDate >= first && a.startDate <= last) lateMinutes += a.minutes;
    } else {
      bucket[a.type] += daysInMonth(a, first, last);
    }
  }
  const hire = employee.hireDate ?? null;
  const beforeHire = hire && hire > first && hire <= last ? Number(hire.slice(8, 10)) - 1 : 0;
  const unpaidTotal = Math.min(PERIOD_DAYS, bucket.UNJUSTIFIED + bucket.UNPAID_LEAVE + bucket.SICK_LEAVE + beforeHire);
  const workedDays = round1(PERIOD_DAYS - unpaidTotal);

  const base = employee.baseSalary ?? 0;
  const allowances = employee.allowances ?? 0;
  const weeklyHours = employee.weeklyHours || 42;
  const dayValue = base / PERIOD_DAYS;
  const minuteValue = (dayValue * 28) / (weeklyHours * 4) / 60;

  const live = advances.filter((a) => !a.voidedAt);
  const advancesPaid = live.filter((a) => a.type === "ADVANCE").reduce((s, a) => s + a.amount, 0);
  const bonusesPaid = live.filter((a) => a.type === "BONUS").reduce((s, a) => s + a.amount, 0);
  const manualEarnings = items.filter((i) => i.kind === "EARNING").reduce((s, i) => s + i.amount, 0);
  const manualDeductions = items.filter((i) => i.kind === "DEDUCTION").reduce((s, i) => s + i.amount, 0);

  const earnings = {
    base: Math.round((base * workedDays) / PERIOD_DAYS),
    allowances: Math.round((allowances * workedDays) / PERIOD_DAYS),
    bonusesPaid, manual: manualEarnings, total: 0,
  };
  earnings.total = earnings.base + earnings.allowances + earnings.bonusesPaid + earnings.manual;
  const deductions = { late: Math.round(lateMinutes * minuteValue), manual: manualDeductions, total: 0 };
  deductions.total = deductions.late + deductions.manual;
  const alreadyPaid = { advances: advancesPaid, bonuses: bonusesPaid, total: advancesPaid + bonusesPaid };

  return {
    missingSalary: employee.baseSalary == null,
    periodDays: PERIOD_DAYS,
    unpaidDays: {
      unjustified: round1(bucket.UNJUSTIFIED), unpaidLeave: round1(bucket.UNPAID_LEAVE), sickLeave: round1(bucket.SICK_LEAVE),
      beforeHire, total: round1(unpaidTotal),
    },
    paidLeaveDays: round1(bucket.PAID_LEAVE),
    vacationDays: round1(bucket.VACATION),
    lateMinutes, workedDays,
    dayValue: Math.round(dayValue), minuteValue: Math.round(minuteValue * 100) / 100,
    earnings, deductions, alreadyPaid,
    balance: earnings.total - deductions.total - alreadyPaid.total,
  };
}

export class PayrollService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Pre-liquidación del mes de los empleados del local: activos o con algo anotado ese mes. */
  async month(branchId: string, month: string) {
    const { first, last } = monthBounds(month);
    const from = new Date(`${first}T00:00:00Z`);
    const to = new Date(`${last}T00:00:00Z`);
    const [branch, company, employees] = await Promise.all([
      this.prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { name: true } }),
      this.prisma.company.findFirst({ orderBy: { id: "asc" }, select: { name: true, rut: true } }),
      this.prisma.employee.findMany({
        where: {
          branchId,
          OR: [{ hireDate: null }, { hireDate: { lte: to } }],
          AND: [{ OR: [
            { isActive: true },
            { absences: { some: { startDate: { lte: to }, endDate: { gte: from } } } },
            { advances: { some: { paidAt: { gte: from, lte: to } } } },
            { payrollItems: { some: { month } } },
          ] }],
        },
        orderBy: { name: "asc" },
      }),
    ]);
    const ids = employees.map((e) => e.id);
    const [absences, advances, items] = await Promise.all([
      this.prisma.employeeAbsence.findMany({
        where: { employeeId: { in: ids }, startDate: { lte: to }, endDate: { gte: from } },
        include: { employee: { select: { name: true } } }, orderBy: { startDate: "asc" },
      }),
      this.prisma.employeeAdvance.findMany({
        where: { employeeId: { in: ids }, paidAt: { gte: from, lte: to } },
        include: { employee: { select: { name: true } } }, orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
      }),
      this.prisma.employeePayrollItem.findMany({ where: { employeeId: { in: ids }, month }, orderBy: { createdAt: "asc" } }),
    ]);
    const names = await userNames(this.prisma, [...absences.map((a) => a.createdBy), ...advances.flatMap((a) => [a.createdBy, a.voidedBy])]);

    const lines = employees.map((e) => {
      const employee = toEmployeeDTO(e, true);
      const abs = absences.filter((a) => a.employeeId === e.id).map((a) => toAbsenceDTO(a, names));
      const adv = advances.filter((a) => a.employeeId === e.id).map((a) => toAdvanceDTO(a, names));
      const its = items.filter((i) => i.employeeId === e.id).map(toItemDTO);
      return { employee, month, ...computeLine(employee, month, abs, adv, its), absences: abs, advances: adv, items: its };
    });
    const totals = lines.reduce(
      (t, l) => ({ earnings: t.earnings + l.earnings.total, deductions: t.deductions + l.deductions.total, alreadyPaid: t.alreadyPaid + l.alreadyPaid.total, balance: t.balance + l.balance }),
      { earnings: 0, deductions: 0, alreadyPaid: 0, balance: 0 },
    );
    return { month, branchId, branchName: branch.name, companyName: company?.name ?? "", companyRut: company?.rut ?? "", lines, totals };
  }
}
