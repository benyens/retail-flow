import { chileDay } from "../reports/report.service.js";

/** N° de serie anotado en un reclamo, normalizado (sin espacios de más y en mayúsculas) para buscarlo igual como se escriba. */
export const normalizeSerial = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();

const pad = (n: number) => String(n).padStart(2, "0");

/** Último día cubierto por `months` meses desde el día `day` (AAAA-MM-DD); fin de mes si ese día no existe. */
export function addMonthsToDay(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
}

/** Hasta qué día (en Chile) cubre la garantía de algo vendido en `soldAt`; null si no tiene. */
export const warrantyUntilFor = (soldAt: Date, months: number | null | undefined) =>
  months == null || months <= 0 ? null : addMonthsToDay(chileDay(soldAt), months);
