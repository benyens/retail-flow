import type { CashCount } from "@/types";

/** Billetes y monedas chilenos en circulación (el efectivo se redondea a $10). */
export const CLP_BILLS = [20000, 10000, 5000, 2000, 1000] as const;
export const CLP_COINS = [500, 100, 50, 10] as const;
export const CLP_DENOMINATIONS = [...CLP_BILLS, ...CLP_COINS] as const;

/** Lo que se escribe en el contador: cantidad por denominación como texto. */
export type CountDraft = Record<string, string>;

/** Cantidades enteras > 0 de lo escrito (lo vacío o inválido cuenta 0). */
export function draftToCount(draft: CountDraft): CashCount {
  const count: CashCount = {};
  for (const d of CLP_DENOMINATIONS) {
    const n = Math.floor(Number(draft[String(d)] ?? ""));
    if (Number.isFinite(n) && n > 0) count[String(d)] = n;
  }
  return count;
}

export const countTotal = (count: CashCount) => Object.entries(count).reduce((sum, [d, n]) => sum + Number(d) * n, 0);

/** Filas para mostrar un conteo guardado, de la denominación más alta a la más baja. */
export function countRows(count?: CashCount) {
  return CLP_DENOMINATIONS.filter((d) => (count?.[String(d)] ?? 0) > 0).map((d) => ({ value: d, quantity: count![String(d)]!, subtotal: d * count![String(d)]! }));
}

/** Tarjetas (máquina − sistema): "Cuadra", "La máquina marca $500 más" o "… menos". */
export function cardDifferenceLabel(diff: number, format: (n: number) => string) {
  if (Math.round(diff) === 0) return "Cuadra";
  return diff > 0 ? `La máquina marca ${format(diff)} más` : `La máquina marca ${format(-diff)} menos`;
}

/** "Cuadra", "Sobran $500" o "Faltan $1.000". */
export function differenceLabel(diff: number, format: (n: number) => string) {
  if (Math.round(diff) === 0) return "Cuadra";
  return diff > 0 ? `Sobran ${format(diff)}` : `Faltan ${format(-diff)}`;
}
