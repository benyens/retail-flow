import { useSyncExternalStore } from "react";
import { apiClient, errorStatus, isOfflineError } from "@/api";
import type { DocumentType, Payment, Receipt, SalesLine } from "@/types";
import { kvGet, kvSet, outboxAll, outboxDelete, outboxGet, outboxPut } from "./store";

/**
 * Venta hecha sin conexión (o sin saber si llegó al servidor). Queda en el equipo y se
 * registra al volver internet con la misma clave: si el servidor ya la tenía, no se duplica.
 */
export interface PendingSale {
  clientId: string;
  userId: string;
  userName: string;
  branchId: string;
  sessionId: string;
  registerName: string;
  customerId: string | null;
  customer: { name: string; rut: string } | null;
  docType: DocumentType;
  lines: Omit<SalesLine, "id" | "salesDocumentId">[];
  payments: Omit<Payment, "id" | "salesDocumentId" | "cashSessionId" | "createdAt">[];
  discountReason?: string;
  discountApprovalId?: string;
  quoteId?: string;
  /** Hora de la venta (ISO). */
  soldAt: string;
  total: number;
  discountTotal: number;
  /** Lo necesario para imprimir el comprobante provisorio. */
  receipt: { company: Receipt["company"] | null; branch: Receipt["branch"]; lines: Receipt["lines"] };
  /** pending: se envía sola; error: el servidor la rechazó y alguien tiene que revisarla. */
  status: "pending" | "error";
  attempts: number;
  lastError?: string;
}

let items: PendingSale[] = [];
let syncing = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
const bySoldAt = (a: PendingSale, b: PendingSale) => a.soldAt.localeCompare(b.soldAt);

export async function refreshOutbox() {
  try {
    items = (await outboxAll<PendingSale>()).sort(bySoldAt);
  } catch {
    items = [];
  }
  emit();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Ventas guardadas en este equipo (de cualquier usuario), de la más antigua a la más nueva. */
export function usePendingSales(): PendingSale[] {
  return useSyncExternalStore(subscribe, () => items, () => items);
}

export function useSyncing(): boolean {
  return useSyncExternalStore(subscribe, () => syncing, () => false);
}

/** Clave única de una venta (la genera la caja antes de enviarla). */
export function newClientId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch { /* contexto no seguro */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function queueSale(sale: PendingSale) {
  await outboxPut(sale);
  await refreshOutbox();
}

export const getPendingSale = (clientId: string) => outboxGet<PendingSale>(clientId).catch(() => undefined);

// Ventas ya enviadas: clave → id en el servidor (para abrir su comprobante definitivo).
const SYNCED_KEY = "outbox:synced";
type SyncedMap = Record<string, { saleId: string; at: string }>;

async function rememberSynced(clientId: string, saleId: string) {
  const map: SyncedMap = (await kvGet<SyncedMap>(SYNCED_KEY).catch(() => undefined)) ?? {};
  map[clientId] = { saleId, at: new Date().toISOString() };
  const latest = Object.entries(map).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 200);
  await kvSet(SYNCED_KEY, Object.fromEntries(latest)).catch(() => undefined);
}

export async function syncedSaleId(clientId: string): Promise<string | undefined> {
  return (await kvGet<SyncedMap>(SYNCED_KEY).catch(() => undefined))?.[clientId]?.saleId;
}

/** Errores del servidor (500) se reintentan; a la quinta queda para revisar. */
const MAX_SERVER_ATTEMPTS = 5;

/**
 * Envía las ventas pendientes del usuario, en orden. Se detiene si sigue sin conexión o si
 * la sesión venció (se retoma al volver a entrar); una venta rechazada queda "para revisar".
 * Con varias pestañas abiertas, solo una envía a la vez.
 */
export async function syncPending(userId: string | undefined): Promise<{ sent: number; failed: number } | null> {
  if (!userId || syncing) return null;
  syncing = true;
  emit();
  let sent = 0;
  let failed = 0;
  const work = async () => {
    const queue = (await outboxAll<PendingSale>()).filter((s) => s.userId === userId && s.status === "pending").sort(bySoldAt);
    for (const s of queue) {
      try {
        const { document } = await apiClient.createSale(
          s.branchId, s.sessionId, s.customerId, s.docType, s.lines, s.payments,
          s.discountReason, s.discountApprovalId, s.quoteId, { clientId: s.clientId, offlineAt: s.soldAt },
        );
        await rememberSynced(s.clientId, document.id);
        await outboxDelete(s.clientId);
        sent++;
      } catch (err) {
        const status = errorStatus(err);
        if (isOfflineError(err) || status === 401) break;
        const attempts = s.attempts + 1;
        const retry = status !== undefined && status >= 500 && attempts < MAX_SERVER_ATTEMPTS;
        await outboxPut({ ...s, attempts, status: retry ? "pending" : "error", lastError: err instanceof Error ? err.message : String(err) });
        if (retry) break;
        failed++;
      }
    }
  };
  try {
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (locks?.request) {
      await locks.request("retail-flow-outbox", { ifAvailable: true }, async (lock) => { if (lock) await work(); });
    } else {
      await work();
    }
  } catch {
    /* base local no disponible: se reintenta en el próximo ciclo */
  } finally {
    syncing = false;
    await refreshOutbox();
  }
  return { sent, failed };
}

/** Comprobante provisorio de una venta guardada en el equipo (sin folio todavía). */
export function pendingSaleReceipt(s: PendingSale): Receipt {
  const net = Math.round(s.total / 1.19);
  return {
    company: s.receipt.company ?? { name: "", rut: "", address: "" },
    branch: s.receipt.branch,
    registerName: s.registerName,
    cashierName: s.userName,
    customer: s.customer,
    document: {
      id: s.clientId, branchId: s.branchId, cashSessionId: s.sessionId, customerId: s.customerId ?? undefined, docType: s.docType,
      status: "PENDING_ISSUE", subtotal: net, tax: s.total - net, total: s.total, discountTotal: s.discountTotal,
      discountReason: s.discountReason, createdAt: s.soldAt, createdBy: s.userId, offlineAt: s.soldAt,
    },
    lines: s.receipt.lines,
    payments: s.payments.map((p, i) => ({
      id: `${s.clientId}-${i}`, salesDocumentId: s.clientId, cashSessionId: s.sessionId, method: p.method, amount: p.amount,
      reference: p.reference, createdAt: s.soldAt,
    })),
    cashPaid: s.payments.filter((p) => p.method === "CASH").reduce((n, p) => n + p.amount, 0),
  };
}

/** Vuelve a intentar una venta rechazada (por ejemplo, tras abrir la caja de nuevo). */
export async function retrySale(clientId: string) {
  const s = await getPendingSale(clientId);
  if (!s) return;
  await outboxPut({ ...s, status: "pending", lastError: undefined });
  await refreshOutbox();
}

/**
 * Pasa una venta rechazada (su caja se cerró antes de enviarla) a otra caja abierta del
 * mismo local y la vuelve a enviar. Queda a la hora de apertura de esa caja si es posterior.
 */
export async function moveSaleToSession(clientId: string, sessionId: string, registerName: string) {
  const s = await getPendingSale(clientId);
  if (!s) return;
  await outboxPut({ ...s, sessionId, registerName, status: "pending", lastError: undefined });
  await refreshOutbox();
}

/** Saca la venta del equipo sin registrarla (alguien la ingresó a mano). */
export async function discardSale(clientId: string) {
  await outboxDelete(clientId);
  await refreshOutbox();
}
