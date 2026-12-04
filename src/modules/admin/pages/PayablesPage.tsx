import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Receipt } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { Payable, SupplierPaymentMethod } from "@/types";
import { formatCurrency, getPaymentMethodLabel } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, exportCsv, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

type Show = "pending" | "overdue" | "all";
const METHODS: SupplierPaymentMethod[] = ["TRANSFER", "CASH", "CHECK", "CARD", "OTHER"];
const fmtDay = (d?: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("es-CL") : "–");
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Facturas de compra con saldo: qué se le debe a cada proveedor y cuándo vence. */
export default function PayablesPage() {
  const { selectedBranch, branches, currentSession, selectedCashRegister, auth } = useApp();
  const qc = useQueryClient();
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const [show, setShow] = useState<Show>("pending");
  const [supplierId, setSupplierId] = useState("");
  const [paying, setPaying] = useState<Payable | null>(null);
  const [history, setHistory] = useState<Payable | null>(null);
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;
  const payables = useQuery({
    queryKey: ["payables", branchId ?? "all", show],
    queryFn: () => apiClient.getPayables({ branchId, status: show }),
    enabled: scope === "all" || !!selectedBranch,
  });
  const rows = useMemo(() => (payables.data ?? []).filter((r) => !supplierId || r.supplierId === supplierId), [payables.data, supplierId]);
  const suppliers = useMemo(() => {
    const map = new Map<string, { name: string; pending: number }>();
    for (const r of payables.data ?? []) {
      const s = map.get(r.supplierId) ?? { name: r.supplierName, pending: 0 };
      s.pending += r.pending;
      map.set(r.supplierId, s);
    }
    return [...map.entries()].sort((a, b) => b[1].pending - a[1].pending);
  }, [payables.data]);
  useEffect(() => { if (supplierId && !suppliers.some(([id]) => id === supplierId)) setSupplierId(""); }, [suppliers, supplierId]);
  // Saldo a favor por devoluciones (de todos los locales del usuario: así lo usa el servidor al pagar).
  const credits = useQuery({ queryKey: ["supplier-credits"], queryFn: () => apiClient.getSupplierCredits() });
  const creditBySupplier = useMemo(() => new Map((credits.data ?? []).map((c) => [c.supplierId, c.available])), [credits.data]);
  const creditTotal = (credits.data ?? []).reduce((t, c) => t + c.available, 0);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const pending = rows.reduce((s, r) => s + r.pending, 0);
  const overdue = rows.filter((r) => r.daysOverdue > 0);
  const soon = rows.filter((r) => r.daysToDue != null && r.daysToDue <= 7);
  const refresh = () => Promise.all(["payables", "dashboard", "supplier-credits", "supplier-returns", "supplier-return"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  // Pagar en efectivo desde la caja: solo con la caja propia abierta.
  const ownSession = (branch: string) =>
    currentSession && currentSession.status === "OPEN" && currentSession.userId === auth.user?.id && selectedCashRegister?.branchId === branch ? currentSession.id : undefined;

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Receipt className="h-6 w-6" aria-hidden="true" />Cuentas por pagar</h1>
        <p className="text-muted-foreground">{scope === "all" ? "Todos tus locales" : selectedBranch.name} · facturas de compra registradas a crédito</p>
      </header>

      <div className={cn("grid grid-cols-1 gap-3", creditTotal > 0 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3")}>
        <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Por pagar</p><p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(pending)}</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Vencido ({overdue.length})</p><p className={cn("text-2xl font-semibold tabular-nums mt-1", overdue.length > 0 && "text-destructive")}>{formatCurrency(overdue.reduce((s, r) => s + r.pending, 0))}</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Vence en 7 días ({soon.length})</p><p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(soon.reduce((s, r) => s + r.pending, 0))}</p></CardContent></Card>
        {creditTotal > 0 && (
          <Card><CardContent className="pt-5">
            <p className="text-sm text-muted-foreground">Saldo a favor</p>
            <p className="text-2xl font-semibold tabular-nums mt-1 text-success">{formatCurrency(creditTotal)}</p>
            <p className="text-xs text-muted-foreground mt-1">de <Link to="/admin/devoluciones-proveedor" className="underline underline-offset-2">devoluciones</Link>; se usa al pagar</p>
          </CardContent></Card>
        )}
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
          <select className={cn(selectClass, "w-40")} value={show} onChange={(e) => setShow(e.target.value as Show)}>
            <option value="pending">Por pagar</option>
            <option value="overdue">Vencidas</option>
            <option value="all">Todas</option>
          </select>
        </Filter>
        <Filter label="Proveedor">
          <select className={cn(selectClass, "w-56")} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Todos</option>
            {suppliers.map(([id, s]) => <option key={id} value={id}>{s.name} · {formatCurrency(s.pending)}</option>)}
          </select>
        </Filter>
        <Button variant="outline" disabled={!rows.length} onClick={() => exportCsv("cuentas-por-pagar.csv", [
          ["Proveedor", "Local", "Factura", "Fecha", "Vence", "Total", "Pagado", "Saldo", "Días vencida"],
          ...rows.map((r) => [r.supplierName, r.branchName, r.invoiceNumber, r.invoiceDate, r.dueDate ?? "", r.total, r.paidAmount, r.pending, r.daysOverdue]),
        ])}>Exportar CSV</Button>
      </div>

      {payables.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      {payables.isError && <p role="alert" className="text-destructive">{payables.error.message}</p>}
      <div className="md:border md:rounded-lg md:overflow-x-auto">
        <table className="table-cards w-full text-sm">
          <thead className="bg-muted"><tr>{["Proveedor", "Factura", "Vence", "Total", "Saldo", ""].map((h, i) => <th key={i} className={cn("p-3", i >= 3 && i <= 4 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t">
                <td data-label="Proveedor" className="p-3">
                  <div className="min-w-0">
                    <span className="font-medium">{r.supplierName}</span>
                    {scope === "all" && <span className="block text-xs text-muted-foreground">{r.branchName}</span>}
                    {r.pending > 0 && (creditBySupplier.get(r.supplierId) ?? 0) > 0 && (
                      <span className="block text-xs font-medium text-success">A favor {formatCurrency(creditBySupplier.get(r.supplierId)!)}</span>
                    )}
                  </div>
                </td>
                <td data-label="Factura" className="p-3"><div><span>N° {r.invoiceNumber}</span><span className="block text-xs text-muted-foreground">{fmtDay(r.invoiceDate)}</span></div></td>
                <td data-label="Vence" className="p-3">
                  <div>
                    <span>{fmtDay(r.dueDate)}</span>
                    {r.pending > 0 && r.daysOverdue > 0 && <span className="block text-xs font-medium text-destructive">Vencida hace {r.daysOverdue} {r.daysOverdue === 1 ? "día" : "días"}</span>}
                    {r.pending > 0 && r.daysToDue != null && <span className="block text-xs text-muted-foreground">{r.daysToDue === 0 ? "Vence hoy" : `En ${r.daysToDue} ${r.daysToDue === 1 ? "día" : "días"}`}</span>}
                  </div>
                </td>
                <td data-label="Total" className="p-3 text-right tabular-nums">{formatCurrency(r.total)}</td>
                <td data-label="Saldo" className={cn("p-3 text-right tabular-nums font-medium", r.pending > 0 && r.daysOverdue > 0 && "text-destructive")}>{r.pending > 0 ? formatCurrency(r.pending) : "Pagada"}</td>
                <td data-label="" className="p-3 text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => setHistory(r)}>Detalle</Button>
                    {r.pending > 0 && <Button size="sm" onClick={() => setPaying(r)}>Pagar</Button>}
                  </div>
                </td>
              </tr>
            ))}
            {!payables.isPending && !rows.length && (
              <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">{show === "overdue" ? "No hay facturas vencidas." : "No hay facturas por pagar. Las facturas registradas \"a crédito\" aparecen aquí."}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <PayDialog payable={paying} sessionId={paying ? ownSession(paying.branchId) : undefined} credit={paying ? creditBySupplier.get(paying.supplierId) ?? 0 : 0}
        onClose={() => setPaying(null)} onDone={async () => { setPaying(null); await refresh(); }} />
      <HistoryDialog payable={history} onClose={() => setHistory(null)} onChanged={refresh} />
    </div>
  );
}

function PayDialog({ payable, sessionId, credit, onClose, onDone }: { payable: Payable | null; sessionId?: string; credit: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<SupplierPaymentMethod>("TRANSFER");
  const [paidAt, setPaidAt] = useState(localDay());
  const [notes, setNotes] = useState("");
  const [fromCash, setFromCash] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!payable) return;
    setAmount(String(Math.round(payable.pending))); setMethod("TRANSFER"); setPaidAt(localDay()); setNotes(""); setFromCash(false);
  }, [payable]);
  // Saldo a favor por devoluciones: se usa todo lo que alcance (de la devolución más antigua).
  const payWithCredit = async () => {
    if (!payable) return;
    setBusy(true);
    try {
      const res = await apiClient.paySupplierWithCredit(payable.id);
      const from = res.uses.map((u) => `N° ${u.returnNumber}`).join(", ");
      toast.success(`Se usaron ${formatCurrency(res.applied)} de saldo a favor (devolución ${from}). ${res.pending > 0 ? `Queda ${formatCurrency(res.pending)} por pagar.` : "Factura pagada."}`);
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo usar el saldo a favor"));
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payable) return;
    const value = Math.round(Number(amount.replace(/\./g, "")));
    if (!Number.isFinite(value) || value <= 0) return toast.error("Ingresa un monto mayor a 0");
    if (value > payable.pending) return toast.error(`No puede superar el saldo (${formatCurrency(payable.pending)})`);
    setBusy(true);
    try {
      const res = await apiClient.paySupplier(payable.id, {
        amount: value, method, paidAt, notes: notes.trim() || undefined, sessionId: method === "CASH" && fromCash ? sessionId : undefined,
      });
      toast.success(res.pending > 0 ? `Pago registrado. Queda ${formatCurrency(res.pending)}.` : "Factura pagada");
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo registrar el pago"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!payable} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Pagar factura N° {payable?.invoiceNumber}</DialogTitle>
            <DialogDescription>{payable?.supplierName} · saldo {formatCurrency(payable?.pending ?? 0)}</DialogDescription>
          </DialogHeader>
          {credit > 0 && payable && (
            <div className="rounded-md border border-success/30 bg-success/10 p-3 space-y-2">
              <p className="text-sm">
                Tienes <strong className="tabular-nums">{formatCurrency(credit)}</strong> a favor con {payable.supplierName} por devoluciones.
              </p>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={payWithCredit}>
                Pagar {formatCurrency(Math.min(credit, payable.pending))} con saldo a favor
              </Button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label htmlFor="pp-amount">Monto</Label><Input id="pp-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular-nums" /></div>
            <div className="space-y-1">
              <Label htmlFor="pp-method">Medio</Label>
              <select id="pp-method" className={selectClass} value={method} onChange={(e) => setMethod(e.target.value as SupplierPaymentMethod)}>
                {METHODS.map((m) => <option key={m} value={m}>{getPaymentMethodLabel(m)}</option>)}
              </select>
            </div>
            <div className="space-y-1"><Label htmlFor="pp-date">Fecha</Label><Input id="pp-date" type="date" max={localDay()} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="pp-notes">Nota</Label><Input id="pp-notes" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="N° transferencia…" /></div>
          </div>
          {method === "CASH" && (
            sessionId ? (
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={fromCash} onCheckedChange={(v) => setFromCash(v === true)} className="mt-0.5" />
                <span>Sale de mi caja abierta (queda como movimiento "Pago a proveedor" y baja el efectivo esperado).</span>
              </label>
            ) : <p className="text-xs text-muted-foreground">Para que el efectivo salga de una caja, ábrela en este local; si no, se registra sin tocar la caja.</p>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy}>{busy ? "Registrando…" : "Registrar pago"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ payable, onClose, onChanged }: { payable: Payable | null; onClose: () => void; onChanged: () => void }) {
  const payments = useQuery({ queryKey: ["supplier-payments", payable?.id], queryFn: () => apiClient.getSupplierPayments(payable!.id), enabled: !!payable });
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setDue(payable?.dueDate ?? ""), [payable]);
  const saveDue = async () => {
    if (!payable) return;
    setBusy(true);
    try {
      await apiClient.setPurchaseDueDate(payable.id, due || null);
      toast.success(due ? `Vence el ${fmtDay(due)}` : "Sin fecha de vencimiento");
      await onChanged();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo cambiar el vencimiento"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!payable} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Factura N° {payable?.invoiceNumber}</DialogTitle>
          <DialogDescription>{payable?.supplierName} · total {formatCurrency(payable?.total ?? 0)} · pagado {formatCurrency(payable?.paidAmount ?? 0)}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1"><Label htmlFor="due">Vence el</Label><Input id="due" type="date" value={due} onChange={(e) => setDue(e.target.value)} className="w-44" /></div>
          <Button variant="outline" disabled={busy || due === (payable?.dueDate ?? "")} onClick={saveDue}>Guardar fecha</Button>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Pagos</p>
          {payments.isPending && <p className="text-sm text-muted-foreground">Cargando…</p>}
          {payments.data?.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay pagos.</p>}
          <ul className="divide-y rounded-md border text-sm">
            {payments.data?.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p>{fmtDay(p.paidAt)} · {p.creditReturnNumber ? `Saldo a favor (devolución N° ${p.creditReturnNumber})` : getPaymentMethodLabel(p.method)}{p.fromCash ? " (de la caja)" : ""}</p>
                  <p className="text-xs text-muted-foreground">{p.createdByName}{p.notes && !p.creditReturnNumber ? ` · ${p.notes}` : ""}</p>
                </div>
                <span className="tabular-nums font-medium shrink-0">{formatCurrency(p.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cerrar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
