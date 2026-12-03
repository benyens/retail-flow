import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Percent } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { VariantWithProduct } from "@/types";
import { formatCurrency } from "@/utils/format";
import { branchPriceListId } from "@/utils/prices";
import { parsePesos } from "@/utils/expenses";
import { addToLabelQueue } from "@/utils/labels";
import { PRICE_ROUNDINGS, type PriceRounding, marginPct, newPrice, roundPrice } from "@/utils/pricing";
import { productLabel } from "@/components/ProductPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, Pager, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const PAGE = 50;
type Rule = "up" | "down" | "plus" | "minus" | "markup";
const RULES: Record<Rule, string> = {
  up: "Subir un %",
  down: "Bajar un %",
  plus: "Sumar un monto",
  minus: "Restar un monto",
  markup: "Según costo + recargo %",
};
const pct = (n: number | null) => (n == null ? "–" : `${n.toLocaleString("es-CL", { maximumFractionDigits: 1 })}%`);
/** "5", "5,5", "1.000" → número (siempre positivo: el sentido lo da la regla). */
function parseValue(text: string) {
  let t = text.replace(/[\s$%]/g, "");
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  t = t.replace(",", ".");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

type Row = { v: VariantWithProduct; cost: number | null; current: number; next: number | null; manual: boolean; included: boolean; supplier?: string };

/** Sube o baja muchos precios de una lista a la vez, con vista previa y redondeo. */
export default function BulkPricePage() {
  const { selectedBranch } = useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const variants = useQuery({ queryKey: ["variants-all"], queryFn: () => apiClient.getVariants() });
  const prices = useQuery({ queryKey: ["variant-prices"], queryFn: () => apiClient.getVariantPrices() });
  const lists = useQuery({ queryKey: ["price-lists"], queryFn: () => apiClient.getPriceLists() });
  const categories = useQuery({ queryKey: ["categories"], queryFn: () => apiClient.getProductCategories() });
  const suppliers = useQuery({ queryKey: ["last-suppliers"], queryFn: () => apiClient.getLastSuppliers() });

  const [listId, setListId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [search, setSearch] = useState("");
  const [rule, setRule] = useState<Rule>("up");
  const [valueText, setValueText] = useState("");
  const [rounding, setRounding] = useState<PriceRounding>("10");
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [page, setPage] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ updated: number; skipped: number; ids: string[]; listName: string } | null>(null);

  // Lista por defecto: la del local elegido.
  useEffect(() => {
    if (!listId && lists.data?.length) setListId(branchPriceListId(selectedBranch, lists.data) ?? lists.data[0]!.id);
  }, [lists.data, selectedBranch, listId]);
  useEffect(() => setPage(0), [listId, categoryId, supplierId, search, rule, valueText, rounding, onlyChanges]);

  const value = parseValue(valueText);
  const valid = Number.isFinite(value) && value > 0 && (rule !== "down" || value < 100);
  const priceOf = useMemo(() => new Map((prices.data ?? []).filter((p) => p.priceListId === listId).map((p) => [p.variantId, p.price])), [prices.data, listId]);
  const supplierOf = useMemo(() => new Map((suppliers.data ?? []).map((s) => [s.variantId, s])), [suppliers.data]);
  const supplierOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const s of suppliers.data ?? []) if (priceOf.has(s.variantId)) names.set(s.supplierId, s.supplierName);
    return [...names.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [suppliers.data, priceOf]);

  const rows = useMemo<Row[]>(() => {
    const q = search.trim().toLowerCase();
    const mode = rule === "up" || rule === "down" ? "percent" : rule === "markup" ? "markup" : "amount";
    const signed = rule === "down" || rule === "minus" ? -value : value;
    return (variants.data ?? [])
      .filter((v) => v.isActive !== false && v.product?.isActive !== false && priceOf.has(v.id))
      .filter((v) => !categoryId || v.product?.category === categoryId)
      .filter((v) => !supplierId || supplierOf.get(v.id)?.supplierId === supplierId)
      .filter((v) => !q || productLabel(v).toLowerCase().includes(q) || v.sku.toLowerCase().includes(q) || (v.barcode ?? "").includes(q))
      .map((v) => {
        const current = priceOf.get(v.id)!;
        const cost = typeof v.lastPurchaseCost === "number" ? v.lastPurchaseCost : null;
        const override = overrides[v.id];
        let next: number | null;
        if (override !== undefined) {
          const manual = parsePesos(override);
          next = Number.isFinite(manual) && manual > 0 ? manual : null;
        } else next = valid ? newPrice(current, cost, mode, signed, rounding) : null;
        return { v, cost, current, next, manual: override !== undefined, included: !excluded.has(v.id), supplier: supplierOf.get(v.id)?.supplierName };
      })
      .sort((a, b) => productLabel(a.v).localeCompare(productLabel(b.v), "es"));
  }, [variants.data, priceOf, categoryId, supplierId, supplierOf, search, rule, value, valid, rounding, overrides, excluded]);

  const changes = rows.filter((r) => r.included && r.next != null && r.next !== r.current);
  const shown = onlyChanges ? rows.filter((r) => r.next != null && r.next !== r.current) : rows;
  const belowCost = changes.filter((r) => r.cost != null && r.next! / 1.19 < r.cost);
  const ups = changes.filter((r) => r.next! > r.current).length;
  const avg = changes.length ? changes.reduce((s, r) => s + (r.next! - r.current) / r.current, 0) / changes.length * 100 : 0;
  const noCost = rule === "markup" ? rows.filter((r) => r.cost == null && !r.manual).length : 0;
  const listName = lists.data?.find((l) => l.id === listId)?.name ?? "";
  const loading = variants.isPending || prices.isPending || lists.isPending;
  const loadError = variants.error ?? prices.error ?? lists.error;
  const allIncluded = shown.length > 0 && shown.every((r) => r.included);
  const setIncluded = (ids: string[], include: boolean) => setExcluded((prev) => {
    const next = new Set(prev);
    for (const id of ids) { if (include) next.delete(id); else next.add(id); }
    return next;
  });

  const apply = async () => {
    setBusy(true);
    try {
      let updated = 0;
      const skipped = new Set<string>();
      for (let i = 0; i < changes.length; i += 3000) {
        const res = await apiClient.bulkSetVariantPrices(listId, changes.slice(i, i + 3000).map((r) => ({ variantId: r.v.id, from: r.current, price: r.next! })));
        updated += res.updated;
        res.skipped.forEach((id) => skipped.add(id));
      }
      setResult({ updated, skipped: skipped.size, ids: changes.filter((r) => !skipped.has(r.v.id)).map((r) => r.v.id), listName });
      setOverrides({}); setExcluded(new Set()); setValueText("");
      await qc.invalidateQueries({ queryKey: ["variant-prices"] });
      toast.success(updated === 1 ? "1 precio actualizado" : `${updated} precios actualizados`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudieron actualizar los precios");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5 pb-28">
      <header className="space-y-1">
        <Link to="/admin/precios" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Precios</Link>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Percent className="h-6 w-6" aria-hidden="true" />Actualizar precios en bloque</h1>
        <p className="text-muted-foreground">Sube o baja muchos precios a la vez, con redondeo. Revisa la vista previa antes de aplicar.</p>
      </header>

      {result && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
          <span>
            {result.updated === 1 ? "Se actualizó 1 precio" : `Se actualizaron ${result.updated} precios`} en «{result.listName}».
            {result.skipped > 0 && ` ${result.skipped} no se tocaron porque alguien los cambió mientras tanto.`}
          </span>
          <span className="flex flex-wrap gap-2">
            {result.ids.length > 0 && (
              <Button size="sm" variant="outline" className="bg-background" onClick={() => {
                if (addToLabelQueue(result.ids)) navigate("/admin/etiquetas");
                else toast.error("No se pudo guardar la lista de etiquetas en este navegador");
              }}>Imprimir etiquetas de estos productos</Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setResult(null)}>Cerrar</Button>
          </span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">1. ¿Qué precios?</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3 [&>*]:min-w-0">
            <Filter label="Lista de precios">
              <select className={selectClass} value={listId} onChange={(e) => { setListId(e.target.value); setOverrides({}); setExcluded(new Set()); }}>
                {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}{l.type === "MAYORISTA" ? " (mayorista)" : ""}</option>)}
              </select>
            </Filter>
            <Filter label="Categoría">
              <select className={selectClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Todas</option>
                {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Filter>
            <Filter label="Último proveedor">
              <select className={selectClass} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Todos</option>
                {supplierOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </Filter>
            <Filter label="Buscar">
              <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nombre, SKU o código" />
            </Filter>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">2. ¿Cómo cambian?</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3 [&>*]:min-w-0">
            <Filter label="Regla">
              <select className={selectClass} value={rule} onChange={(e) => setRule(e.target.value as Rule)}>
                {(Object.keys(RULES) as Rule[]).map((r) => <option key={r} value={r}>{RULES[r]}</option>)}
              </select>
            </Filter>
            <Filter label={rule === "plus" || rule === "minus" ? "Monto ($)" : rule === "markup" ? "Recargo sobre el costo (%)" : "Porcentaje (%)"}>
              <Input inputMode="decimal" value={valueText} onChange={(e) => setValueText(e.target.value)} placeholder={rule === "plus" || rule === "minus" ? "100" : rule === "markup" ? "35" : "5"} aria-invalid={!!valueText && !valid} />
            </Filter>
            <Filter label="Redondear hacia arriba">
              <select className={selectClass} value={rounding} onChange={(e) => setRounding(e.target.value as PriceRounding)}>
                {(Object.keys(PRICE_ROUNDINGS) as PriceRounding[]).map((r) => <option key={r} value={r}>{PRICE_ROUNDINGS[r]}</option>)}
              </select>
            </Filter>
            <p className="text-xs text-muted-foreground self-end">
              {rule === "markup"
                ? "Precio = costo neto + recargo, más IVA. Ej.: costo $1.000 + 35% = $1.350 neto → $1.607 con IVA, y luego el redondeo."
                : `Ej.: un precio que da $${(rounding === "990" ? 12345 : 1234).toLocaleString("es-CL")} queda en ${formatCurrency(roundPrice(rounding === "990" ? 12345 : 1234, rounding))}.`}
              {valueText && !valid && <span className="block text-destructive">Valor no válido{rule === "down" ? " (menos de 100%)" : ""}.</span>}
            </p>
          </CardContent>
        </Card>
      </div>

      {loadError && <p role="alert" className="text-destructive">{loadError.message}</p>}
      {loading && <p role="status" className="text-muted-foreground">Cargando productos y precios…</p>}

      {!loading && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <p>
              <strong>{rows.length}</strong> {rows.length === 1 ? "producto" : "productos"} con precio en «{listName}»
              {changes.length > 0 && <> · <strong>{changes.length}</strong> cambian ({ups} suben, {changes.length - ups} bajan; {avg >= 0 ? "+" : "−"}{Math.abs(avg).toLocaleString("es-CL", { maximumFractionDigits: 1 })}% en promedio)</>}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2"><Checkbox checked={onlyChanges} onCheckedChange={(v) => setOnlyChanges(v === true)} />Solo los que cambian</label>
              {Object.keys(overrides).length > 0 && <Button size="sm" variant="ghost" onClick={() => setOverrides({})}>Quitar precios escritos a mano</Button>}
            </div>
          </div>
          {belowCost.length > 0 && <p role="alert" className="text-sm text-destructive">{belowCost.length === 1 ? "1 producto quedaría" : `${belowCost.length} productos quedarían`} bajo el costo (marcados en rojo).</p>}
          {noCost > 0 && <p className="text-sm text-amber-700 dark:text-amber-400">{noCost} sin costo registrado: con «según costo» no cambian (puedes escribir su precio a mano).</p>}

          <div className="md:border md:rounded-lg md:overflow-x-auto">
            <table className="table-cards w-full text-sm">
              <thead className="bg-muted">
                <tr>
                  <th className="p-3 w-10"><Checkbox aria-label="Incluir todos" checked={allIncluded} onCheckedChange={(v) => setIncluded(shown.map((r) => r.v.id), v === true)} /></th>
                  {["Producto", "Costo neto", "Precio actual", "Precio nuevo", "Margen"].map((h, i) => <th key={h} className={cn("p-3", i ? "text-right" : "text-left")}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {shown.slice(page * PAGE, (page + 1) * PAGE).map((r) => {
                  const changed = r.next != null && r.next !== r.current;
                  const under = r.next != null && r.cost != null && r.next / 1.19 < r.cost;
                  return (
                    <tr key={r.v.id} className={cn("border-t", !r.included && "opacity-50")}>
                      <td data-label="Incluir" className="p-3"><Checkbox aria-label={`Incluir ${productLabel(r.v)}`} checked={r.included} onCheckedChange={(v) => setIncluded([r.v.id], v === true)} /></td>
                      <td data-label="Producto" className="p-3 text-left">
                        <div className="min-w-0">
                          <span className="font-medium break-words">{productLabel(r.v)}</span>
                          <span className="block text-xs text-muted-foreground font-mono break-all">{r.v.sku}</span>
                          {r.supplier && <span className="block text-xs text-muted-foreground">{r.supplier}</span>}
                        </div>
                      </td>
                      <td data-label="Costo neto" className="p-3 text-right tabular-nums">{r.cost != null ? formatCurrency(r.cost) : "–"}</td>
                      <td data-label="Precio actual" className="p-3 text-right tabular-nums">{formatCurrency(r.current)}</td>
                      <td data-label="Precio nuevo" className="p-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <Input
                            aria-label={`Precio nuevo de ${productLabel(r.v)}`} inputMode="numeric"
                            className={cn("w-28 text-right tabular-nums h-9", r.manual && "border-primary", under && "border-destructive text-destructive")}
                            value={overrides[r.v.id] ?? (r.next != null ? r.next.toLocaleString("es-CL") : "")}
                            placeholder={r.current.toLocaleString("es-CL")}
                            onChange={(e) => setOverrides((prev) => ({ ...prev, [r.v.id]: e.target.value }))}
                          />
                          <span className={cn("text-xs", changed ? (r.next! > r.current ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400") : "text-muted-foreground")}>
                            {r.manual ? "a mano · " : ""}{changed ? `${r.next! > r.current ? "+" : "−"}${formatCurrency(Math.abs(r.next! - r.current))}` : "sin cambio"}
                          </span>
                        </div>
                      </td>
                      <td data-label="Margen" className={cn("p-3 text-right tabular-nums", under && "text-destructive")}>
                        <span>{pct(marginPct(r.current, r.cost))}{changed && <> → {pct(marginPct(r.next!, r.cost))}</>}</span>
                      </td>
                    </tr>
                  );
                })}
                {!shown.length && (
                  <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">
                    {rows.length ? "Ningún precio cambia con esta regla." : "No hay productos con precio en esta lista que coincidan con el filtro."}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          {shown.length > PAGE && <Pager page={page} count={shown.length} size={PAGE} onChange={setPage} />}
        </>
      )}

      <div className="fixed bottom-0 left-0 right-0 md:left-64 z-20 border-t bg-background/95 backdrop-blur px-4 py-3 flex flex-wrap items-center justify-end gap-3">
        <span className="text-sm text-muted-foreground mr-auto">{changes.length ? `${changes.length} ${changes.length === 1 ? "precio cambia" : "precios cambian"} en «${listName}»` : "Elige una regla para ver los cambios"}</span>
        <Button disabled={!changes.length || busy} onClick={() => setConfirming(true)}>Aplicar cambios</Button>
      </div>

      <Dialog open={confirming} onOpenChange={(o) => !o && !busy && setConfirming(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Cambiar {changes.length} {changes.length === 1 ? "precio" : "precios"}?</DialogTitle>
            <DialogDescription>
              En la lista «{listName}»: {ups} {ups === 1 ? "sube" : "suben"} y {changes.length - ups} {changes.length - ups === 1 ? "baja" : "bajan"}. Se cobra el precio nuevo desde ya en los locales que usan esta lista.
            </DialogDescription>
          </DialogHeader>
          {belowCost.length > 0 && <p className="text-sm text-destructive">Ojo: {belowCost.length} {belowCost.length === 1 ? "queda" : "quedan"} bajo el costo.</p>}
          <p className="text-sm text-muted-foreground">Queda en la auditoría. Después puedes mandar estos productos a imprimir etiquetas.</p>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={busy}>Cancelar</Button>
            <Button onClick={apply} disabled={busy}>{busy ? "Aplicando…" : "Cambiar precios"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
