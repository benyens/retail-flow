import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlertTriangle, History } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { InventoryMovementType, VariantWithProduct } from "@/types";
import { formatDateTime } from "@/utils/format";
import ProductPicker, { productLabel } from "@/components/ProductPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Filter, exportCsv, localDay } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${qty.format(Math.abs(n))}`;
const TYPE_LABEL: Record<InventoryMovementType, string> = { SALE: "Ventas", PURCHASE: "Compras", TRANSFER: "Traslados", RETURN: "Devoluciones", ADJUSTMENT: "Ajustes" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const daysAgo = (n: number) => new Date(Date.parse(`${localDay()}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const shortDay = (d: string) => d.split("-").reverse().join("-");

/** Historial de un producto en el local (kardex): cada entrada y salida con su saldo. */
export default function StockHistoryPage() {
  const { selectedBranch } = useApp();
  const [params, setParams] = useSearchParams();
  const today = localDay();
  const variantId = params.get("producto") ?? "";
  const from = DAY.test(params.get("desde") ?? "") ? params.get("desde")! : daysAgo(29);
  const to = DAY.test(params.get("hasta") ?? "") ? params.get("hasta")! : today;
  const update = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const branchId = selectedBranch?.id;
  const valid = from <= to;

  const variants = useQuery({ queryKey: ["variants-all", branchId], queryFn: () => apiClient.getVariants(branchId!), enabled: !!branchId });
  const stock = useQuery({ queryKey: ["stock", branchId], queryFn: () => apiClient.getStock(branchId!), enabled: !!branchId });
  const stockMap = useMemo(() => new Map((stock.data ?? []).map((s) => [s.variantId, s.quantity])), [stock.data]);
  const chosen = (variants.data ?? []).find((v) => v.id === variantId);
  const history = useQuery({
    queryKey: ["stock-history", branchId, variantId, from, to],
    queryFn: () => apiClient.getStockHistory({ branchId: branchId!, variantId, from, to }),
    enabled: !!branchId && !!variantId && valid, placeholderData: keepPreviousData,
  });
  const h = history.data && history.data.variantId === variantId ? history.data : undefined;

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const presets: [string, string, string][] = [
    ["7 días", daysAgo(6), today], ["30 días", daysAgo(29), today], ["Este mes", `${today.slice(0, 7)}-01`, today], ["3 meses", daysAgo(89), today], ["1 año", daysAgo(364), today],
  ];
  const pick = (v: VariantWithProduct) => update({ producto: v.id });

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><History className="h-6 w-6" aria-hidden="true" />Historial de stock</h1>
        <p className="text-muted-foreground">{selectedBranch.name} · cada entrada y salida de un producto, con su saldo</p>
      </header>

      <div className="space-y-3">
        <div className="max-w-xl space-y-1">
          <p className="text-sm font-medium">Producto</p>
          {variants.isPending ? <p className="text-sm text-muted-foreground">Cargando productos…</p> : (
            <ProductPicker variants={variants.data ?? []} stock={stockMap} onPick={pick} placeholder="Escanea o busca el producto" />
          )}
          {chosen && <p className="text-sm">Viendo: <span className="font-medium">{productLabel(chosen)}</span> <span className="text-muted-foreground font-mono text-xs">{chosen.sku}</span></p>}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Filter label="Desde"><Input type="date" className="w-40 min-w-0" value={from} max={to} onChange={(e) => DAY.test(e.target.value) && update({ desde: e.target.value })} /></Filter>
          <Filter label="Hasta"><Input type="date" className="w-40 min-w-0" value={to} min={from} max={today} onChange={(e) => DAY.test(e.target.value) && update({ hasta: e.target.value })} /></Filter>
          <div className="flex flex-wrap gap-1.5">
            {presets.map(([label, f, t]) => (
              <Button key={label} type="button" size="sm" variant={from === f && to === t ? "secondary" : "outline"} aria-pressed={from === f && to === t}
                onClick={() => update({ desde: f, hasta: t === today ? undefined : t })}>{label}</Button>
            ))}
          </div>
        </div>
      </div>

      {!valid && <p role="alert" className="text-sm text-destructive">Revisa las fechas: «Desde» tiene que ser antes de «Hasta».</p>}
      {!variantId && (
        <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
          Elige un producto para ver sus ventas, compras, traslados, mermas y ajustes con el stock que quedó después de cada uno.
        </p>
      )}
      {history.isError && <p role="alert" className="text-destructive">{history.error.message} <Button variant="outline" size="sm" onClick={() => history.refetch()}>Reintentar</Button></p>}
      {variantId && history.isPending && valid && <p role="status" className="text-muted-foreground">Cargando…</p>}

      {h && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Al inicio</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{qty.format(h.opening)}</p>
              <p className="text-xs text-muted-foreground mt-1">{shortDay(h.from)}</p>
            </CardContent></Card>
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Entradas</p>
              <p className="text-2xl font-semibold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">+{qty.format(h.totals.in)}</p>
              <p className="text-xs text-muted-foreground mt-1">compras, traslados, devoluciones y ajustes</p>
            </CardContent></Card>
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Salidas</p>
              <p className={cn("text-2xl font-semibold tabular-nums mt-1", h.totals.out > 0 && "text-destructive")}>{h.totals.out > 0 ? "−" : ""}{qty.format(h.totals.out)}</p>
              <p className="text-xs text-muted-foreground mt-1">ventas, traslados, mermas y ajustes</p>
            </CardContent></Card>
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Al final</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{qty.format(h.closing)}</p>
              <p className="text-xs text-muted-foreground mt-1">{h.to === today ? `Stock actual: ${qty.format(h.currentStock)}` : shortDay(h.to)}</p>
            </CardContent></Card>
          </div>

          {(h.totals.gaps > 0 || h.currentGap !== undefined) && (
            <div role="note" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                {h.totals.gaps > 0 && (
                  <p>{h.totals.gaps === 1 ? "Hay 1 cambio" : `Hay ${h.totals.gaps} cambios`} de stock sin movimiento que lo explique (por ejemplo, stock cargado antes de usar el sistema). Están marcados en la tabla.</p>
                )}
                {h.currentGap !== undefined && (
                  <p>El stock actual ({qty.format(h.currentStock)}) no calza con el último movimiento ({qty.format(h.closing)}): {signed(h.currentGap)} sin registro. Una toma de inventario lo deja cuadrado.</p>
                )}
              </div>
            </div>
          )}

          {h.byType.length > 0 && (
            <ul className="flex flex-wrap gap-2 text-sm" aria-label="Por tipo de movimiento">
              {h.byType.map((t) => (
                <li key={t.type} className="rounded-full border px-3 py-1">
                  <span className="font-medium">{TYPE_LABEL[t.type]}</span>{" "}
                  <span className="tabular-nums text-muted-foreground">
                    {[t.in ? `+${qty.format(t.in)}` : "", t.out ? `−${qty.format(t.out)}` : ""].filter(Boolean).join(" / ")} · {t.count}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <section className="space-y-3" aria-labelledby="moves-title">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 id="moves-title" className="text-lg font-semibold">Movimientos</h2>
              <Button variant="outline" disabled={!h.entries.length} onClick={() => exportCsv(`historial-${h.sku}-${h.from}-a-${h.to}.csv`, [
                ["Fecha", "Tipo", "Movimiento", "Detalle", "Entrada", "Salida", "Saldo", "Usuario", "Cambio sin registro antes"],
                ...h.entries.map((e) => [formatDateTime(e.createdAt), TYPE_LABEL[e.type], e.label, e.detail ?? "", e.quantity > 0 ? e.quantity : "", e.quantity < 0 ? -e.quantity : "",
                  e.newStock, e.userName, e.gap ?? ""]),
              ])}>Exportar CSV</Button>
            </div>
            <div className="md:border md:rounded-lg md:overflow-x-auto">
              <table className="table-cards w-full text-sm">
                <thead className="bg-muted">
                  <tr>{["Fecha", "Movimiento", "Entrada", "Salida", "Saldo", "Usuario"].map((c, i) => <th key={c} className={cn("p-3", i >= 2 && i <= 4 ? "text-right" : "text-left")}>{c}</th>)}</tr>
                </thead>
                <tbody>
                  {h.entries.map((e) => (
                    <tr key={e.id} className="border-t align-top">
                      <td data-label="Fecha" className="p-3 whitespace-nowrap tabular-nums">{formatDateTime(e.createdAt)}</td>
                      <td data-label="Movimiento" className="p-3">
                        <div className="min-w-0">
                          {e.link ? <Link to={e.link} className="font-medium underline-offset-2 hover:underline break-words">{e.label}</Link> : <span className="font-medium break-words">{e.label}</span>}
                          {e.detail && <span className="block text-xs text-muted-foreground break-words">{e.detail}</span>}
                          {e.gap !== undefined && (
                            <span className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />Antes de esto el stock cambió {signed(e.gap)} sin registro
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Entrada" data-empty={e.quantity > 0 ? undefined : ""} className="p-3 text-right tabular-nums text-emerald-700 dark:text-emerald-400">{e.quantity > 0 ? `+${qty.format(e.quantity)}` : ""}</td>
                      <td data-label="Salida" data-empty={e.quantity < 0 ? undefined : ""} className="p-3 text-right tabular-nums text-destructive">{e.quantity < 0 ? `−${qty.format(-e.quantity)}` : ""}</td>
                      <td data-label="Saldo" className="p-3 text-right tabular-nums font-semibold">{qty.format(e.newStock)}</td>
                      <td data-label="Usuario" className="p-3 text-muted-foreground">{e.userName}</td>
                    </tr>
                  ))}
                  {!h.entries.length && (
                    <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Sin movimientos en el período: el stock se mantuvo en {qty.format(h.opening)}.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {h.truncated && <p className="text-xs text-muted-foreground">Se muestran los 1000 movimientos más recientes; los totales sí cuentan todo el período.</p>}
          </section>
        </>
      )}
    </div>
  );
}
