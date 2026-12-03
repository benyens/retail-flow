import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, Minus, Plus, Trash2, Truck } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { StockTransfer, VariantWithProduct } from "@/types";
import { formatDateTime } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { selectClass } from "@/components/ui/data-tools";
import ProductPicker, { productLabel } from "@/components/ProductPicker";
import { cn } from "@/lib/utils";

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const STATUS = {
  IN_TRANSIT: { label: "En tránsito", className: "border-transparent bg-warning/10 text-warning hover:bg-warning/10" },
  RECEIVED: { label: "Recibido", className: "border-transparent bg-success/10 text-success hover:bg-success/10" },
  CANCELLED: { label: "Anulado", className: "border-transparent bg-muted text-muted-foreground hover:bg-muted" },
} as const;
type Tab = "incoming" | "outgoing" | "history";
type DraftLine = { variant: VariantWithProduct; quantity: number };

const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Traslados de stock entre locales: enviar, recibir (con faltantes) y anular. */
export default function TransfersPage() {
  const { selectedBranch } = useApp();
  const qc = useQueryClient();
  const branchId = selectedBranch?.id;
  const transfers = useQuery({
    queryKey: ["stock-transfers", branchId],
    queryFn: () => apiClient.getStockTransfers(branchId!),
    enabled: !!branchId,
  });
  const [tab, setTab] = useState<Tab>("incoming");
  const [creating, setCreating] = useState(false);
  const [receiving, setReceiving] = useState<StockTransfer | null>(null);
  const [cancelling, setCancelling] = useState<StockTransfer | null>(null);
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => {
    const list = transfers.data ?? [];
    return {
      incoming: list.filter((t) => t.status === "IN_TRANSIT" && t.toBranchId === branchId),
      outgoing: list.filter((t) => t.status === "IN_TRANSIT" && t.fromBranchId === branchId),
      history: list.filter((t) => t.status !== "IN_TRANSIT"),
    };
  }, [transfers.data, branchId]);

  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["stock-transfers"] }),
    qc.invalidateQueries({ queryKey: ["dashboard"] }),
  ]);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;

  const confirmCancel = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      await apiClient.cancelStockTransfer(cancelling.id);
      toast.success(`Traslado N° ${cancelling.number} anulado. El stock volvió a ${cancelling.fromBranchName}.`);
      setCancelling(null);
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e, "No se pudo anular el traslado"));
    } finally {
      setBusy(false);
    }
  };

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "incoming", label: "Por recibir", count: groups.incoming.length },
    { id: "outgoing", label: "Enviados", count: groups.outgoing.length },
    { id: "history", label: "Historial" },
  ];
  const shown = groups[tab];

  return (
    <div className="p-4 md:p-8 space-y-5 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Truck className="h-6 w-6" aria-hidden="true" />Traslados</h1>
          <p className="text-muted-foreground">{selectedBranch.name}</p>
        </div>
        <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4 mr-1" aria-hidden="true" />Nuevo traslado</Button>
      </div>

      <div role="tablist" aria-label="Traslados" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Button key={t.id} role="tab" aria-selected={tab === t.id} size="sm" variant={tab === t.id ? "default" : "outline"} onClick={() => setTab(t.id)}>
            {t.label}{t.count !== undefined && <span className="ml-1.5 tabular-nums">({t.count})</span>}
          </Button>
        ))}
      </div>

      {transfers.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      {transfers.isError && <p role="alert" className="text-destructive">{transfers.error.message}</p>}
      {!transfers.isPending && shown.length === 0 && (
        <p className="text-sm text-muted-foreground py-6">
          {tab === "incoming" ? "No hay traslados por recibir en este local." : tab === "outgoing" ? "No hay traslados enviados en tránsito." : "Todavía no hay traslados terminados."}
        </p>
      )}

      <ul className="space-y-3">
        {shown.map((t) => {
          const units = t.lines.reduce((n, l) => n + l.quantity, 0);
          const shortage = t.status === "RECEIVED" && t.lines.some((l) => (l.receivedQuantity ?? 0) < l.quantity);
          return (
            <li key={t.id}>
              <Card>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold flex flex-wrap items-center gap-x-2">
                        N° {t.number}
                        <span className="font-normal inline-flex items-center gap-1">{t.fromBranchName}<ArrowRight className="h-4 w-4" aria-label="hacia" />{t.toBranchName}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Enviado {formatDateTime(t.createdAt)} por {t.createdByName}
                        {t.closedAt && ` · ${t.status === "RECEIVED" ? "recibido" : "anulado"} ${formatDateTime(t.closedAt)}${t.closedByName ? ` por ${t.closedByName}` : ""}`}
                      </p>
                      {t.notes && <p className="text-sm mt-1">{t.notes}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      {shortage && <Badge variant="destructive">Con faltantes</Badge>}
                      <Badge className={STATUS[t.status].className} variant={t.status === "CANCELLED" ? "secondary" : "default"}>{STATUS[t.status].label}</Badge>
                    </div>
                  </div>
                  <ul className="text-sm divide-y rounded-md border">
                    {t.lines.map((l) => (
                      <li key={l.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <span className="min-w-0 truncate">{l.name}</span>
                        <span className="tabular-nums shrink-0">
                          {qty.format(l.quantity)}
                          {l.receivedQuantity != null && l.receivedQuantity !== l.quantity && (
                            <span className="text-destructive"> · llegaron {qty.format(l.receivedQuantity)}</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground tabular-nums">{t.lines.length} productos · {qty.format(units)} unidades</span>
                    <div className="flex gap-2">
                      {t.status === "IN_TRANSIT" && t.toBranchId === branchId && (
                        <Button size="sm" onClick={() => setReceiving(t)}>Recibir</Button>
                      )}
                      {t.status === "IN_TRANSIT" && t.fromBranchId === branchId && (
                        <Button size="sm" variant="outline" onClick={() => setCancelling(t)}>Anular</Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>

      <NewTransferDialog open={creating} onOpenChange={setCreating} fromBranchId={selectedBranch.id} fromBranchName={selectedBranch.name}
        onCreated={async (t) => { setCreating(false); setTab("outgoing"); await refresh(); toast.success(`Traslado N° ${t.number} enviado a ${t.toBranchName}. Queda en tránsito hasta que lo reciban.`); }} />
      <ReceiveDialog transfer={receiving} onOpenChange={(o) => !o && setReceiving(null)}
        onReceived={async (t) => { setReceiving(null); await refresh(); toast.success(`Traslado N° ${t.number} recibido. El stock ya está en ${t.toBranchName}.`); }} />

      <Dialog open={!!cancelling} onOpenChange={(o) => !o && setCancelling(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Anular el traslado N° {cancelling?.number}?</DialogTitle>
            <DialogDescription>Los productos vuelven al stock de {cancelling?.fromBranchName}. No se puede deshacer.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setCancelling(null)} disabled={busy}>Volver</Button>
            <Button variant="destructive" onClick={confirmCancel} disabled={busy}>{busy ? "Anulando…" : "Anular traslado"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NewTransferDialog({ open, onOpenChange, fromBranchId, fromBranchName, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; fromBranchId: string; fromBranchName: string;
  onCreated: (t: StockTransfer) => void;
}) {
  const destinations = useQuery({ queryKey: ["transfer-destinations"], queryFn: () => apiClient.getTransferDestinations(), enabled: open });
  const variants = useQuery({ queryKey: ["variants-assortment", fromBranchId], queryFn: () => apiClient.getVariants(fromBranchId, { assortment: true }), enabled: open });
  const stock = useQuery({ queryKey: ["stock", fromBranchId], queryFn: () => apiClient.getStock(fromBranchId), enabled: open });
  const stockMap = useMemo(() => new Map((stock.data ?? []).map((s) => [s.variantId, s.quantity])), [stock.data]);
  const [toBranchId, setToBranchId] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const available = (variantId: string) => stockMap.get(variantId) ?? 0;

  const reset = () => { setToBranchId(""); setNotes(""); setLines([]); };
  const add = (variant: VariantWithProduct, quantity: number) => {
    setLines((prev) => {
      const existing = prev.find((l) => l.variant.id === variant.id);
      const next = (existing?.quantity ?? 0) + quantity;
      if (next > available(variant.id)) {
        toast.error(`Solo hay ${qty.format(available(variant.id))} de ${productLabel(variant)} en ${fromBranchName}`);
        return prev;
      }
      return existing ? prev.map((l) => (l.variant.id === variant.id ? { ...l, quantity: next } : l)) : [{ variant, quantity }, ...prev];
    });
  };
  const setQty = (id: string, value: number) =>
    setLines((prev) => prev.map((l) => (l.variant.id === id ? { ...l, quantity: Math.max(0, Math.min(value, available(id))) } : l)));

  const submit = async () => {
    if (!toBranchId) return toast.error("Elige el local de destino");
    const valid = lines.filter((l) => l.quantity > 0);
    if (!valid.length) return toast.error("Agrega al menos un producto");
    setSaving(true);
    try {
      const created = await apiClient.createStockTransfer({
        fromBranchId, toBranchId, notes: notes.trim() || undefined,
        lines: valid.map((l) => ({ variantId: l.variant.id, quantity: l.quantity })),
      });
      reset();
      onCreated(created);
    } catch (e) {
      toast.error(errorMessage(e, "No se pudo crear el traslado"));
    } finally {
      setSaving(false);
    }
  };

  const options = (destinations.data ?? []).filter((d) => d.id !== fromBranchId);
  const units = lines.reduce((n, l) => n + l.quantity, 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nuevo traslado</DialogTitle>
          <DialogDescription>Sale ahora del stock de {fromBranchName} y entra al destino cuando allá confirmen la recepción.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="tr-to">Enviar a</Label>
            <select id="tr-to" className={selectClass} value={toBranchId} onChange={(e) => setToBranchId(e.target.value)}>
              <option value="">Elige un local…</option>
              {options.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <ProductPicker variants={(variants.data ?? []).filter((v) => available(v.id) > 0)} stock={stockMap} onPick={add} />
          {lines.length > 0 && (
            <ul className="divide-y rounded-md border" aria-label="Productos del traslado">
              {lines.map((l) => (
                <li key={l.variant.id} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{productLabel(l.variant)}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">Disponible {qty.format(available(l.variant.id))}</p>
                  </div>
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label={`Una unidad menos de ${productLabel(l.variant)}`} onClick={() => setQty(l.variant.id, l.quantity - 1)}><Minus className="h-4 w-4" aria-hidden="true" /></Button>
                  <Input aria-label={`Cantidad de ${productLabel(l.variant)}`} inputMode="decimal" className="w-20 h-9 text-center tabular-nums"
                    value={l.quantity} onChange={(e) => setQty(l.variant.id, Number(e.target.value.replace(",", ".")) || 0)} />
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label={`Una unidad más de ${productLabel(l.variant)}`} onClick={() => setQty(l.variant.id, l.quantity + 1)}><Plus className="h-4 w-4" aria-hidden="true" /></Button>
                  <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={`Quitar ${productLabel(l.variant)}`} onClick={() => setLines((p) => p.filter((x) => x.variant.id !== l.variant.id))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                </li>
              ))}
            </ul>
          )}
          <div className="space-y-1">
            <Label htmlFor="tr-notes">Nota (opcional)</Label>
            <Input id="tr-notes" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ej: lo lleva Juan en la camioneta" />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-0 sm:items-center">
          <span className={cn("text-sm text-muted-foreground tabular-nums sm:mr-auto", !lines.length && "invisible")}>{lines.length} productos · {qty.format(units)} unidades</span>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancelar</Button>
          <Button onClick={submit} disabled={saving}>{saving ? "Enviando…" : "Enviar traslado"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiveDialog({ transfer, onOpenChange, onReceived }: {
  transfer: StockTransfer | null; onOpenChange: (o: boolean) => void; onReceived: (t: StockTransfer) => void;
}) {
  const [received, setReceived] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const value = (lineId: string, sent: number) => received[lineId] ?? String(sent);

  const submit = async () => {
    if (!transfer) return;
    const lines = transfer.lines.map((l) => ({ lineId: l.id, receivedQuantity: Number(value(l.id, l.quantity).replace(",", ".")) }));
    const bad = lines.find((l, i) => !Number.isFinite(l.receivedQuantity) || l.receivedQuantity < 0 || l.receivedQuantity > transfer.lines[i]!.quantity);
    if (bad) return toast.error("Cada cantidad recibida debe estar entre 0 y lo enviado");
    setSaving(true);
    try {
      const done = await apiClient.receiveStockTransfer(transfer.id, lines);
      setReceived({});
      onReceived(done);
    } catch (e) {
      toast.error(errorMessage(e, "No se pudo recibir el traslado"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!transfer} onOpenChange={(o) => { if (!o) setReceived({}); onOpenChange(o); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Recibir traslado N° {transfer?.number}</DialogTitle>
          <DialogDescription>Desde {transfer?.fromBranchName}. Si llegó menos de algo, corrige la cantidad: la diferencia queda registrada como faltante.</DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-md border">
          {transfer?.lines.map((l) => (
            <li key={l.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{l.name}</p>
                <p className="text-xs text-muted-foreground tabular-nums">Enviados {qty.format(l.quantity)}</p>
              </div>
              <Label className="sr-only" htmlFor={`rcv-${l.id}`}>Recibidos de {l.name}</Label>
              <Input id={`rcv-${l.id}`} inputMode="decimal" className="w-24 h-9 text-center tabular-nums"
                value={value(l.id, l.quantity)} onChange={(e) => setReceived((p) => ({ ...p, [l.id]: e.target.value }))} />
            </li>
          ))}
        </ul>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancelar</Button>
          <Button onClick={submit} disabled={saving}>{saving ? "Recibiendo…" : "Confirmar recepción"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
