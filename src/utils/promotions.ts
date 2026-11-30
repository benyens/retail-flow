import type { ActivePromotion, CartLine } from "@/types";
// El mismo motor que usa el servidor en createSale: así la caja y el servidor calculan igual.
import { computePromotions, describePromotion, evaluatePromotion, type PromoApplied } from "../../server/src/shared/promotion-engine";

export { computePromotions, describePromotion, evaluatePromotion };
export type { PromoApplied };

/** Promoción y descuento por variante para las líneas del carrito (precios ya calculados). */
export function cartPromotions(lines: CartLine[], promos: ActivePromotion[]): Map<string, PromoApplied> {
  if (!promos.length || !lines.length) return new Map();
  return computePromotions(lines.map((l) => ({
    variantId: l.variantId, categoryId: l.variant.product?.category ?? null, quantity: l.quantity,
    unitPrice: l.unitPrice, normalPrice: l.priceSource === "NORMAL",
  })), promos);
}

/** Promociones en las que entra un producto (para marcarlo en la lista de la caja). */
export function promotionsFor(variant: { id: string; product?: { category?: string | null } }, promos: ActivePromotion[]) {
  return promos.filter((p) => p.variantIds.includes(variant.id) || (!!p.categoryId && variant.product?.category === p.categoryId));
}
