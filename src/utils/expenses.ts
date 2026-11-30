import type { ExpenseCategory, ExpenseMethod } from "@/types";

/** Categorías de gasto, con un ejemplo para la descripción. */
export const EXPENSE_CATEGORIES: Record<ExpenseCategory, { label: string; example: string }> = {
  RENT: { label: "Arriendo", example: "Arriendo del local" },
  SALARIES: { label: "Sueldos y leyes sociales", example: "Sueldos de noviembre" },
  UTILITIES: { label: "Luz, agua y gas", example: "Cuenta de la luz" },
  TELECOM: { label: "Internet y teléfono", example: "Internet del local" },
  TAXES: { label: "Patentes, permisos e impuestos", example: "Patente municipal" },
  SERVICES: { label: "Servicios (contador, seguridad…)", example: "Honorarios del contador" },
  BANK: { label: "Comisiones bancarias y de tarjetas", example: "Comisión de las ventas con tarjeta" },
  MAINTENANCE: { label: "Mantención y reparaciones", example: "Reparación del refrigerador" },
  SUPPLIES: { label: "Insumos del local", example: "Bolsas y rollos de papel" },
  TRANSPORT: { label: "Transporte y fletes", example: "Flete de mercadería" },
  MARKETING: { label: "Publicidad", example: "Letrero" },
  OTHER: { label: "Otros", example: "Otro gasto" },
};
export const EXPENSE_CATEGORY_KEYS = Object.keys(EXPENSE_CATEGORIES) as ExpenseCategory[];
export const expenseCategoryLabel = (c: string) => EXPENSE_CATEGORIES[c as ExpenseCategory]?.label ?? c;

export const EXPENSE_METHODS: ExpenseMethod[] = ["TRANSFER", "CASH", "CARD", "CHECK", "OTHER"];

/** "2026-11" → "Noviembre de 2026". */
export function monthLabel(month: string, short = false) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const text = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("es-CL", { month: short ? "short" : "long", year: "numeric", timeZone: "UTC" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Mes desplazado `by` meses ("2026-11", -1 → "2026-10"). */
export function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Primer y último día del mes (AAAA-MM-DD). */
export function monthRange(month: string): [string, string] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return [`${month}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}

/** El mismo día en otro mes, sin pasarse del último día (31 → 30 de noviembre). */
export function sameDayIn(day: string, month: string) {
  const last = Number(monthRange(month)[1].slice(8));
  return `${month}-${String(Math.min(Number(day.slice(8, 10)), last)).padStart(2, "0")}`;
}

/** Monto en pesos escrito a mano: "$ 350.000", "350000" o "350.000,0" → 350000. */
export function parsePesos(value: string): number {
  let text = value.replace(/[$\s]/g, "");
  if (!text) return NaN;
  if (text.includes(",")) text = text.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, "");
  return /^\d+(\.\d+)?$/.test(text) ? Math.round(Number(text)) : NaN;
}
