import type { SupplierReturnReason } from "@/types";

/** Motivos de devolución a proveedor, en el orden en que se ofrecen. */
export const RETURN_REASONS: Record<SupplierReturnReason, { label: string; hint: string }> = {
  DEFECTIVE: { label: "Falla o garantía", hint: "Llegó malo o falló" },
  EXPIRED: { label: "Vencido", hint: "El proveedor lo retira" },
  WRONG_ITEM: { label: "Pedido equivocado", hint: "No es lo que se pidió" },
  OVERSTOCK: { label: "Sobrestock", hint: "Se devuelve lo que sobra" },
  OTHER: { label: "Otro", hint: "Explícalo en la nota" },
};

export const returnReasonLabel = (reason: SupplierReturnReason) => RETURN_REASONS[reason]?.label ?? reason;

/** IVA de una devolución: los costos de compra son netos. */
export const returnTotals = (lines: { quantity: number; unitCost: number }[]) => {
  const subtotal = lines.reduce((t, l) => t + (Number.isFinite(l.quantity) && Number.isFinite(l.unitCost) ? Math.round(l.quantity * l.unitCost) : 0), 0);
  const tax = Math.round(subtotal * 0.19);
  return { subtotal, tax, total: subtotal + tax };
};
