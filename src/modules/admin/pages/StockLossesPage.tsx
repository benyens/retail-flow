import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PackageMinus, X } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { StockLossItem, StockLossReason, VariantWithProduct } from "@/types";
import { formatCurrency, formatDateTime as when } from "@/utils/format";
import ProductPicker, { productLabel } from "@/components/ProductPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, exportCsv, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const LOSS_REASONS: Record<StockLossReason, { label: string; hint: string }> = {
  EXPIRED: { label: "Vencido", hint: "Pasó la fecha" },
  DAMAGED: { label: "Dañado o roto", hint: "Se cayó, se rompió, llegó malo" },
  THEFT: { label: "Robo o pérdida", hint: "Falta y no se sabe dónde está" },
  INTERNAL_USE: { label: "Consumo interno", hint: "Lo usó el local o el personal" },
  OTHER: { label: "Otro", hint: "Explícalo en la nota" },
};
const REASON_KEYS = Object.keys(LOSS_REASONS) as StockLossReason[];

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const parseQty = (v: string) => (v.trim() ? Number(v.replace(",", ".")) : NaN);
const daysAgo = (n: number) => new Date(Date.parse(`${localDay()}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const monthStart = () => `${localDay().slice(0, 7)}-01`;
function lastMonth(): [string, string] {
  const [y, m] = localDay().slice(0, 7).split("-").map(Number) as [number, number];
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const mm = String(pm).padStart(2, "0");
  return [`${py}-${mm}-01`, `${py}-${mm}-${String(last).padStart(2, "0")}`];
}

/** Mermas: lo que se pierde (vencidos, dañados, robos, consumo interno) y cuánto cuesta. */
export default function StockLossesPage() {
  const { selectedBranch, branches } = useApp();
  const qc = useQueryClient();
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(() => localDay());
  const [reason, setReason] = useState<StockLossReason | "">("");
  const [query, setQuery] = useState("");
  const [registering, setRegistering] = useState(false);
  const [voiding, setVoiding] = useState<StockLossItem | null>(null);
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const report = useQuery({
    queryKey: ["stock-losses", branchId ?? "all", from, to, reason],
    queryFn: () => apiClient.getStockLosses({ branchId, from, to, reason: reason || undefined }),
    enabled: valid && (scope === "all" || !!selectedBranch), placeholderData: keepPreviousData,
  });
  const r = report.data;
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (r?.items ?? []).filter((i) => !q || i.productName.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q) || (i.notes ?? "").toLowerCase().includes(q));
  }, [r, query]);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const refresh = () => Promise.all(["stock-losses", "stock", "dashboard", "monthly-results", "stock-lots"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const top = r?.byReason[0];
  const maxReason = Math.max(1, ...(r?.byReason ?? []).map((x) => x.value));
  const maxProduct = Math.max(1, ...(r?.byProduct ?? []).map((x) => x.value));
  const [lmFrom, lmTo] = lastMonth();
  const presets: [string, string, string][] = [["Este mes", monthStart(), localDay()], ["Mes pasado", lmFrom, lmTo], ["3 meses", daysAgo(89), localDay()]];

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><PackageMinus className="h-6 w-6" aria-hidden="true" />Mermas</h1>
          <p className="text-muted-foreground">{scope === "all" ? "Todos tus locales" : selectedBranch.name} · lo que se pierde y cuánto cuesta</p>
        </div>
        <Button onClick={() => setRegistering(true)}>Registrar merma</Button>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        {branches.length > 1 && (
          <Filter label="Locales">
            <select className={cn(selectClass, "w-48")} value={scope} onChange={(e) => setScope(e.target.value as "branch" | "all")}>
              <option value="branch">{selectedBranch.name}</option>
              <option value="all">Todos mis locales</option>
            </select>
          </Filter>
        )}
        <Filter label="Desde"><Input type="date" className="w-40 min-w-0" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Filter>
        <Filter label="Hasta"><Input type="date" className="w-40 min-w-0" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Filter>
        <div className="flex flex-wrap gap-1.5">
          {presets.map(([label, f, t]) => (
            <Button key={label} type="button" size="sm" variant={from === f && to === t ? "secondary" : "outline"} aria-pressed={from === f && to === t} onClick={() => { setFrom(f); setTo(t); }}>{label}</Button>
          ))}
        </div>
        <Filter label="Motivo">
          <select className={cn(selectClass, "w-44")} value={reason} onChange={(e) => setReason(e.target.value as StockLossReason | "")}>
            <option value="">Todos</option>
            {REASON_KEYS.map((k) => <option key={k} value={k}>{LOSS_REASONS[k].label}</option>)}
          </select>
        </Filter>
      </div>

      {!valid && <p role="alert" className="text-sm text-destructive">Revisa las fechas: «Desde» tiene que ser antes de «Hasta».</p>}
      {report.isError && <p role="alert" className="text-destructive">{report.error.message} <Button variant="outline" size="sm" onClick={() => report.refetch()}>Reintentar</Button></p>}
      {report.isPending && valid && <p role="status" className="text-muted-foreground">Cargando…</p>}

      {r && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card className={cn(r.totals.value > 0 && "border-destructive/40")}><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Perdido a costo</p>
              <p className={cn("text-2xl font-semibold tabular-nums mt-1", r.totals.value > 0 && "text-destructive")}>{formatCurrency(r.totals.value)}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {r.totals.withoutCost > 0 ? `${r.totals.withoutCost} ${r.totals.withoutCost === 1 ? "baja" : "bajas"} sin costo conocido no suman` : "Se descuenta del resultado del mes"}
              </p>
            </CardContent></Card>
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Bajas</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{r.totals.count.toLocaleString("es-CL")}</p>
              <p className="text-xs text-muted-foreground mt-1">{qty.format(r.totals.units)} unidades en total</p>
            </CardContent></Card>
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Motivo principal</p>
              <p className="text-lg font-semibold mt-1">{top ? LOSS_REASONS[top.reason].label : "—"}</p>
              <p className="text-xs text-muted-foreground mt-1">{top && r.totals.value > 0 ? `${Math.round((top.value / r.totals.value) * 100)}% de lo perdido` : top ? `${top.count} ${top.count === 1 ? "baja" : "bajas"}` : "Sin mermas en el período"}</p>
            </CardContent></Card>
          </div>

          {r.totals.count > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <section className="space-y-2" aria-labelledby="reason-title">
                <h2 id="reason-title" className="text-lg font-semibold">Por motivo</h2>
                <ul className="space-y-2.5">
                  {r.byReason.map((x) => (
                    <li key={x.reason} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="font-medium">{LOSS_REASONS[x.reason].label}</span>
                        <span className="tabular-nums">{formatCurrency(x.value)} <span className="text-muted-foreground">· {x.count} {x.count === 1 ? "baja" : "bajas"}</span></span>
                      </div>
                      <div className="h-2 rounded-full bg-muted overflow-hidden" aria-hidden="true">
                        <div className="h-full rounded-full bg-destructive/70" style={{ width: `${Math.max(2, (x.value / maxReason) * 100)}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="space-y-2" aria-labelledby="product-title">
                <h2 id="product-title" className="text-lg font-semibold">Lo que más se pierde</h2>
                <ol className="space-y-2">
                  {r.byProduct.slice(0, 8).map((p) => (
                    <li key={p.variantId} className="grid grid-cols-[1fr_auto] items-center gap-x-3 text-sm">
                      <span className="min-w-0 truncate" title={p.productName}>{p.productName}</span>
                      <span className="tabular-nums text-right">{p.value > 0 ? formatCurrency(p.value) : <span className="text-muted-foreground">sin costo</span>} <span className="text-muted-foreground">· {qty.format(p.units)} u.</span></span>
                      <div className="col-span-2 h-1.5 rounded-full bg-muted overflow-hidden mt-1" aria-hidden="true">
                        <div className="h-full rounded-full bg-foreground/40" style={{ width: `${Math.max(2, (p.value / maxProduct) * 100)}%` }} />
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            </div>
          )}

          <section className="space-y-3" aria-labelledby="detail-title">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 id="detail-title" className="text-lg font-semibold">Detalle</h2>
              <div className="flex flex-wrap items-end gap-2">
                <Input type="search" aria-label="Buscar en el detalle" className="w-56" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Producto, SKU o nota" />
                <Button variant="outline" disabled={!rows.length} onClick={() => exportCsv(`mermas-${from}-a-${to}.csv`, [
                  ["Fecha", "Local", "Producto", "SKU", "Motivo", "Cantidad", "Costo unitario", "Valor a costo", "Nota", "Registró", "Estado"],
                  ...rows.map((i) => [when(i.createdAt), i.branchName, i.productName, i.sku, LOSS_REASONS[i.reason].label, i.quantity, i.unitCost ?? "", i.value ?? "",
                    i.notes ?? "", i.createdByName, i.voidedAt ? `Anulada por ${i.voidedByName ?? ""}`.trim() : i.fromLot ? "Desde Vencimientos" : "Vigente"]),
                ])}>Exportar CSV</Button>
              </div>
            </div>
            <div className="md:border md:rounded-lg md:overflow-x-auto">
              <table className="table-cards w-full text-sm">
                <thead className="bg-muted"><tr>{["Fecha", "Producto", "Motivo", "Cantidad", "A costo", ""].map((h, i) => <th key={i} className={cn("p-3", i === 3 || i === 4 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id} className={cn("border-t", i.voidedAt && "text-muted-foreground")}>
                      <td data-label="Fecha" className="p-3">
                        <div>
                          <span className="whitespace-nowrap tabular-nums">{when(i.createdAt)}</span>
                          <span className="block text-xs text-muted-foreground">{i.createdByName}</span>
                        </div>
                      </td>
                      <td data-label="Producto" className="p-3">
                        <div className="min-w-0">
                          <span className={cn("font-medium break-words", i.voidedAt && "line-through")}>{i.productName}</span>
                          <span className="block text-xs text-muted-foreground font-mono break-all">{i.sku}</span>
                          {scope === "all" && <span className="block text-xs text-muted-foreground">{i.branchName}</span>}
                          {i.notes && <span className="block text-xs text-muted-foreground break-words">{i.notes}</span>}
                        </div>
                      </td>
                      <td data-label="Motivo" className="p-3">
                        <div>
                          <span>{LOSS_REASONS[i.reason].label}</span>
                          {i.fromLot && <span className="block text-xs text-muted-foreground">Desde Vencimientos</span>}
                          {i.voidedAt && <span className="block text-xs font-medium">Anulada{i.voidedByName ? ` por ${i.voidedByName}` : ""}</span>}
                        </div>
                      </td>
                      <td data-label="Cantidad" className="p-3 text-right tabular-nums">{qty.format(i.quantity)}</td>
                      <td data-label="A costo" className="p-3 text-right tabular-nums">
                        {i.value != null ? <span className={cn(i.voidedAt && "line-through")}>{formatCurrency(i.value)}</span> : <span className="text-muted-foreground" title="El producto no tenía costo de compra">Sin costo</span>}
                      </td>
                      <td data-label="" className="p-3 text-right">
                        {!i.voidedAt && !i.fromLot && <Button size="sm" variant="outline" onClick={() => setVoiding(i)}>Anular</Button>}
                      </td>
                    </tr>
                  ))}
                  {!report.isFetching && !rows.length && (
                    <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">
                      {query ? "Nada coincide con la búsqueda." : "No hay mermas en el período. Usa «Registrar merma» cuando algo se rompa, se pierda o se consuma en el local."}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {r.items.length >= 500 && <p className="text-xs text-muted-foreground">Se muestran las 500 más recientes; los totales sí cuentan todo el período.</p>}
            <p className="text-xs text-muted-foreground">
              El valor usa el último costo de compra (neto) del producto al momento de la baja. Las mermas se descuentan del stock al registrarlas y del resultado del mes en «Gastos y resultado». Lo dado de baja en Vencimientos aparece aquí como «Vencido».
            </p>
          </section>
        </>
      )}

      <RegisterDialog open={registering} branchId={selectedBranch.id} onClose={() => setRegistering(false)} onDone={async () => { setRegistering(false); await refresh(); }} />
      <VoidDialog item={voiding} onClose={() => setVoiding(null)} onDone={async () => { setVoiding(null); await refresh(); }} />
    </div>
  );
}

interface Line { variant: VariantWithProduct; quantity: string }

function RegisterDialog({ open, branchId, onClose, onDone }: { open: boolean; branchId: string; onClose: () => void; onDone: () => void }) {
  const { branches } = useApp();
  const [branch, setBranch] = useState(branchId);
  const [reason, setReason] = useState<StockLossReason | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const variants = useQuery({ queryKey: ["variants-assortment", branch], queryFn: () => apiClient.getVariants(branch, { assortment: true }), enabled: open });
  const stock = useQuery({ queryKey: ["stock", branch], queryFn: () => apiClient.getStock(branch), enabled: open });
  const stockMap = useMemo(() => new Map((stock.data ?? []).map((s) => [s.variantId, s.quantity])), [stock.data]);
  useEffect(() => {
    if (!open) return;
    setBranch(branchId); setReason(null); setLines([]); setNotes("");
  }, [open, branchId]);

  const add = (v: VariantWithProduct, n: number) => setLines((prev) => {
    const i = prev.findIndex((l) => l.variant.id === v.id);
    if (i < 0) return [...prev, { variant: v, quantity: String(n) }];
    const next = [...prev];
    const current = parseQty(next[i]!.quantity);
    next[i] = { ...next[i]!, quantity: String((Number.isFinite(current) ? current : 0) + n) };
    return next;
  });
  const setQty = (id: string, value: string) => setLines((prev) => prev.map((l) => (l.variant.id === id ? { ...l, quantity: value } : l)));
  const remove = (id: string) => setLines((prev) => prev.filter((l) => l.variant.id !== id));

  const parsed = lines.map((l) => ({ ...l, q: parseQty(l.quantity), inStock: stockMap.get(l.variant.id) ?? 0, cost: l.variant.lastPurchaseCost ?? null }));
  const value = parsed.reduce((t, l) => t + (Number.isFinite(l.q) && l.q > 0 && l.cost != null ? Math.round(l.q * l.cost) : 0), 0);
  const noCost = parsed.filter((l) => l.cost == null).length;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) return toast.error("Elige el motivo");
    if (!lines.length) return toast.error("Agrega al menos un producto");
    const bad = parsed.find((l) => !Number.isFinite(l.q) || l.q <= 0);
    if (bad) return toast.error(`Revisa la cantidad de ${productLabel(bad.variant)}`);
    const over = parsed.find((l) => l.q > l.inStock);
    if (over) return toast.error(`De ${productLabel(over.variant)} hay ${qty.format(over.inStock)} en el local`);
    if (reason === "OTHER" && !notes.trim()) return toast.error("Explica el motivo en la nota");
    setBusy(true);
    try {
      await apiClient.registerStockLoss({ branchId: branch, reason, notes: notes.trim() || undefined, lines: parsed.map((l) => ({ variantId: l.variant.id, quantity: l.q })) });
      toast.success(`Merma registrada: ${lines.length} ${lines.length === 1 ? "producto" : "productos"}${value ? `, ${formatCurrency(value)} a costo` : ""}`);
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo registrar la merma"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Registrar merma</DialogTitle>
            <DialogDescription>Saca del stock lo que se rompió, se perdió o se consumió en el local. Para productos vencidos con fecha anotada, usa Vencimientos.</DialogDescription>
          </DialogHeader>
          {branches.length > 1 && (
            <div className="space-y-1">
              <Label htmlFor="loss-branch">Local</Label>
              <select id="loss-branch" className={selectClass} value={branch} disabled={lines.length > 0} onChange={(e) => setBranch(e.target.value)}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              {lines.length > 0 && <p className="text-xs text-muted-foreground">Para cambiar de local, quita los productos.</p>}
            </div>
          )}
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium mb-1.5">Motivo</legend>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {REASON_KEYS.map((k) => (
                <button key={k} type="button" aria-pressed={reason === k} onClick={() => setReason(k)}
                  className={cn("rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    reason === k ? "border-primary bg-primary/10" : "hover:bg-muted/60")}>
                  <span className="block text-sm font-medium">{LOSS_REASONS[k].label}</span>
                  <span className="block text-xs text-muted-foreground">{LOSS_REASONS[k].hint}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <div className="space-y-1">
            <Label>Productos</Label>
            {variants.isPending ? <p className="text-sm text-muted-foreground">Cargando productos…</p> : (
              <ProductPicker variants={variants.data ?? []} stock={stockMap} onPick={add} placeholder="Escanea o busca el producto" />
            )}
          </div>
          {lines.length > 0 && (
            <ul className="rounded-md border divide-y" aria-label="Productos a dar de baja">
              {parsed.map((l) => (
                <li key={l.variant.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="font-medium break-words">{productLabel(l.variant)}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono">{l.variant.sku}</span> · stock {qty.format(l.inStock)}
                      {l.cost != null ? ` · costo ${formatCurrency(l.cost)}` : " · sin costo"}
                    </p>
                    {Number.isFinite(l.q) && l.q > l.inStock && <p className="text-xs text-destructive">Hay {qty.format(l.inStock)} en el local</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Input aria-label={`Unidades de ${productLabel(l.variant)}`} inputMode="decimal" className="w-24 tabular-nums text-right" value={l.quantity} onChange={(e) => setQty(l.variant.id, e.target.value)} />
                    <span className="w-24 text-right text-sm tabular-nums">{l.cost != null && Number.isFinite(l.q) && l.q > 0 ? formatCurrency(Math.round(l.q * l.cost)) : "—"}</span>
                    <Button type="button" variant="ghost" size="icon" aria-label={`Quitar ${productLabel(l.variant)}`} onClick={() => remove(l.variant.id)}><X className="h-4 w-4" aria-hidden="true" /></Button>
                  </div>
                </li>
              ))}
              <li className="flex items-center justify-between gap-3 p-3 text-sm">
                <span className="text-muted-foreground">{noCost ? `${noCost} sin costo conocido (no suma)` : "Valor a costo"}</span>
                <span className="font-semibold tabular-nums">{formatCurrency(value)}</span>
              </li>
            </ul>
          )}
          <div className="space-y-1">
            <Label htmlFor="loss-notes">Nota{reason === "OTHER" ? "" : " (opcional)"}</Label>
            <Input id="loss-notes" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Se cayó la caja al reponer, lo usó el personal…" />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" variant="destructive" disabled={busy || !lines.length}>{busy ? "Guardando…" : "Dar de baja"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function VoidDialog({ item, onClose, onDone }: { item: StockLossItem | null; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (!item) return;
    setBusy(true);
    try {
      const res = await apiClient.voidStockLoss(item.id);
      toast.success(`Merma anulada. Stock: ${qty.format(res.stock)}`);
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo anular la merma"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>¿Anular esta merma?</DialogTitle>
          <DialogDescription>
            {item ? `${item.productName} · ${qty.format(item.quantity)} ${item.quantity === 1 ? "unidad" : "unidades"} · ${LOSS_REASONS[item.reason].label}` : ""}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {item ? `Las unidades vuelven al stock de ${item.branchName} y la baja deja de contar en el reporte y en el resultado del mes. Úsalo solo si se registró por error.` : ""}
        </p>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button onClick={confirm} disabled={busy}>{busy ? "Anulando…" : "Anular merma"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
