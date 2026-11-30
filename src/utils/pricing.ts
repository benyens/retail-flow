/** Reglas para subir o bajar precios en bloque (vista previa en el cliente, se envían precios explícitos). */

export type PriceRounding = "none" | "10" | "50" | "100" | "90" | "990";
export const PRICE_ROUNDINGS: Record<PriceRounding, string> = {
  none: "Al peso (sin redondeo)",
  "10": "A $10",
  "50": "A $50",
  "100": "A $100",
  "90": "Que termine en 90",
  "990": "Que termine en 990",
};

export type PriceChangeMode = "percent" | "amount" | "markup";
export const PRICE_CHANGE_MODES: Record<PriceChangeMode, string> = {
  percent: "Subir o bajar un %",
  amount: "Sumar o restar un monto",
  markup: "Según costo + recargo %",
};

const IVA = 1.19;

/** Redondea hacia arriba a la regla elegida (el precio queda en la terminación siguiente). */
export function roundPrice(value: number, mode: PriceRounding): number {
  const v = Math.round(value * 100) / 100; // sin ruido de punto flotante (1289.9999…)
  switch (mode) {
    case "none": return Math.round(v);
    case "10": case "50": case "100": {
      const step = Number(mode);
      return Math.ceil(v / step - 1e-9) * step;
    }
    case "90": return v <= 90 ? 90 : Math.ceil((v - 90) / 100 - 1e-9) * 100 + 90;
    case "990": return v <= 990 ? 990 : Math.ceil((v - 990) / 1000 - 1e-9) * 1000 + 990;
  }
}

/**
 * Precio nuevo (con IVA) o null si no se puede calcular (sin costo en "según costo", o queda en 0 o menos).
 * `cost` es el costo neto de compra; el recargo se aplica sobre él y luego se suma el IVA.
 */
export function newPrice(current: number, cost: number | null | undefined, mode: PriceChangeMode, value: number, rounding: PriceRounding): number | null {
  let raw: number;
  if (mode === "percent") raw = current * (1 + value / 100);
  else if (mode === "amount") raw = current + value;
  else {
    if (cost == null || cost <= 0) return null;
    raw = cost * (1 + value / 100) * IVA;
  }
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const rounded = roundPrice(raw, rounding);
  return rounded > 0 ? rounded : null;
}

/** Margen sobre el precio sin IVA, como en el reporte de ganancia (null sin costo). */
export function marginPct(price: number, cost: number | null | undefined): number | null {
  if (cost == null || price <= 0) return null;
  const net = price / IVA;
  return ((net - cost) / net) * 100;
}
