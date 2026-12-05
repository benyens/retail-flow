import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { componentTagger } from "lovable-tagger";

// Service worker generado al compilar: lleva la lista de archivos del build y una versión.
const SW_SOURCE = `// Generado al compilar (vite.config.ts, offlineShell). No editar.
const VERSION = __VERSION__;
const PRECACHE = __PRECACHE__;
const CACHE = "retail-flow-" + VERSION;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("retail-flow-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

// Páginas: primero la red (así se toma un deploy nuevo); sin red o si tarda, la guardada.
async function page(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await Promise.race([fetch(request), timeout(4000)]);
    if (res.ok) await cache.put("/index.html", res.clone());
    return res;
  } catch (err) {
    return (await cache.match("/index.html", { ignoreVary: true })) || Response.error();
  }
}

// JS, CSS y fuentes llevan hash en el nombre (no cambian): primero lo guardado. ignoreVary:
// un import() lleva cabeceras (Origin) que no tenía la descarga inicial y no debe fallar por eso.
async function asset(request) {
  const hit = await caches.match(request, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && new URL(request.url).pathname.startsWith("/assets/")) {
    const cache = await caches.open(CACHE);
    await cache.put(request, res.clone());
  }
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // la API (otro dominio) no pasa por aquí
  event.respondWith(request.mode === "navigate" ? page(request) : asset(request));
});
`;

/**
 * Para que la caja abra sin conexión: un service worker que guarda todos los archivos del
 * build (página, JS, CSS, fuentes) y, sin red, responde con lo guardado. Los datos (productos,
 * ventas por enviar) los maneja la app en IndexedDB (src/offline/).
 */
function offlineShell(): Plugin {
  let outDir = "";
  return {
    name: "retail-flow-offline-shell",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = path.join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.push(path.relative(outDir, full).split(path.sep).join("/"));
        }
      };
      walk(outDir);
      const precache = files.filter((f) => f !== "sw.js" && !f.endsWith(".map")).sort();
      const hash = createHash("sha256");
      for (const f of precache) hash.update(f).update(readFileSync(path.join(outDir, f)));
      const version = hash.digest("hex").slice(0, 16);
      writeFileSync(
        path.join(outDir, "sw.js"),
        SW_SOURCE.replace("__VERSION__", JSON.stringify(version)).replace("__PRECACHE__", JSON.stringify(precache.map((f) => `/${f}`))),
      );
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react(), mode === "development" && componentTagger(), offlineShell()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
