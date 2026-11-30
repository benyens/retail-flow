/**
 * Motor de promociones. Lo usan el servidor (`createSale`, para no contar las promociones en
 * el tope de descuento del cajero) y la caja (`src/utils/promotions.ts` lo reexporta), así
 * los dos calculan exactamente lo mismo. Sin dependencias: solo TypeScript.
 *
 * Reglas:
 * - Solo líneas a precio normal (no mayorista ni manual).
 * - Cada producto entra en una sola promoción por venta. Si calza en varias, se elige primero
 *   la que más descuenta en total (empate: menor id), se marcan sus productos y se sigue.
 * - "Lleve N pague M" y "N por $X" arman grupos de N unidades enteras, de la más cara a la
 *   más barata; en cada grupo completo son gratis las N−M más baratas, o el grupo cuesta $X.
 * - "% de descuento": redondeado al peso, por línea.
 */

export type PromotionKind = "BUY_X_PAY_Y" | "X_FOR_PRICE" | "PERCENT_OFF";

export type PromoDef = {
  id: string;
  name: string;
  type: PromotionKind;
  buyQty?: number | null;
  payQty?: number | null;
  bundlePrice?: number | null;
  percent?: number | null;
  categoryId?: string | null;
  variantIds: string[];
};

export type PromoLine = {
  variantId: string;
  categoryId?: string | null;
  quantity: number;
  /** Precio unitario con IVA. */
  unitPrice: number;
  /** false si la línea va a precio mayorista o manual. */
  normalPrice: boolean;
};

export type PromoApplied = { promotionId: string; name: string; discount: number };

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Descuento de una promoción sobre sus líneas, por variante (en pesos enteros, sin pasar el bruto). */
export function evaluatePromotion(promo: PromoDef, lines: PromoLine[]): Map<string, number> {
  const out = new Map<string, number>();
  const add = (variantId: string, amount: number) => out.set(variantId, (out.get(variantId) ?? 0) + amount);
  if (promo.type === "PERCENT_OFF") {
    const pct = Number(promo.percent ?? 0);
    for (const l of lines) {
      const gross = Math.round(l.unitPrice * l.quantity);
      add(l.variantId, Math.round((gross * pct) / 100));
    }
  } else {
    const n = Math.floor(Number(promo.buyQty ?? 0));
    if (n >= 2) {
      const units: { variantId: string; price: number }[] = [];
      for (const l of lines) {
        const whole = Math.floor(l.quantity + 1e-9);
        for (let i = 0; i < whole; i++) units.push({ variantId: l.variantId, price: l.unitPrice });
      }
      units.sort((a, b) => b.price - a.price || byId(a.variantId, b.variantId));
      const groups = Math.floor(units.length / n);
      for (let g = 0; g < groups; g++) {
        const group = units.slice(g * n, g * n + n);
        if (promo.type === "BUY_X_PAY_Y") {
          const free = n - Math.floor(Number(promo.payQty ?? n));
          if (free > 0) for (const u of group.slice(n - free)) add(u.variantId, u.price);
        } else {
          const sum = group.reduce((s, u) => s + u.price, 0);
          const discount = Math.max(0, Math.round(sum - Number(promo.bundlePrice ?? sum)));
          if (discount > 0 && sum > 0) {
            let given = 0;
            group.forEach((u, i) => {
              const share = i === group.length - 1 ? discount - given : Math.floor((discount * u.price) / sum);
              given += share;
              add(u.variantId, share);
            });
          }
        }
      }
    }
  }
  for (const l of lines) {
    const d = out.get(l.variantId);
    if (d !== undefined) out.set(l.variantId, Math.max(0, Math.min(Math.round(d), Math.round(l.unitPrice * l.quantity))));
  }
  return out;
}

/** Promoción y descuento por variante para el carrito. Las variantes deben venir en una sola línea cada una. */
export function computePromotions(lines: PromoLine[], promos: PromoDef[]): Map<string, PromoApplied> {
  const result = new Map<string, PromoApplied>();
  const assigned = new Set<string>();
  let remaining = [...promos].sort((a, b) => byId(a.id, b.id));
  for (;;) {
    let best: { promo: PromoDef; total: number; perLine: Map<string, number>; eligible: string[] } | null = null;
    for (const promo of remaining) {
      const eligible = lines.filter((l) => l.normalPrice && l.quantity > 0 && !assigned.has(l.variantId) &&
        (promo.variantIds.includes(l.variantId) || (!!promo.categoryId && l.categoryId === promo.categoryId)));
      if (!eligible.length) continue;
      const perLine = evaluatePromotion(promo, eligible);
      let total = 0;
      for (const v of perLine.values()) total += v;
      if (total > 0 && (!best || total > best.total)) best = { promo, total, perLine, eligible: eligible.map((l) => l.variantId) };
    }
    if (!best) break;
    const chosen = best;
    for (const id of chosen.eligible) assigned.add(id);
    for (const [variantId, discount] of chosen.perLine) {
      if (discount > 0) result.set(variantId, { promotionId: chosen.promo.id, name: chosen.promo.name, discount });
    }
    remaining = remaining.filter((p) => p.id !== chosen.promo.id);
  }
  return result;
}

/** "Lleve 2, pague 1", "3 por $1.000", "20% de descuento". */
export function describePromotion(p: Pick<PromoDef, "type" | "buyQty" | "payQty" | "bundlePrice" | "percent">): string {
  const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
  if (p.type === "BUY_X_PAY_Y") return `Lleve ${p.buyQty}, pague ${p.payQty}`;
  if (p.type === "X_FOR_PRICE") return `${p.buyQty} por ${pesos(Number(p.bundlePrice ?? 0))}`;
  return `${Number(p.percent ?? 0).toLocaleString("es-CL")}% de descuento`;
}
