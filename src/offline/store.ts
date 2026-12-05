/**
 * Base local del navegador (IndexedDB) para trabajar sin conexión:
 * - `kv`: datos guardados (productos y precios de la caja, sucursales, sesión de caja…).
 * - `outbox`: ventas hechas sin conexión que faltan por registrar en el servidor.
 */
const DB_NAME = "retail-flow-offline";
const VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("Este navegador no permite guardar datos para trabajar sin conexión"));
        return;
      }
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "clientId" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("No se pudo abrir la base local"));
      req.onblocked = () => reject(new Error("La base local está ocupada por otra pestaña de la app"));
    });
    // Si falló, el próximo intento vuelve a abrirla.
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function run<T>(store: "kv" | "outbox", mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    // Las ventas se escriben con durabilidad estricta: que un corte de luz no las pierda.
    const t = db.transaction(store, mode, { durability: store === "outbox" && mode === "readwrite" ? "strict" : "default" });
    const req = op(t.objectStore(store));
    t.oncomplete = () => resolve(req.result as T);
    t.onerror = () => reject(t.error ?? req.error ?? new Error("Error de la base local"));
    t.onabort = () => reject(t.error ?? new Error("Se canceló la escritura en la base local"));
  }));
}

export const kvGet = <T>(key: string) => run<T | undefined>("kv", "readonly", (s) => s.get(key));
export const kvSet = (key: string, value: unknown) => run<IDBValidKey>("kv", "readwrite", (s) => s.put(value, key)).then(() => undefined);
export const kvDelete = (key: string) => run<undefined>("kv", "readwrite", (s) => s.delete(key));

export const outboxAll = <T>() => run<T[]>("outbox", "readonly", (s) => s.getAll());
export const outboxGet = <T>(clientId: string) => run<T | undefined>("outbox", "readonly", (s) => s.get(clientId));
export const outboxPut = <T extends { clientId: string }>(value: T) => run<IDBValidKey>("outbox", "readwrite", (s) => s.put(value)).then(() => undefined);
export const outboxDelete = (clientId: string) => run<undefined>("outbox", "readwrite", (s) => s.delete(clientId));

/** Pide al navegador que no borre estos datos si le falta espacio (una vez basta). */
export function askPersistentStorage() {
  try {
    navigator.storage?.persist?.().catch(() => undefined);
  } catch { /* navegador sin la API */ }
}
