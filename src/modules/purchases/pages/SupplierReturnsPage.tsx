import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Printer, Undo2, X } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { SupplierReturn, SupplierReturnReason, VariantWithProduct } from "@/types";
import { formatCurrency, formatDateTime } from "@/utils/format";
import { RETURN_REASONS, returnReasonLabel, returnTotals } from "@/utils/supplierReturns";
import ProductPicker, { productLabel } from "@/components/ProductPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, exportCsv, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const REASON_KEYS = Object.keys(RETURN_REASONS) as SupplierReturnReason[];
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
/** Montos escritos a la chilena ("1.290", "833,33") o con punto decimal ("833.33", como llega de la factura). */
const parseNum = (v: string) => {
  const s = v.trim().replace(/[\s$]/g, "");
  if (!s) return NaN;
  if (s.includes(",")) return Number(s.replace(/\./g, "").replace(",", "."));
  if (/^\d+\.\d{1,2}$/.test(s)) return Number(s);
  return Number(s.replace(/\./g, ""));
};
const parseQty = (v: string) => (v.trim() ? Number(v.replace(",", ".")) : NaN);
const daysAgo = (n: number) => new Date(Date.parse(`${localDay()}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
function lastMonth(): [string, string] {
  const [y, m] = localDay().slice(0, 7).split("-").map(Number) as [number, number];
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1, mm = String(pm).padStart(2, "0");
  return [`${py}-${mm}-01`, `${py}-${mm}-${String(new Date(Date.UTC(py, pm, 0)).getUTCDate()).padStart(2, "0")}`];
}
/** Dónde quedó el valor: descontado de la factura, a favor o ambos. */
const settlement = (r: Pick<SupplierReturn, "total" | "appliedAmount" | "creditUsed" | "creditBalance" | "voidedAt">) => {
  if (r.voidedAt) return "Anulada";
  if (r.appliedAmount >= r.total) return "Descontada de la factura";
  const parts: string[] = [];
  if (r.appliedAmount > 0) parts.push(`${formatCurrency(r.appliedAmount)} descontados`);
  if (r.creditUsed > 0) parts.push(`${formatCurrency(r.creditUsed)} usados en otras facturas`);
  if (r.creditBalance > 0) parts.push(`${formatCurrency(r.creditBalance)} a favor`);
  return parts.join(" · ");
};

/** Devoluciones a proveedor: mercadería que sale del local y se descuenta de lo que se le debe. */
export default function SupplierReturnsPage() {
  const { selectedBranch, branches } = useApp();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const presetInvoice = params.get("factura") ?? undefined;
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const [from, setFrom] = useState(() => `${localDay().slice(0, 7)}-01`);
  const [to, setTo] = useState(() => localDay());
  const [supplierId, setSupplierId] = useState("");
  const [creating, setCreating] = useState(!!presetInvoice);
  const [viewing, setViewing] = useState<string | null>(null);
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;
  const valid = from <= to;
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: () => apiClient.getSuppliers() });
  const list = useQuery({
    queryKey: ["supplier-returns", branchId ?? "all", supplierId, from, to],
    queryFn: () => apiClient.getSupplierReturns({ branchId, supplierId: supplierId || undefined, from, to }),
    enabled: valid && (scope === "all" || !!selectedBranch), placeholderData: keepPreviousData,
  });

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const r = list.data;
  const refresh = () => Promise.all(["supplier-returns", "supplier-credits", "stock", "payables", "purchases", "vat", "stock-history"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const [lmFrom, lmTo] = lastMonth();
  const presets: [string, string, string][] = [["Este mes", `${localDay().slice(0, 7)}-01`, localDay()], ["Mes pasado", lmFrom, lmTo], ["3 meses", daysAgo(89), localDay()]];
  const closeCreate = () => {
    setCreating(false);
    if (presetInvoice) { const next = new URLSearchParams(params); next.delete("factura"); setParams(next, { replace: true }); }
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Undo2 className="h-6 w-6" aria-hidden="true" />Devoluciones a proveedor</h1>
          <p className="text-muted-foreground">{scope === "all" ? "Todos tus locales" : selectedBranch.name} · lo que se devuelve y cuánto se descuenta de lo que se debe</p>
        </div>
        <Button onClick={() => setCreating(true)}>Nueva devolución</Button>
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
        <Filter label="Proveedor">
          <select className={cn(selectClass, "w-56")} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Todos</option>
            {(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Filter>
        <Filter label="Desde"><Input type="date" className="w-40 min-w-0" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Filter>
        <Filter label="Hasta"><Input type="date" className="w-40 min-w-0" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Filter>
        <div className="flex flex-wrap gap-1.5">
          {presets.map(([label, f, t]) => (
            <Button key={label} type="button" size="sm" variant={from === f && to === t ? "secondary" : "outline"} aria-pressed={from === f && to === t} onClick={() => { setFrom(f); setTo(t); }}>{label}</Button>
          ))}
        </div>
      </div>

      {!valid && <p role="alert" className="text-sm text-destructive">Revisa las fechas: «Desde» tiene que ser antes de «Hasta».</p>}
      {list.isError && <p role="alert" className="text-destructive">{list.error.message} <Button variant="outline" size="sm" onClick={() => list.refetch()}>Reintentar</Button></p>}
      {list.isPending && valid && <p role="status" className="text-muted-foreground">Cargando…</p>}

      {r && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Devuelto</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(r.totals.total)}</p>
              <p className="text-xs text-muted-foreground mt-1">{r.totals.count} {r.totals.count === 1 ? "devolución" : "devoluciones"} · con IVA</p>
            </CardContent></Card>
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Descontado de facturas</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(r.totals.applied)}</p>
              <p className="text-xs text-muted-foreground mt-1">bajó lo que se les debe</p>
            </CardContent></Card>
            <Card className={cn(r.totals.creditBalance > 0 && "border-amber-300 dark:border-amber-800")}><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">A favor con proveedores</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(r.totals.creditBalance)}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {r.totals.creditUsed > 0 && `ya se usaron ${formatCurrency(r.totals.creditUsed)} · `}se usa al pagar en <Link to="/admin/por-pagar" className="underline underline-offset-2">Por pagar</Link>
              </p>
            </CardContent></Card>
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">IVA devuelto</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(r.totals.tax)}</p>
              <p className="text-xs text-muted-foreground mt-1">se resta del crédito en IVA del mes</p>
            </CardContent></Card>
          </div>

          <section className="space-y-3" aria-labelledby="returns-title">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 id="returns-title" className="text-lg font-semibold">Devoluciones</h2>
              <Button variant="outline" disabled={!r.items.length} onClick={() => exportCsv(`devoluciones-proveedor-${from}-a-${to}.csv`, [
                ["N°", "Fecha", "Local", "Proveedor", "RUT", "Factura", "Nota de crédito", "Motivo", "Neto", "IVA", "Total", "Descontado", "Usado en otras facturas", "A favor", "Registró", "Estado"],
                ...r.items.map((i) => [i.number, formatDateTime(i.createdAt), i.branchName, i.supplierName, i.supplierRut, i.invoiceNumber ?? "", i.creditNoteNumber ?? "", returnReasonLabel(i.reason),
                  i.subtotal, i.tax, i.total, i.appliedAmount, i.creditUsed, i.creditBalance, i.createdByName, i.voidedAt ? "Anulada" : "Vigente"]),
              ])}>Exportar CSV</Button>
            </div>
            <div className="md:border md:rounded-lg md:overflow-x-auto">
              <table className="table-cards w-full text-sm">
                <thead className="bg-muted"><tr>{["N°", "Fecha", "Proveedor", "Motivo", "Total", "Quedó", ""].map((h, i) => <th key={i} className={cn("p-3", i === 4 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
                <tbody>
                  {r.items.map((i) => (
                    <tr key={i.id} className={cn("border-t", i.voidedAt && "text-muted-foreground")}>
                      <td data-label="N°" className="p-3 tabular-nums font-medium">{i.number}</td>
                      <td data-label="Fecha" className="p-3 whitespace-nowrap tabular-nums">{formatDateTime(i.createdAt)}</td>
                      <td data-label="Proveedor" className="p-3">
                        <div className="min-w-0">
                          <span className="font-medium break-words">{i.supplierName}</span>
                          <span className="block text-xs text-muted-foreground">{i.invoiceNumber ? `Factura ${i.invoiceNumber}` : "Sin factura"}{i.creditNoteNumber ? ` · NC ${i.creditNoteNumber}` : ""}{scope === "all" ? ` · ${i.branchName}` : ""}</span>
                        </div>
                      </td>
                      <td data-label="Motivo" className="p-3">{returnReasonLabel(i.reason)}</td>
                      <td data-label="Total" className="p-3 text-right tabular-nums"><span className={cn(i.voidedAt && "line-through")}>{formatCurrency(i.total)}</span></td>
                      <td data-label="Quedó" className="p-3">{settlement(i)}</td>
                      <td data-label="" className="p-3 text-right"><Button size="sm" variant="outline" onClick={() => setViewing(i.id)}>Ver</Button></td>
                    </tr>
                  ))}
                  {!list.isFetching && !r.items.length && (
                    <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">No hay devoluciones en el período. Desde una factura (Compras → Facturas → «Devolver») o con «Nueva devolución».</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {creating && <NewReturnDialog branchId={selectedBranch.id} presetInvoiceId={presetInvoice} onClose={closeCreate}
        onDone={async (created) => { closeCreate(); await refresh(); setViewing(created.id); }} />}
      <ReturnDetailDialog id={viewing} onClose={() => setViewing(null)} onVoided={refresh} />
    </div>
  );
}

interface Line { variantId: string; label: string; sku: string; quantity: string; unitCost: string; max?: number; inStock?: number }

function NewReturnDialog({ branchId, presetInvoiceId, onClose, onDone }: { branchId: string; presetInvoiceId?: string; onClose: () => void; onDone: (r: SupplierReturn) => void }) {
  const [supplierId, setSupplierId] = useState("");
  const [invoiceId, setInvoiceId] = useState(presetInvoiceId ?? "");
  const [reason, setReason] = useState<SupplierReturnReason | null>(null);
  const [creditNote, setCreditNote] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: () => apiClient.getSuppliers() });
  const invoices = useQuery({
    queryKey: ["purchases", "for-return", branchId, supplierId],
    queryFn: () => apiClient.searchPurchases(branchId, { supplierId, sort: "date", limit: 40 }), enabled: !!supplierId,
  });
  const returnable = useQuery({ queryKey: ["supplier-returnable", invoiceId], queryFn: () => apiClient.getSupplierReturnable(invoiceId), enabled: !!invoiceId });
  const variants = useQuery({ queryKey: ["variants-all", branchId], queryFn: () => apiClient.getVariants(branchId), enabled: !invoiceId });
  const stock = useQuery({ queryKey: ["stock", branchId], queryFn: () => apiClient.getStock(branchId) });
  const stockMap = useMemo(() => new Map((stock.data ?? []).map((s) => [s.variantId, s.quantity])), [stock.data]);

  // Con factura: el proveedor sale de ella y las líneas son lo que se puede devolver (en 0 para elegir).
  useEffect(() => {
    const data = returnable.data;
    if (!data || data.purchaseInvoiceId !== invoiceId) return;
    setSupplierId(data.supplierId);
    setLines(data.lines.filter((l) => l.returnable > 0).map((l) => ({
      variantId: l.variantId, label: l.productName, sku: l.sku, quantity: "", unitCost: String(l.unitCost), max: l.returnable,
    })));
  }, [returnable.data, invoiceId]);

  const chooseSupplier = (id: string) => { setSupplierId(id); setInvoiceId(""); setLines([]); };
  const chooseInvoice = (id: string) => { setInvoiceId(id); setLines([]); };
  const addVariant = (v: VariantWithProduct, n: number) => setLines((prev) => {
    const i = prev.findIndex((l) => l.variantId === v.id);
    if (i >= 0) {
      const next = [...prev];
      const current = parseQty(next[i]!.quantity);
      next[i] = { ...next[i]!, quantity: String((Number.isFinite(current) ? current : 0) + n) };
      return next;
    }
    return [...prev, { variantId: v.id, label: productLabel(v), sku: v.sku, quantity: String(n), unitCost: v.lastPurchaseCost != null ? String(v.lastPurchaseCost) : "" }];
  });
  const patch = (id: string, p: Partial<Line>) => setLines((prev) => prev.map((l) => (l.variantId === id ? { ...l, ...p } : l)));

  const chosen = lines.map((l) => ({ ...l, q: parseQty(l.quantity), cost: parseNum(l.unitCost), have: stockMap.get(l.variantId) ?? 0 }))
    .filter((l) => !invoiceId || (Number.isFinite(l.q) && l.q > 0));
  const totals = returnTotals(chosen.map((l) => ({ quantity: l.q, unitCost: l.cost })));
  const pending = invoiceId ? returnable.data?.pending ?? 0 : 0;
  const applied = Math.min(totals.total, pending);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId) return toast.error("Elige el proveedor");
    if (!reason) return toast.error("Elige el motivo");
    if (!chosen.length) return toast.error(invoiceId ? "Indica cuánto se devuelve de algún producto" : "Agrega al menos un producto");
    const bad = chosen.find((l) => !Number.isFinite(l.q) || l.q <= 0);
    if (bad) return toast.error(`Revisa la cantidad de ${bad.label}`);
    const overMax = chosen.find((l) => l.max !== undefined && l.q > l.max + 0.0005);
    if (overMax) return toast.error(`De ${overMax.label} se pueden devolver hasta ${qty.format(overMax.max!)} de esa factura`);
    const overStock = chosen.find((l) => l.q > l.have);
    if (overStock) return toast.error(`De ${overStock.label} hay ${qty.format(overStock.have)} en el local`);
    const noCost = chosen.find((l) => !Number.isFinite(l.cost) || l.cost < 0);
    if (noCost) return toast.error(`Indica el costo neto de ${noCost.label}`);
    if (reason === "OTHER" && !notes.trim()) return toast.error("Explica el motivo en la nota");
    setBusy(true);
    try {
      const created = await apiClient.createSupplierReturn({
        branchId, supplierId, purchaseInvoiceId: invoiceId || undefined, reason,
        creditNoteNumber: creditNote.trim() || undefined, notes: notes.trim() || undefined,
        lines: chosen.map((l) => ({ variantId: l.variantId, quantity: l.q, unitCost: l.cost })),
      });
      toast.success(`Devolución N° ${created.number} registrada: ${created.appliedAmount > 0 ? `${formatCurrency(created.appliedAmount)} descontados de la factura` : `${formatCurrency(created.total)} a favor`}`);
      onDone(created);
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo registrar la devolución"));
    } finally {
      setBusy(false);
    }
  };

  const activeSuppliers = (suppliers.data ?? []).filter((s) => s.isActive !== false || s.id === supplierId);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Nueva devolución a proveedor</DialogTitle>
            <DialogDescription>La mercadería sale del stock. Si viene de una factura con saldo, su valor con IVA se descuenta de lo que se debe; si no, queda a favor.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="ret-supplier">Proveedor</Label>
              <select id="ret-supplier" className={selectClass} value={supplierId} disabled={!!presetInvoiceId} onChange={(e) => chooseSupplier(e.target.value)}>
                <option value="">Elige el proveedor</option>
                {activeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ret-invoice">Factura de origen</Label>
              <select id="ret-invoice" className={selectClass} value={invoiceId} disabled={!supplierId || !!presetInvoiceId} onChange={(e) => chooseInvoice(e.target.value)}>
                <option value="">Sin factura (queda a favor)</option>
                {presetInvoiceId && returnable.data && <option value={presetInvoiceId}>N° {returnable.data.invoiceNumber}</option>}
                {(invoices.data?.items ?? []).filter((i) => i.id !== presetInvoiceId).map((i) => (
                  <option key={i.id} value={i.id}>N° {i.invoiceNumber} · {i.invoiceDate.slice(0, 10).split("-").reverse().join("-")} · {formatCurrency(i.total)}{(i.pending ?? 0) > 0 ? ` · debe ${formatCurrency(i.pending ?? 0)}` : " · pagada"}</option>
                ))}
              </select>
            </div>
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium mb-1.5">Motivo</legend>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {REASON_KEYS.map((k) => (
                <button key={k} type="button" aria-pressed={reason === k} onClick={() => setReason(k)}
                  className={cn("rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", reason === k ? "border-primary bg-primary/10" : "hover:bg-muted/60")}>
                  <span className="block text-sm font-medium">{RETURN_REASONS[k].label}</span>
                  <span className="block text-xs text-muted-foreground">{RETURN_REASONS[k].hint}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label>Productos</Label>
            {invoiceId ? (
              returnable.isPending ? <p className="text-sm text-muted-foreground">Cargando la factura…</p>
                : returnable.isError ? <p role="alert" className="text-sm text-destructive">{returnable.error.message}</p>
                : !lines.length ? <p className="text-sm text-muted-foreground">De esta factura ya se devolvió todo.</p> : null
            ) : variants.isPending ? <p className="text-sm text-muted-foreground">Cargando productos…</p> : (
              <ProductPicker variants={variants.data ?? []} stock={stockMap} onPick={addVariant} placeholder="Escanea o busca el producto" />
            )}
            {lines.length > 0 && (
              <ul className="rounded-md border divide-y" aria-label="Productos a devolver">
                {lines.map((l) => {
                  const q = parseQty(l.quantity), cost = parseNum(l.unitCost), have = stockMap.get(l.variantId) ?? 0;
                  return (
                    <li key={l.variantId} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                      <div className="min-w-0 flex-1 basis-56">
                        <p className="font-medium break-words">{l.label}</p>
                        <p className="text-xs text-muted-foreground">
                          <span className="font-mono">{l.sku}</span> · stock {qty.format(have)}{l.max !== undefined ? ` · se pueden devolver ${qty.format(l.max)}` : ""}
                        </p>
                        {Number.isFinite(q) && q > have && <p className="text-xs text-destructive">Hay {qty.format(have)} en el local</p>}
                        {l.max !== undefined && Number.isFinite(q) && q > l.max && <p className="text-xs text-destructive">Máximo {qty.format(l.max)} de esta factura</p>}
                      </div>
                      <div className="flex items-end gap-2">
                        <label className="text-xs text-muted-foreground">Cantidad
                          <Input aria-label={`Cantidad de ${l.label}`} inputMode="decimal" className="w-20 tabular-nums text-right mt-0.5" value={l.quantity} placeholder="0" onChange={(e) => patch(l.variantId, { quantity: e.target.value })} />
                        </label>
                        <label className="text-xs text-muted-foreground">Costo neto
                          <Input aria-label={`Costo neto de ${l.label}`} inputMode="numeric" className="w-24 tabular-nums text-right mt-0.5" value={l.unitCost} onChange={(e) => patch(l.variantId, { unitCost: e.target.value })} />
                        </label>
                        <span className="w-24 pb-2 text-right text-sm tabular-nums">{Number.isFinite(q) && q > 0 && Number.isFinite(cost) ? formatCurrency(Math.round(q * cost)) : "–"}</span>
                        {!invoiceId && (
                          <Button type="button" variant="ghost" size="icon" aria-label={`Quitar ${l.label}`} onClick={() => setLines((prev) => prev.filter((x) => x.variantId !== l.variantId))}><X className="h-4 w-4" aria-hidden="true" /></Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="ret-nc">N° nota de crédito del proveedor (opcional)</Label>
              <Input id="ret-nc" maxLength={40} value={creditNote} onChange={(e) => setCreditNote(e.target.value)} placeholder="Si ya la mandó" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ret-notes">Nota{reason === "OTHER" ? "" : " (opcional)"}</Label>
              <Input id="ret-notes" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Qué falla, quién lo retiró…" />
            </div>
          </div>

          <div className="rounded-md bg-muted/60 p-3 text-sm space-y-1" aria-live="polite">
            <div className="flex justify-between gap-3"><span>Neto</span><span className="tabular-nums">{formatCurrency(totals.subtotal)}</span></div>
            <div className="flex justify-between gap-3"><span>IVA 19%</span><span className="tabular-nums">{formatCurrency(totals.tax)}</span></div>
            <div className="flex justify-between gap-3 font-semibold"><span>Total devuelto</span><span className="tabular-nums">{formatCurrency(totals.total)}</span></div>
            {totals.total > 0 && (
              <p className="text-xs text-muted-foreground pt-1">
                {invoiceId
                  ? applied > 0 ? `Se descuentan ${formatCurrency(applied)} de la factura (debe ${formatCurrency(pending)})${totals.total > applied ? ` y quedan ${formatCurrency(totals.total - applied)} a favor` : ""}.` : "La factura ya está pagada: todo queda a favor con el proveedor."
                  : "Sin factura: queda a favor con el proveedor."}
              </p>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy || !chosen.length}>{busy ? "Guardando…" : "Registrar devolución"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReturnDetailDialog({ id, onClose, onVoided }: { id: string | null; onClose: () => void; onVoided: () => void }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const detail = useQuery({ queryKey: ["supplier-return", id], queryFn: () => apiClient.getSupplierReturn(id!), enabled: !!id });
  const d = detail.data;
  useEffect(() => { setConfirming(false); }, [id]);
  const voidIt = async () => {
    if (!d) return;
    setBusy(true);
    try {
      await apiClient.voidSupplierReturn(d.id);
      const undone = [d.appliedAmount > 0 && "la factura recuperó su saldo", d.creditUses.length > 0 && "se deshicieron los pagos hechos con su saldo a favor"].filter(Boolean);
      toast.success(`Devolución N° ${d.number} anulada: el stock volvió${undone.length ? ` y ${undone.join(" y ")}` : ""}`);
      await qc.invalidateQueries({ queryKey: ["supplier-return", d.id] });
      onVoided();
      setConfirming(false);
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo anular"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Devolución N° {d?.number ?? "…"}</DialogTitle>
          <DialogDescription>{d ? `${d.supplierName} · ${formatDateTime(d.createdAt)} · ${d.branchName}` : "Cargando…"}</DialogDescription>
        </DialogHeader>
        {detail.isError && <p role="alert" className="text-destructive">{detail.error.message}</p>}
        {d && (
          <div className="space-y-3 text-sm">
            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
              <p><span className="text-muted-foreground">Motivo:</span> {returnReasonLabel(d.reason)}</p>
              <p><span className="text-muted-foreground">Factura:</span> {d.invoiceNumber ?? "Sin factura"}</p>
              <p><span className="text-muted-foreground">Nota de crédito:</span> {d.creditNoteNumber ?? "Pendiente"}</p>
              <p><span className="text-muted-foreground">Registró:</span> {d.createdByName}</p>
              {d.notes && <p className="sm:col-span-2 break-words"><span className="text-muted-foreground">Nota:</span> {d.notes}</p>}
            </div>
            <ul className="rounded-md border divide-y">
              {d.lines.map((l) => (
                <li key={l.id} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 p-2.5">
                  <span className="min-w-0 break-words">{l.productName} <span className="text-muted-foreground">× {qty.format(l.quantity)} a {formatCurrency(l.unitCost)}</span></span>
                  <span className="tabular-nums">{formatCurrency(l.subtotal)}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-0.5">
              <div className="flex justify-between"><span>Neto</span><span className="tabular-nums">{formatCurrency(d.subtotal)}</span></div>
              <div className="flex justify-between"><span>IVA</span><span className="tabular-nums">{formatCurrency(d.tax)}</span></div>
              <div className="flex justify-between font-semibold"><span>Total</span><span className="tabular-nums">{formatCurrency(d.total)}</span></div>
              <p className={cn("pt-1", d.voidedAt ? "font-medium text-destructive" : "text-muted-foreground")}>
                {d.voidedAt ? `Anulada${d.voidedByName ? ` por ${d.voidedByName}` : ""} el ${formatDateTime(d.voidedAt)}.` : `${settlement(d)}.`}
              </p>
            </div>
            {d.creditUses.length > 0 && (
              <div className="space-y-1">
                <p className="font-medium">Su saldo a favor pagó</p>
                <ul className="rounded-md border divide-y">
                  {d.creditUses.map((u) => (
                    <li key={u.paymentId} className="flex justify-between gap-3 p-2.5">
                      <span>Factura N° {u.invoiceNumber} <span className="text-muted-foreground">· {new Date(`${u.paidAt}T12:00:00`).toLocaleDateString("es-CL")}</span></span>
                      <span className="tabular-nums">{formatCurrency(u.amount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {confirming && !d.voidedAt && (
              <div role="alert" className="rounded-md border border-destructive/40 p-3 space-y-2">
                <p>
                  Las unidades vuelven al stock de {d.branchName}{d.appliedAmount > 0 ? ` y la factura ${d.invoiceNumber} vuelve a deber ${formatCurrency(d.appliedAmount)}` : ""}.
                  {d.creditUses.length > 0 && ` También se deshacen los pagos hechos con su saldo a favor: ${d.creditUses.map((u) => `la factura ${u.invoiceNumber} vuelve a deber ${formatCurrency(u.amount)}`).join(", ")}.`}
                  {" "}Úsalo solo si se registró por error o el proveedor no la aceptó.
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="destructive" onClick={voidIt} disabled={busy}>{busy ? "Anulando…" : "Sí, anular"}</Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirming(false)} disabled={busy}>No</Button>
                </div>
              </div>
            )}
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          {d && !d.voidedAt && !confirming && <Button variant="outline" onClick={() => setConfirming(true)}>Anular</Button>}
          {d && <Button variant="outline" asChild><Link to={`/devolucion-proveedor/${d.id}/imprimir`}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir guía</Link></Button>}
          <Button onClick={onClose}>Cerrar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
