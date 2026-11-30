import type { Cart, CartLine } from '@/types';

/** Regla de descuento: monto fijo en pesos o porcentaje. */
export type DiscountRule = { type: 'amount' | 'percent'; value: number };

const VAT_RATE = 0.19;

/** Pesos que descuenta una regla sobre una base (IVA incluido), entre 0 y la base. */
export function ruleAmount(rule: DiscountRule, base: number): number {
  const raw = rule.type === 'percent' ? Math.round((base * rule.value) / 100) : Math.round(rule.value);
  return Math.min(Math.max(raw, 0), Math.max(base, 0));
}

/** Descuento de promoción ya calculado para una línea (ver utils/promotions.ts). */
export type LinePromo = { promotionId: string; name: string; discount: number };
export type PricedLine = CartLine & { gross: number; discountAmount: number; promoDiscount: number; promoName?: string };
export type PricedCart = Omit<Cart, 'lines'> & { lines: PricedLine[]; grossTotal: number; discountTotal: number };

/**
 * Aplica los descuentos al carrito ya calculado (precios normales/mayoristas/manuales).
 * - Descuento por producto: `lineRules[variantId]`.
 * - Descuento al total: se reparte entre las líneas en proporción a lo que queda de cada
 *   una, en pesos enteros (resto mayor), para que devoluciones y ganancia por producto
 *   usen lo realmente cobrado. Igual que el servidor: subtotal = bruto − descuento.
 */
export function applyDiscounts(cart: Cart, lineRules: Record<string, DiscountRule>, cartRule: DiscountRule | null, promos?: Map<string, LinePromo>): PricedCart {
  const lines: PricedLine[] = cart.lines.map((l) => {
    const gross = Math.round(l.unitPrice * l.quantity);
    // La promoción va primero; un descuento manual de la línea se aplica sobre lo que queda.
    const promo = promos?.get(l.variantId);
    const promoDiscount = Math.min(promo?.discount ?? 0, gross);
    const rule = lineRules[l.variantId];
    const discountAmount = promoDiscount + (rule ? ruleAmount(rule, gross - promoDiscount) : 0);
    return { ...l, gross, discountAmount, promoDiscount, promoName: promoDiscount > 0 ? promo?.name : undefined, subtotal: gross - discountAmount };
  });
  if (cartRule) {
    const base = lines.reduce((s, l) => s + l.subtotal, 0);
    const amount = ruleAmount(cartRule, base);
    if (amount > 0 && base > 0) {
      const exact = lines.map((l) => (amount * l.subtotal) / base);
      const shares = exact.map(Math.floor);
      let rest = amount - shares.reduce((s, x) => s + x, 0);
      const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
      for (const [, i] of order) {
        if (rest <= 0) break;
        if (shares[i]! < lines[i]!.subtotal) { shares[i]! += 1; rest -= 1; }
      }
      lines.forEach((l, i) => { l.discountAmount += shares[i]!; l.subtotal -= shares[i]!; });
    }
  }
  const total = lines.reduce((s, l) => s + l.subtotal, 0);
  const net = Math.round(total / (1 + VAT_RATE));
  return {
    ...cart, lines, total, subtotal: net, tax: total - net,
    grossTotal: lines.reduce((s, l) => s + l.gross, 0),
    discountTotal: lines.reduce((s, l) => s + l.discountAmount, 0),
  };
}

/**
 * Primer producto que supera el tope de descuento de cajeros (igual que el servidor:
 * por producto, con un peso de tolerancia por el redondeo del reparto). null si cumple.
 */
export function exceedsCashierCap(cart: PricedCart, capPct: number): PricedLine | null {
  return cart.lines.find((l) => l.discountAmount - l.promoDiscount > 0 && l.discountAmount - l.promoDiscount > Math.ceil((l.gross * capPct) / 100)) ?? null;
}

/**
 * Pesos que el carrito descuenta por sobre el tope del cajero, sumando todas las líneas
 * (mismo cálculo que `createSale`). 0 = no hace falta autorización.
 */
export function cashierExcess(cart: PricedCart, capPct: number): number {
  return cart.lines.reduce((sum, l) => sum + Math.max(0, l.discountAmount - l.promoDiscount - Math.ceil((l.gross * capPct) / 100)), 0);
}
