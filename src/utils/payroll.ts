import type { AbsenceType, EmployeeAdvance, PayrollLine } from "@/types";
import { formatCurrency } from "@/utils/format";

/** Tipos de registro de asistencia, en el orden en que se ofrecen, con qué hacen en el sueldo. */
export const ABSENCE_TYPES: { type: AbsenceType; label: string; effect: string; deducts: boolean }[] = [
  { type: "UNJUSTIFIED", label: "Falta sin justificar", effect: "Se descuenta del sueldo", deducts: true },
  { type: "SICK_LEAVE", label: "Licencia médica", effect: "Justificada; esos días los paga Fonasa o la isapre", deducts: true },
  { type: "PAID_LEAVE", label: "Permiso con goce", effect: "No se descuenta", deducts: false },
  { type: "UNPAID_LEAVE", label: "Permiso sin goce", effect: "Se descuenta del sueldo", deducts: true },
  { type: "VACATION", label: "Vacaciones", effect: "No se descuentan", deducts: false },
  { type: "LATE", label: "Atraso", effect: "Se descuentan los minutos", deducts: true },
];
/** A qué se puede pasar una falta sin justificar al justificarla. */
export const JUSTIFIED_TYPES: AbsenceType[] = ["SICK_LEAVE", "PAID_LEAVE", "UNPAID_LEAVE", "VACATION"];

export const absenceLabel = (type: AbsenceType) => ABSENCE_TYPES.find((t) => t.type === type)?.label ?? type;

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
/** Días calendario entre dos fechas AAAA-MM-DD, ambos incluidos. */
export function spanDays(from: string, to: string) {
  return Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86_400_000) + 1;
}

/**
 * Días que cuenta un registro por defecto (se pueden corregir): una licencia cuenta los días
 * corridos; las vacaciones, de lunes a viernes (días hábiles, sin contar feriados); faltas y
 * permisos, todos menos los domingos. Un atraso no cuenta días.
 */
export function defaultDays(type: AbsenceType, from: string, to: string) {
  if (type === "LATE" || !from || !to || to < from) return 0;
  if (type === "SICK_LEAVE") return spanDays(from, to);
  let n = 0;
  for (let d = asDate(from); d <= asDate(to); d = new Date(d.getTime() + 86_400_000)) {
    const wd = d.getUTCDay();
    if (wd === 0) continue;
    if (type === "VACATION" && wd === 6) continue;
    n++;
  }
  return n;
}

export function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(last).padStart(2, "0")}` };
}

export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

export function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Fecha AAAA-MM-DD como 05-12-2026. */
export const shortDate = (day: string) => `${day.slice(8, 10)}-${day.slice(5, 7)}-${day.slice(0, 4)}`;
export const dateRange = (from: string, to: string) => (from === to ? shortDate(from) : `${shortDate(from)} al ${shortDate(to)}`);

export const formatDays = (n: number) => `${n.toLocaleString("es-CL", { maximumFractionDigits: 1 })} ${n === 1 ? "día" : "días"}`;

export const advanceMethodLabel = (m: EmployeeAdvance["method"]) => (m === "CASH" ? "Caja" : m === "TRANSFER" ? "Transferencia" : "Otro");
export const advanceTypeLabel = (t: EmployeeAdvance["type"]) => (t === "BONUS" ? "Bono" : "Anticipo");

/** Detalle de una pre-liquidación en texto, para mandarlo al contador. */
export function payrollText(line: PayrollLine) {
  const e = line.employee;
  const out: string[] = [`*${e.name}* (RUT ${e.rut}) · ${e.position}`];
  if (line.missingSalary) out.push("Sin sueldo base definido");
  else out.push(`Sueldo base: ${formatCurrency(e.baseSalary ?? 0)}${e.allowances ? ` · Colación y movilización: ${formatCurrency(e.allowances)}` : ""}`);
  out.push(`Días trabajados: ${line.workedDays} de ${line.periodDays}`);
  const u = line.unpaidDays;
  if (u.unjustified) out.push(`Faltas sin justificar: ${formatDays(u.unjustified)}`);
  if (u.sickLeave) out.push(`Licencia médica: ${formatDays(u.sickLeave)}`);
  if (u.unpaidLeave) out.push(`Permiso sin goce: ${formatDays(u.unpaidLeave)}`);
  if (u.beforeHire) out.push(`Ingresó el ${shortDate(e.hireDate!)} (${formatDays(u.beforeHire)} antes de ingresar)`);
  if (line.paidLeaveDays) out.push(`Permiso con goce: ${formatDays(line.paidLeaveDays)}`);
  if (line.vacationDays) out.push(`Vacaciones: ${formatDays(line.vacationDays)}`);
  if (line.lateMinutes) out.push(`Atrasos: ${line.lateMinutes} min (${formatCurrency(line.deductions.late)})`);
  for (const a of line.absences.filter((x) => x.type === "SICK_LEAVE" && x.document)) out.push(`  Licencia ${a.document}: ${dateRange(a.startDate, a.endDate)}`);
  for (const a of line.advances.filter((x) => !x.voidedAt)) out.push(`${advanceTypeLabel(a.type)} ${shortDate(a.paidAt)}: ${formatCurrency(a.amount)} (${advanceMethodLabel(a.method).toLowerCase()})`);
  for (const i of line.items) out.push(`${i.kind === "EARNING" ? "Haber" : "Descuento"}: ${i.concept} ${formatCurrency(i.amount)}`);
  out.push(`Por pagar antes de imposiciones: ${formatCurrency(line.balance)}`);
  return out.join("\n");
}

const dayNumber = (day: string) => asDate(day).getTime() / 86_400_000;
/**
 * Cuántos días de un registro caen en el mes (igual que el servidor): si cruza meses se reparte
 * por días calendario y si cubre el mes completo cuenta como 30.
 */
export function daysInMonth(a: { startDate: string; endDate: string; days: number }, month: string) {
  const { first, last } = monthBounds(month);
  const s = Math.max(dayNumber(a.startDate), dayNumber(first));
  const e = Math.min(dayNumber(a.endDate), dayNumber(last));
  if (e < s) return 0;
  const span = spanDays(a.startDate, a.endDate);
  if (s === dayNumber(first) && e === dayNumber(last)) return (30 * a.days) / span;
  return Math.round(((a.days * (e - s + 1)) / span) * 10) / 10;
}

/** Mensaje del servidor o uno por defecto. */
export const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
