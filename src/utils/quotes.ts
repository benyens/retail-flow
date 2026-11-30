import type { Quote, QuoteSummary } from "@/types";
import { formatCurrency } from "@/utils/format";

/** Cotización que se manda a la caja: el POS la lee una vez al cargar y la borra. */
export const QUOTE_POS_KEY = "pos_quote";
export type PendingQuote = {
  quoteId: string;
  number: number;
  customerId?: string;
  lines: { variantId: string; quantity: number; discountAmount: number; description: string }[];
};

export function sendQuoteToPos(q: Quote): boolean {
  const pending: PendingQuote = {
    quoteId: q.id, number: q.number, customerId: q.customerId,
    lines: q.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, discountAmount: l.discountAmount, description: l.description })),
  };
  try { sessionStorage.setItem(QUOTE_POS_KEY, JSON.stringify(pending)); return true; } catch { return false; }
}

export function takePendingQuote(): PendingQuote | null {
  try {
    const raw = sessionStorage.getItem(QUOTE_POS_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(QUOTE_POS_KEY);
    const parsed = JSON.parse(raw) as PendingQuote;
    return parsed && Array.isArray(parsed.lines) ? parsed : null;
  } catch { return null; }
}

/** "2026-11-30" + 15 → "2026-12-15". */
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const fmtDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("es-CL");

export function quoteStatus(q: Pick<QuoteSummary, "status" | "expired">): { label: string; tone: string } {
  if (q.status === "SOLD") return { label: "Vendida", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" };
  if (q.status === "CANCELLED") return { label: "Anulada", tone: "bg-muted text-muted-foreground" };
  if (q.expired) return { label: "Vencida", tone: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" };
  return { label: "Vigente", tone: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" };
}

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });

/** Texto para WhatsApp o correo. */
export function quoteText(q: Quote): string {
  return [
    `${q.company?.name ?? q.branchName} · Cotización N° ${q.number}`,
    q.customerName ? `Para: ${q.customerName}` : "",
    "",
    ...q.lines.map((l) => `${qty.format(l.quantity)} x ${l.description}: ${formatCurrency(l.subtotal)}${l.discountAmount ? ` (desc. −${formatCurrency(l.discountAmount)})` : ""}`),
    "",
    `Total: ${formatCurrency(q.total)} (IVA incluido)`,
    `Válida hasta el ${fmtDay(q.validUntil)}. Sujeta a disponibilidad de stock.`,
    q.notes ? `\n${q.notes}` : "",
  ].filter((line, i, all) => line !== "" || (all[i - 1] ?? "") !== "").join("\n").trim();
}

/** Enlace de WhatsApp: al número del contacto si parece un celular chileno, si no para elegir el chat. */
export function whatsappUrl(text: string, contact?: string) {
  const digits = (contact ?? "").replace(/\D/g, "");
  const phone = /^569\d{8}$/.test(digits) ? digits : /^9\d{8}$/.test(digits) ? `56${digits}` : "";
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}
