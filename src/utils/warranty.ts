import type { WarrantyClaimStatus, WarrantyResolution } from "@/types";

/** Igual que el servidor: sin espacios de más y en mayúsculas. */
export const normalizeSerial = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();

/** Series que faltan para una línea que las pide (una por unidad entera). */
export function missingSerials(quantity: number, serials: string[] | undefined): number {
  const filled = (serials ?? []).slice(0, Math.max(0, Math.floor(quantity))).filter((s) => s.trim()).length;
  return Math.max(0, Math.floor(quantity) - filled);
}

/** Primera serie repetida (normalizada) entre todas, o null. */
export function repeatedSerial(all: string[]): string | null {
  const seen = new Set<string>();
  for (const raw of all) {
    const s = normalizeSerial(raw);
    if (!s) continue;
    if (seen.has(s)) return s;
    seen.add(s);
  }
  return null;
}

export const CLAIM_STATUS: Record<WarrantyClaimStatus, { label: string; tone: string }> = {
  RECEIVED: { label: "Recibido", tone: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200" },
  IN_REPAIR: { label: "En revisión", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200" },
  READY: { label: "Listo para entregar", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" },
  DELIVERED: { label: "Entregado", tone: "bg-muted text-muted-foreground" },
  CANCELLED: { label: "Anulado", tone: "bg-muted text-muted-foreground line-through" },
};

export const RESOLUTION_LABEL: Record<WarrantyResolution, string> = {
  REPAIRED: "Reparado",
  REPLACED: "Cambiado por uno nuevo",
  REFUNDED: "Se devolvió el dinero",
  NO_FAULT: "Sin falla",
  REJECTED: "Rechazado (fuera de garantía o mal uso)",
};

/** Siguientes pasos de un reclamo, en el orden en que se ofrecen (igual que el servidor). */
export const NEXT_STEPS: Record<WarrantyClaimStatus, { status: WarrantyClaimStatus; label: string }[]> = {
  RECEIVED: [{ status: "IN_REPAIR", label: "Enviar a revisión" }, { status: "READY", label: "Marcar listo" }, { status: "CANCELLED", label: "Anular" }],
  IN_REPAIR: [{ status: "READY", label: "Marcar listo" }],
  READY: [{ status: "DELIVERED", label: "Entregar al cliente" }, { status: "IN_REPAIR", label: "Volver a revisión" }],
  DELIVERED: [],
  CANCELLED: [],
};

/** "dd-mm-aaaa" desde "aaaa-mm-dd". */
export const dmy = (day: string) => day.split("-").reverse().join("-");

/** Texto de la garantía de una venta: vigente con días que quedan, vencida o sin garantía. */
export function warrantyText(w: { warrantyMonths?: number; warrantyUntil?: string; inWarranty: boolean; daysLeft?: number }) {
  if (!w.warrantyUntil) return "Sin garantía registrada";
  if (w.inWarranty) {
    const left = w.daysLeft ?? 0;
    return `Vigente hasta el ${dmy(w.warrantyUntil)} (${left === 0 ? "vence hoy" : left === 1 ? "queda 1 día" : `quedan ${left} días`})`;
  }
  return `Vencida el ${dmy(w.warrantyUntil)}`;
}

/** Mensaje para avisar por WhatsApp que el producto está listo. */
export function readyMessage(c: { customerName: string; productName: string; number: number; branchName: string }) {
  const first = c.customerName.trim().split(/\s+/)[0] ?? "";
  return `Hola ${first}, tu ${c.productName} (orden de garantía N° ${c.number}) está listo para retirar en ${c.branchName}. ¡Te esperamos!`;
}

/** Enlace wa.me con un número chileno (acepta 9 1234 5678, +56 9…, 56 9…). */
export function whatsappLink(phone: string | undefined, text: string): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 9 && digits.startsWith("9")) digits = `56${digits}`;
  if (digits.length < 11) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
