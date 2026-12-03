import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Hourglass } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { StockLot, StockLotStatus, VariantWithProduct } from "@/types";
import { formatCurrency } from "@/utils/format";
import ProductPicker, { productLabel } from "@/components/ProductPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, exportCsv, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-CL");
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const parseQty = (v: string) => (v.trim() ? Number(v.replace(",", ".")) : NaN);
const SHOW: Record<StockLotStatus, string> = {
  review: "Por revisar",
  expired: "Solo vencidos",
  open: "Todos con stock",
  all: "Todos (también los vendidos)",
};

function dueText(daysLeft: number) {
  if (daysLeft < 0) return `Vencido hace ${-daysLeft} ${daysLeft === -1 ? "día" : "días"}`;
  if (daysLeft === 0) return "Vence hoy";
  return `En ${daysLeft} ${daysLeft === 1 ? "día" : "días"}`;
}
const dueTone = (daysLeft: number) => (daysLeft < 0 ? "text-destructive" : daysLeft <= 7 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground");

/** Lotes con vencimiento: lo que vence pronto y lo que hay que sacar de la repisa. */
export default function ExpiryPage() {
  const { selectedBranch, branches } = useApp();
  const qc = useQueryClient();
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const [show, setShow] = useState<StockLotStatus>("review");
  const [days, setDays] = useState(15);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [writingOff, setWritingOff] = useState<StockLot | null>(null);
  const [adjusting, setAdjusting] = useState<StockLot | null>(null);
  const [dismissing, setDismissing] = useState<StockLot | null>(null);
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;
  const lots = useQuery({
    queryKey: ["stock-lots", branchId ?? "all", show, days],
    queryFn: () => apiClient.getStockLots({ branchId, status: show, days }),
    enabled: scope === "all" || !!selectedBranch, placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (lots.data ?? []).filter((l) => !q || l.name.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q) || (l.barcode ?? "").includes(q));
  }, [lots.data, query]);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const live = rows.filter((l) => l.estimatedRemaining > 0);
  const expired = live.filter((l) => l.daysLeft < 0);
  const soon = live.filter((l) => l.daysLeft >= 0 && l.daysLeft <= 7);
  const value = (list: StockLot[]) => list.reduce((s, l) => s + (l.valueAtRisk ?? 0), 0);
  const refresh = () => Promise.all(["stock-lots", "dashboard", "stock"].map((k) => qc.invalidateQueries({ queryKey: [k] })));

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Hourglass className="h-6 w-6" aria-hidden="true" />Vencimientos</h1>
        <p className="text-muted-foreground">{scope === "all" ? "Todos tus locales" : selectedBranch.name} · fechas anotadas al ingresar facturas o a mano</p>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Card className={cn(expired.length > 0 && "border-destructive/50")}><CardContent className="pt-5">
          <p className="text-sm text-muted-foreground">Vencidos con stock ({expired.length})</p>
          <p className={cn("text-2xl font-semibold tabular-nums mt-1", expired.length > 0 && "text-destructive")}>{formatCurrency(value(expired))}</p>
          <p className="text-xs text-muted-foreground mt-1">A costo. Revisa la repisa y dalos de baja.</p>
        </CardContent></Card>
        <Card><CardContent className="pt-5">
          <p className="text-sm text-muted-foreground">Vencen en 7 días ({soon.length})</p>
          <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(value(soon))}</p>
          <p className="text-xs text-muted-foreground mt-1">Ponlos adelante o en oferta.</p>
        </CardContent></Card>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {branches.length > 1 && (
          <Filter label="Locales">
            <select className={cn(selectClass, "w-48")} value={scope} onChange={(e) => setScope(e.target.value as "branch" | "all")}>
              <option value="branch">{selectedBranch.name}</option>
              <option value="all">Todos mis locales</option>
            </select>
          </Filter>
        )}
        <Filter label="Mostrar">
          <select className={cn(selectClass, "w-56")} value={show} onChange={(e) => setShow(e.target.value as StockLotStatus)}>
            {(Object.keys(SHOW) as StockLotStatus[]).map((s) => <option key={s} value={s}>{SHOW[s]}</option>)}
          </select>
        </Filter>
        {show === "review" && (
          <Filter label="Vencen en">
            <select className={cn(selectClass, "w-32")} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[7, 15, 30, 60, 90].map((d) => <option key={d} value={d}>{d} días</option>)}
            </select>
          </Filter>
        )}
        <Filter label="Buscar"><Input type="search" className="w-56" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nombre, SKU o código" /></Filter>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setAdding(true)}>Anotar vencimiento</Button>
          <Button variant="outline" disabled={!rows.length} onClick={() => exportCsv("vencimientos.csv", [
            ["Producto", "SKU", "Local", "Vence", "Días", "Quedan aprox.", "Del lote", "Stock", "Valor a costo", "Origen"],
            ...rows.map((l) => [l.name, l.sku, l.branchName, l.expiryDate, l.daysLeft, l.estimatedRemaining, l.quantity, l.stock, l.valueAtRisk ?? "",
              l.source === "PURCHASE" ? `Factura ${l.invoiceNumber ?? ""} ${l.supplierName ?? ""}`.trim() : "Anotado a mano"]),
          ])}>Exportar CSV</Button>
        </div>
      </div>

      {lots.isError && <p role="alert" className="text-destructive">{lots.error.message} <Button variant="outline" size="sm" onClick={() => lots.refetch()}>Reintentar</Button></p>}
      {lots.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      <div className="md:border md:rounded-lg md:overflow-x-auto">
        <table className="table-cards w-full text-sm">
          <thead className="bg-muted"><tr>{["Producto", "Vence", "Quedan aprox.", "Valor", ""].map((h, i) => <th key={i} className={cn("p-3", i === 2 || i === 3 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id} className="border-t">
                <td data-label="Producto" className="p-3">
                  <div className="min-w-0">
                    <span className="font-medium break-words">{l.name}</span>
                    <span className="block text-xs text-muted-foreground font-mono break-all">{l.sku}</span>
                    <span className="block text-xs text-muted-foreground">
                      {scope === "all" ? `${l.branchName} · ` : ""}
                      {l.source === "PURCHASE" ? `Factura N° ${l.invoiceNumber ?? "–"}${l.supplierName ? ` · ${l.supplierName}` : ""}` : "Anotado a mano"}
                    </span>
                    {l.notes && <span className="block text-xs text-muted-foreground break-words">{l.notes}</span>}
                  </div>
                </td>
                <td data-label="Vence" className="p-3">
                  <div>
                    <span className="whitespace-nowrap">{fmtDay(l.expiryDate)}</span>
                    <span className={cn("block text-xs font-medium", dueTone(l.daysLeft))}>{dueText(l.daysLeft)}</span>
                  </div>
                </td>
                <td data-label="Quedan aprox." className="p-3 text-right">
                  <div>
                    <span className={cn("tabular-nums font-medium", l.estimatedRemaining <= 0 && "text-muted-foreground")}>{l.estimatedRemaining > 0 ? qty.format(l.estimatedRemaining) : "Vendido"}</span>
                    <span className="block text-xs text-muted-foreground">de {qty.format(l.quantity)} · stock {qty.format(l.stock)}</span>
                  </div>
                </td>
                <td data-label="Valor" className="p-3 text-right tabular-nums">{l.valueAtRisk !== undefined ? formatCurrency(l.valueAtRisk) : "–"}</td>
                <td data-label="" className="p-3 text-right">
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant={l.daysLeft < 0 ? "default" : "outline"} disabled={l.stock <= 0} onClick={() => setWritingOff(l)}>Dar de baja</Button>
                    <Button size="sm" variant="outline" onClick={() => setAdjusting(l)}>Ajustar</Button>
                    <Button size="sm" variant="ghost" onClick={() => setDismissing(l)}>Quitar aviso</Button>
                  </div>
                </td>
              </tr>
            ))}
            {!lots.isPending && !rows.length && (
              <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">
                {query ? "Nada coincide con la búsqueda." : show === "review"
                  ? `Nada vencido ni por vencer en ${days} días. Las fechas se anotan al ingresar una factura (columna «Vence») o con «Anotar vencimiento».`
                  : "No hay lotes con vencimiento para mostrar."}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        «Quedan aprox.» se calcula con el stock del local, suponiendo que lo que entró primero se vendió primero. Si al revisar la repisa hay otra cantidad, usa «Ajustar»; si ya no quedan de esa fecha, «Quitar aviso».
      </p>

      <AddLotDialog open={adding} branchId={selectedBranch.id} onClose={() => setAdding(false)} onDone={async () => { setAdding(false); await refresh(); }} />
      <WriteOffDialog lot={writingOff} onClose={() => setWritingOff(null)} onDone={async () => { setWritingOff(null); await refresh(); }} />
      <AdjustDialog lot={adjusting} onClose={() => setAdjusting(null)} onDone={async () => { setAdjusting(null); await refresh(); }} />
      <DismissDialog lot={dismissing} onClose={() => setDismissing(null)} onDone={async () => { setDismissing(null); await refresh(); }} />
    </div>
  );
}

function AddLotDialog({ open, branchId, onClose, onDone }: { open: boolean; branchId: string; onClose: () => void; onDone: () => void }) {
  const { branches } = useApp();
  const [branch, setBranch] = useState(branchId);
  const [variant, setVariant] = useState<VariantWithProduct | null>(null);
  const [quantity, setQuantity] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const variants = useQuery({ queryKey: ["variants-assortment", branch], queryFn: () => apiClient.getVariants(branch, { assortment: true }), enabled: open });
  const stock = useQuery({ queryKey: ["stock", branch], queryFn: () => apiClient.getStock(branch), enabled: open });
  const stockMap = useMemo(() => new Map((stock.data ?? []).map((s) => [s.variantId, s.quantity])), [stock.data]);
  useEffect(() => {
    if (!open) return;
    setBranch(branchId); setVariant(null); setQuantity(""); setExpiryDate(""); setNotes("");
  }, [open, branchId]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = parseQty(quantity);
    if (!variant) return toast.error("Elige el producto");
    if (!Number.isFinite(q) || q <= 0) return toast.error("Ingresa cuántas unidades vencen en esa fecha");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return toast.error("Elige la fecha de vencimiento");
    setBusy(true);
    try {
      await apiClient.createStockLot({ branchId: branch, variantId: variant.id, expiryDate, quantity: q, notes: notes.trim() || undefined });
      toast.success(`Anotado: ${productLabel(variant)} vence el ${fmtDay(expiryDate)}`);
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo anotar el vencimiento"));
    } finally {
      setBusy(false);
    }
  };
  const inStock = variant ? stockMap.get(variant.id) ?? 0 : 0;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Anotar vencimiento</DialogTitle>
            <DialogDescription>Para productos que ya están en la repisa. Lo que llega con factura se anota al ingresarla.</DialogDescription>
          </DialogHeader>
          {branches.length > 1 && (
            <div className="space-y-1">
              <Label htmlFor="lot-branch">Local</Label>
              <select id="lot-branch" className={selectClass} value={branch} onChange={(e) => { setBranch(e.target.value); setVariant(null); }}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          )}
          {variant ? (
            <div className="flex items-center justify-between gap-3 rounded-md border p-3">
              <div className="min-w-0">
                <p className="font-medium truncate">{productLabel(variant)}</p>
                <p className="text-xs text-muted-foreground">{variant.sku} · stock {qty.format(inStock)}</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => setVariant(null)}>Cambiar</Button>
            </div>
          ) : (
            <div className="space-y-1">
              <Label>Producto</Label>
              {variants.isPending ? <p className="text-sm text-muted-foreground">Cargando productos…</p> : (
                <ProductPicker variants={variants.data ?? []} stock={stockMap} onPick={(v, n) => { setVariant(v); if (n > 1) setQuantity(String(n)); }} placeholder="Escanea o busca el producto" />
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="lot-date">Vence el</Label>
              <Input id="lot-date" type="date" className="min-w-0" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="lot-qty">Unidades con esa fecha</Label>
              <Input id="lot-qty" inputMode="decimal" className="tabular-nums" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </div>
          </div>
          {expiryDate && expiryDate < localDay() && <p className="text-xs text-amber-700 dark:text-amber-400">Esa fecha ya pasó: aparecerá como vencido para darlo de baja.</p>}
          {variant && Number.isFinite(parseQty(quantity)) && parseQty(quantity) > inStock && (
            <p className="text-xs text-amber-700 dark:text-amber-400">Es más que el stock del sistema ({qty.format(inStock)}): el aviso mostrará como máximo el stock.</p>
          )}
          <div className="space-y-1">
            <Label htmlFor="lot-notes">Nota</Label>
            <Input id="lot-notes" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Repisa, bodega…" />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Anotar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function WriteOffDialog({ lot, onClose, onDone }: { lot: StockLot | null; onClose: () => void; onDone: () => void }) {
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!lot) return;
    setQuantity(String(Math.min(lot.estimatedRemaining > 0 ? lot.estimatedRemaining : lot.quantity, lot.stock)));
    setNotes(lot.daysLeft < 0 ? "Vencido" : "");
  }, [lot]);
  const max = lot ? Math.min(lot.quantity, lot.stock) : 0;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lot) return;
    const q = parseQty(quantity);
    if (!Number.isFinite(q) || q <= 0) return toast.error("Ingresa cuántas unidades sacas");
    if (q > max) return toast.error(`Como máximo ${qty.format(max)}`);
    setBusy(true);
    try {
      const res = await apiClient.writeOffStockLot(lot.id, { quantity: q, notes: notes.trim() || undefined });
      toast.success(`Se dieron de baja ${qty.format(q)}. Stock: ${qty.format(res.stock)}`);
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo dar de baja"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!lot} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Dar de baja</DialogTitle>
            <DialogDescription>{lot ? `${lot.name} · vence el ${fmtDay(lot.expiryDate)} · ${lot.branchName}` : ""}</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">Saca las unidades del stock del local como merma (queda como ajuste de inventario y en la auditoría).</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="wo-qty">Unidades</Label>
              <Input id="wo-qty" inputMode="decimal" className="tabular-nums" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              <p className="text-xs text-muted-foreground">Máximo {qty.format(max)}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="wo-notes">Motivo</Label>
              <Input id="wo-notes" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Vencido, dañado…" />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" variant="destructive" disabled={busy}>{busy ? "Guardando…" : "Dar de baja"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AdjustDialog({ lot, onClose, onDone }: { lot: StockLot | null; onClose: () => void; onDone: () => void }) {
  const [quantity, setQuantity] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!lot) return;
    setQuantity(String(lot.estimatedRemaining)); setExpiryDate(lot.expiryDate);
  }, [lot]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lot) return;
    const q = parseQty(quantity);
    if (!Number.isFinite(q) || q < 0) return toast.error("Ingresa cuántas quedan (0 si no queda ninguna)");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return toast.error("Elige la fecha de vencimiento");
    setBusy(true);
    try {
      const res = await apiClient.updateStockLot(lot.id, { quantity: q, ...(expiryDate !== lot.expiryDate ? { expiryDate } : {}) });
      toast.success(res.closed ? "Lote cerrado: ya no avisa" : "Lote actualizado");
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo actualizar el lote"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!lot} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Ajustar lote</DialogTitle>
            <DialogDescription>{lot ? `${lot.name} · ${lot.branchName}` : ""}</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">Corrige el aviso según lo que ves en la repisa. No cambia el stock: para sacar productos vencidos usa «Dar de baja».</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="adj-qty">Quedan de esta fecha</Label>
              <Input id="adj-qty" inputMode="decimal" className="tabular-nums" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adj-date">Vence el</Label>
              <Input id="adj-date" type="date" className="min-w-0" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DismissDialog({ lot, onClose, onDone }: { lot: StockLot | null; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const dismiss = async () => {
    if (!lot) return;
    setBusy(true);
    try {
      await apiClient.closeStockLot(lot.id);
      toast.success("Aviso quitado");
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo quitar el aviso"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!lot} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>¿Quitar el aviso?</DialogTitle>
          <DialogDescription>{lot ? `${lot.name} · vence el ${fmtDay(lot.expiryDate)}` : ""}. Úsalo cuando ya no queden unidades de esa fecha. No cambia el stock.</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button onClick={dismiss} disabled={busy}>{busy ? "Quitando…" : "Quitar aviso"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
