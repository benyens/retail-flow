import type { ActivePromotion, Customer, Employee, PosSettings, PriceList, Stock, VariantPrice, VariantWithProduct, WholesaleTier } from "@/types";
import { askPersistentStorage, kvGet, kvSet } from "./store";

/** Lo que la caja necesita para vender sin conexión (se guarda cada vez que carga con internet). */
export interface PosSnapshot {
  savedAt: string;
  variants: VariantWithProduct[];
  tiers: WholesaleTier[];
  /** Solo los precios de la lista del local. */
  prices: VariantPrice[];
  stock: Stock[];
  customers: Customer[];
  employees: Employee[];
  priceLists: PriceList[];
  promotions: ActivePromotion[];
  settings: PosSettings | null;
}

const key = (branchId: string) => `pos:${branchId}`;
let askedPersistence = false;

export function savePosSnapshot(branchId: string, snap: PosSnapshot): Promise<void> {
  if (!askedPersistence) {
    askedPersistence = true;
    askPersistentStorage();
  }
  // El costo no hace falta para vender y no tiene por qué quedar guardado en el PC.
  const variants = snap.variants.map((v) => ({ ...v, lastPurchaseCost: undefined }));
  return kvSet(key(branchId), { ...snap, variants }).catch(() => undefined);
}

export function loadPosSnapshot(branchId: string): Promise<PosSnapshot | undefined> {
  return kvGet<PosSnapshot>(key(branchId)).catch(() => undefined);
}
