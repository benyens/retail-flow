import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, ClipboardCheck, Trash2 } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { StockCount, StockCountLine } from "@/types";
import { formatCurrency, formatDateTime } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import ProductPicker from "@/components/ProductPicker";
import { cn } from "@/lib/utils";

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const signed = (n: number) => (n > 0 ? `+${qty.format(n)}` : qty.format(n));
const STATUS = {
  OPEN: { label: "Abierto", variant: "default" as const },
  APPLIED: { label: "Aplicado", variant: "secondary" as const },
  CANCELLED: { label: "Anulado", variant: "outline" as const },
};
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Toma de inventario: lista de conteos del local, o el conteo abierto si hay `:id`. */
export default function StockCountPage() {
  const { id } = useParams<{ id: string }>();
  return id ? <CountSheet id={id} /> : <CountList />;
}

function CountList() {
  const { selectedBranch } = useApp();
  const navigate = useNavigate();
  const counts = useQuery({
    queryKey: ["stock-counts", selectedBranch?.id],
    queryFn: () => apiClient.getStockCounts(selectedBranch!.id),
    enabled: !!selectedBranch,
  });
  const [creating, setCreating] = useState(false);
  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const open = counts.data?.find((c) => c.status === "OPEN");

  const start = async () => {
    setCreating(true);
    try {
      const created = await apiClient.createStockCount(selectedBranch.id);
      navigate(`/admin/inventario/${created.id}`);
    } catch (e) {
      toast.error(errorMessage(e, "No se pudo iniciar el conteo"));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="p-4 md:p-8 space-y-5 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><ClipboardCheck className="h-6 w-6" aria-hidden="true" />Toma de inventario</h1>
          <p className="text-muted-foreground">{selectedBranch.name}</p>
        </div>
        {open
          ? <Button asChild><Link to={`/admin/inventario/${open.id}`}>Seguir contando (N° {open.number})</Link></Button>
          : <Button onClick={start} disabled={creating || counts.isPending}>{creating ? "Creando…" : "Nuevo conteo"}</Button>}
      </div>
      <p className="text-sm text-muted-foreground">
        Escanea o busca cada producto y anota cuántos hay. Al aplicar, el stock de los productos contados queda igual a lo
        contado; los que no cuentes no cambian. Las ventas que ocurran mientras cuentas se respetan.
      </p>
      {counts.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      {counts.isError && <p role="alert" className="text-destructive">{counts.error.message}</p>}
      {counts.data?.length === 0 && <p className="text-sm text-muted-foreground py-4">Todavía no hay conteos en este local.</p>}
      <ul className="space-y-2">
        {counts.data?.map((c) => (
          <li key={c.id}>
            <Link to={`/admin/inventario/${c.id}`} className="block rounded-lg border bg-card p-3 hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">Conteo N° {c.number}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(c.createdAt)} · {c.createdByName} · {c.lineCount} productos
                    {c.closedAt && ` · ${c.status === "APPLIED" ? "aplicado" : "anulado"} ${formatDateTime(c.closedAt)}`}
                  </p>
                </div>
                <Badge variant={STATUS[c.status].variant}>{STATUS[c.status].label}</Badge>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CountSheet({ id }: { id: string }) {
  const qc = useQueryClient();
  const count = useQuery({ queryKey: ["stock-count", id], queryFn: () => apiClient.getStockCount(id) });
  const branchId = count.data?.branchId;
  // Todo el catálogo permitido en el local, no solo su surtido: al contar puede aparecer
  // un producto que el sistema daba por agotado o sin precio en este local.
  const variants = useQuery({
    queryKey: ["variants-branch", branchId],
    queryFn: () => apiClient.getVariants(branchId!),
    enabled: !!branchId && count.data?.status === "OPEN",
    select: (list) => list.filter((v) => v.isActive !== false && v.product?.isActive !== false),
  });
  const [reviewing, setReviewing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState(false);
  // Las respuestas del servidor pueden llegar desordenadas si se escanea rápido: se
  // encadenan para que el último estado mostrado sea el del último escaneo.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const setData = (data: StockCount) => qc.setQueryData(["stock-count", id], data);
  const enqueue = (op: () => Promise<StockCount>, fail: string) => {
    queue.current = queue.current.then(op).then(setData).catch((e) => toast.error(errorMessage(e, fail)));
  };

  const c = count.data;
  const changed = useMemo(() => (c?.lines ?? []).filter((l) => l.difference !== 0), [c]);
  const valued = changed.reduce((s, l) => s + (l.differenceValue ?? 0), 0);

  if (count.isPending) return <p role="status" className="p-8 text-muted-foreground">Cargando conteo…</p>;
  if (count.isError || !c) return <p role="alert" className="p-8 text-destructive">{count.error?.message ?? "No se encontró el conteo"}</p>;
  const editable = c.status === "OPEN";

  const apply = async () => {
    setBusy(true);
    try {
      await queue.current;
      const done = await apiClient.applyStockCount(id);
      setData(done);
      setReviewing(false);
      await qc.invalidateQueries({ queryKey: ["stock-counts"] });
      toast.success(`Conteo N° ${done.number} aplicado: ${changed.length} productos ajustados.`);
    } catch (e) {
      toast.error(errorMessage(e, "No se pudo aplicar el conteo"));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    try {
      setData(await apiClient.cancelStockCount(id));
      setCancelling(false);
      await qc.invalidateQueries({ queryKey: ["stock-counts"] });
      toast.success("Conteo anulado. El stock no cambió.");
    } catch (e) {
      toast.error(errorMessage(e, "No se pudo anular el conteo"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 md:p-8 space-y-5 max-w-3xl">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2"><Link to="/admin/inventario"><ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />Conteos</Link></Button>
        <div className="flex flex-wrap items-center justify-between gap-3 mt-1">
          <h1 className="text-2xl font-bold">Conteo N° {c.number}</h1>
          <Badge variant={STATUS[c.status].variant}>{STATUS[c.status].label}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">Iniciado {formatDateTime(c.createdAt)} por {c.createdByName}{c.closedAt && ` · ${c.status === "APPLIED" ? "aplicado" : "anulado"} ${formatDateTime(c.closedAt)}${c.closedByName ? ` por ${c.closedByName}` : ""}`}</p>
      </div>

      {editable && (
        <Card>
          <CardContent className="p-4">
            <ProductPicker autoFocus variants={variants.data ?? []}
              onPick={(v, n) => enqueue(() => apiClient.setStockCountLine(id, v.id, n, "add"), "No se pudo registrar el conteo")} />
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-3 gap-3 text-center">
        <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">Contados</p><p className="text-xl font-semibold tabular-nums">{c.lines.length}</p></CardContent></Card>
        <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">Con diferencia</p><p className="text-xl font-semibold tabular-nums">{changed.length}</p></CardContent></Card>
        <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">Valor diferencia</p><p className={cn("text-xl font-semibold tabular-nums", valued < 0 && "text-destructive")}>{formatCurrency(valued)}</p></CardContent></Card>
      </div>

      {c.lines.length === 0 ? (
        <p className="text-sm text-muted-foreground py-4">{editable ? "Escanea o busca el primer producto para empezar." : "Este conteo no tiene productos."}</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card" aria-label="Productos contados">
          {c.lines.map((l) => <CountRow key={l.variantId} line={l} editable={editable}
            onSet={(n) => enqueue(() => apiClient.setStockCountLine(id, l.variantId, n, "set"), "No se pudo guardar la cantidad")}
            onRemove={() => enqueue(() => apiClient.removeStockCountLine(id, l.variantId), "No se pudo quitar el producto")} />)}
        </ul>
      )}

      {editable && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setCancelling(true)}>Anular conteo</Button>
          <Button onClick={async () => { await queue.current; await count.refetch(); setReviewing(true); }} disabled={c.lines.length === 0}>Revisar y aplicar</Button>
        </div>
      )}

      <Dialog open={reviewing} onOpenChange={setReviewing}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Aplicar conteo N° {c.number}</DialogTitle>
            <DialogDescription>
              {changed.length === 0
                ? "Todo lo contado coincide con el sistema. Al aplicar se cierra el conteo sin cambios."
                : `Se ajustará el stock de ${changed.length} productos (valor ${formatCurrency(valued)} al último costo). No se puede deshacer.`}
            </DialogDescription>
          </DialogHeader>
          {changed.length > 0 && (
            <ul className="divide-y rounded-md border text-sm max-h-72 overflow-auto">
              {changed.map((l) => (
                <li key={l.variantId} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <span className="min-w-0 truncate">{l.name}</span>
                  <span className={cn("tabular-nums shrink-0 font-medium", l.difference < 0 ? "text-destructive" : "text-success")}>{signed(l.difference)}</span>
                </li>
              ))}
            </ul>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setReviewing(false)} disabled={busy}>Seguir contando</Button>
            <Button onClick={apply} disabled={busy}>{busy ? "Aplicando…" : "Aplicar ajuste"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={cancelling} onOpenChange={setCancelling}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Anular el conteo N° {c.number}?</DialogTitle>
            <DialogDescription>Se descarta lo contado y el stock no cambia.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setCancelling(false)} disabled={busy}>Volver</Button>
            <Button variant="destructive" onClick={cancel} disabled={busy}>{busy ? "Anulando…" : "Anular conteo"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CountRow({ line, editable, onSet, onRemove }: { line: StockCountLine; editable: boolean; onSet: (n: number) => void; onRemove: () => void }) {
  const [draft, setDraft] = useState(String(line.countedQuantity));
  useEffect(() => setDraft(String(line.countedQuantity)), [line.countedQuantity]);
  const commit = () => {
    const n = Number(draft.replace(",", "."));
    if (!Number.isFinite(n) || n < 0) { setDraft(String(line.countedQuantity)); return toast.error("La cantidad debe ser 0 o mayor"); }
    if (n !== line.countedQuantity) onSet(n);
  };
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{line.name}</p>
        <p className="text-xs text-muted-foreground tabular-nums">
          Sistema {qty.format(line.systemQuantity)} · diferencia{" "}
          <span className={cn("font-medium", line.difference < 0 ? "text-destructive" : line.difference > 0 ? "text-success" : "")}>{signed(line.difference)}</span>
        </p>
      </div>
      {editable ? (
        <>
          <Input aria-label={`Cantidad contada de ${line.name}`} inputMode="decimal" className="w-20 h-9 text-center tabular-nums"
            value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Quitar ${line.name} del conteo`} onClick={onRemove}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
        </>
      ) : (
        <span className="tabular-nums font-semibold">{qty.format(line.countedQuantity)}</span>
      )}
    </li>
  );
}
