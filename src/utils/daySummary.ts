import type { DaySummary, PaymentMethod } from "@/types";
import { formatCurrency, getPaymentMethodLabel } from "@/utils/format";

export const PAYMENT_ORDER: PaymentMethod[] = ["CASH", "CARD", "TRANSFER", "ACCOUNT", "CHECK", "OTHER"];

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** "lunes 30 de noviembre de 2026" desde "2026-11-30". */
export function longDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday} ${d} de ${MONTHS[m - 1]} de ${y}`;
}

/** Día anterior/siguiente (AAAA-MM-DD). */
export const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Diferencia de caja en palabras: "cuadra", "faltan $X", "sobran $X". */
export const cashDiff = (diff: number) => (Math.round(diff) === 0 ? "cuadra" : diff < 0 ? `faltan ${formatCurrency(-diff)}` : `sobran ${formatCurrency(diff)}`);

/** Texto para WhatsApp o para copiar: lo esencial del día en pocas líneas. */
export function daySummaryText(s: DaySummary): string {
  const lines: string[] = [];
  const add = (label: string, value: number | string) => lines.push(`${label}: ${typeof value === "number" ? formatCurrency(value) : value}`);
  lines.push(`*Resumen del día · ${s.branchName}*`, longDate(s.date), "");
  add("Venta neta", s.sales.net);
  lines.push(`Boletas y facturas: ${s.sales.tickets} · ticket promedio ${formatCurrency(s.sales.average)}`);
  if (s.sales.refunds) add("Devoluciones", -s.sales.refunds);
  if (s.sales.discounts) add("Descuentos", s.sales.discounts);
  if (s.sales.voidedCount) lines.push(`Anuladas: ${s.sales.voidedCount} (${formatCurrency(s.sales.voidedTotal)})`);
  if (s.profit.netRevenue) lines.push(`Ganancia bruta estimada: ${formatCurrency(s.profit.profit)}${s.profit.marginPct != null ? ` (${s.profit.marginPct}%)` : ""}`);
  lines.push("", "*Medios de pago*");
  for (const m of PAYMENT_ORDER) if (s.payments[m]) add(getPaymentMethodLabel(m), s.payments[m]);
  if (s.sessions.length) {
    lines.push("", "*Cajas*");
    for (const c of s.sessions) {
      const cash = c.status === "OPEN" ? "abierta" : c.difference != null ? cashDiff(c.difference) : "cerrada";
      const card = c.cardDifference != null ? ` · tarjetas ${Math.round(c.cardDifference) === 0 ? "cuadran" : `${c.cardDifference > 0 ? "+" : "−"}${formatCurrency(Math.abs(c.cardDifference))}`}` : "";
      lines.push(`${c.registerName} (${c.userName}): ${cash}${card}`);
    }
  }
  if (s.movements.out || s.expenses.total || s.losses?.count) {
    lines.push("");
    if (s.movements.out) add("Salidas de caja", s.movements.out);
    if (s.expenses.total) add("Gastos anotados", s.expenses.total);
    if (s.losses?.count) lines.push(`Mermas: ${formatCurrency(s.losses.value)} a costo (${s.losses.count} ${s.losses.count === 1 ? "baja" : "bajas"})`);
  }
  if (s.account.charged || s.account.paid) lines.push(`Fiado: vendido ${formatCurrency(s.account.charged)} · abonado ${formatCurrency(s.account.paid)}`);
  if (s.products.length) {
    lines.push("", "*Más vendidos*");
    s.products.slice(0, 5).forEach((p, i) => lines.push(`${i + 1}. ${p.label} (${p.units.toLocaleString("es-CL", { maximumFractionDigits: 3 })})`));
  }
  return lines.join("\n");
}
