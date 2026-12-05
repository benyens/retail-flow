import { useSyncExternalStore } from "react";

/**
 * ¿Se puede hablar con la API? `navigator.onLine` no basta (el wifi del local puede estar
 * bien y el internet caído), así que manda lo que pasa con los pedidos reales: si uno falla
 * por red, la app queda "sin conexión" y pregunta cada 10 s hasta que la API responde.
 */
let reachable = typeof navigator === "undefined" ? true : navigator.onLine;
const listeners = new Set<() => void>();
let probe: number | undefined;
let pinger: (() => Promise<boolean>) | null = null;

function emit() {
  listeners.forEach((fn) => fn());
}

function startProbe() {
  if (probe !== undefined || !pinger || typeof window === "undefined") return;
  probe = window.setInterval(() => {
    pinger?.().then((ok) => { if (ok) markReachable(true); }).catch(() => undefined);
  }, 10_000);
}

function stopProbe() {
  if (probe === undefined) return;
  window.clearInterval(probe);
  probe = undefined;
}

/** El cliente HTTP avisa si un pedido llegó (true) o falló por red (false). */
export function markReachable(ok: boolean) {
  if (ok === reachable) return;
  reachable = ok;
  if (ok) stopProbe(); else startProbe();
  emit();
}

export function isReachable() {
  return reachable;
}

export function subscribeConnectivity(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Cómo preguntar si la API responde (GET /health); lo registra el cliente HTTP. */
export function setPinger(fn: () => Promise<boolean>) {
  pinger = fn;
  if (!reachable) startProbe();
}

if (typeof window !== "undefined") {
  window.addEventListener("offline", () => markReachable(false));
  window.addEventListener("online", () => {
    if (!pinger) { markReachable(true); return; }
    pinger().then((ok) => { if (ok) markReachable(true); }).catch(() => undefined);
  });
}

/** true si la última vez la API respondió; se actualiza solo. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeConnectivity, isReachable, () => true);
}
