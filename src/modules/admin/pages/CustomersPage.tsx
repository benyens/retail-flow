import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { HandCoins, MessageCircle, Plus } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { AccountEntryType, Customer, CustomerAccountEntry } from "@/types";
import { formatCurrency, formatDateTime, getPaymentMethodLabel } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, Pager, selectClass } from "@/components/ui/data-tools";
import AccountPaymentDialog from "@/modules/pos/components/AccountPaymentDialog";
import { cn } from "@/lib/utils";

const PAGE = 50;
const DOC = { BOLETA: "Boleta", FACTURA: "Factura", CREDIT_NOTE: "Nota de crédito" } as const;
const ENTRY: Record<AccountEntryType, string> = {
  CHARGE: "Compra fiada", PAYMENT: "Abono", REFUND: "Devolución", VOID: "Venta anulada", ADJUSTMENT: "Ajuste",
};
type Show = "all" | "debt" | "credit";
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Teléfono chileno para wa.me: solo dígitos con 56 adelante. */
function whatsappNumber(phone?: string) {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (/^9\d{8}$/.test(digits)) return `56${digits}`;
  if (/^569\d{8}$/.test(digits)) return digits;
  return null;
}

/** Clientes y su fiado: deuda, cupo, cartola, abonos y ajustes. */
export default function CustomersPage() {
  const { selectedBranch, auth, currentSession, selectedCashRegister } = useApp();
  const qc = useQueryClient();
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => apiClient.getCustomers() });
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  useEffect(() => setPage(0), [query, show]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (customers.data ?? [])
      .filter((c) => c.rut !== "66666666-6")
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.rut.toLowerCase().includes(q) || (c.phone ?? "").includes(q))
      .filter((c) => show === "all" || (show === "debt" ? (c.balance ?? 0) > 0 : c.creditLimit != null))
      .sort((a, b) => (show === "debt" ? (b.balance ?? 0) - (a.balance ?? 0) : a.name.localeCompare(b.name)));
  }, [customers.data, query, show]);
  const owed = (customers.data ?? []).filter((c) => (c.balance ?? 0) > 0);
  const totalOwed = owed.reduce((s, c) => s + (c.balance ?? 0), 0);
  const refresh = () => qc.invalidateQueries({ queryKey: ["customers"] });

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  // Abonos en efectivo solo si quien mira tiene su caja abierta en este local.
  const ownSession = currentSession && currentSession.status === "OPEN" && currentSession.userId === auth.user?.id
    && selectedCashRegister?.branchId === selectedBranch.id ? currentSession.id : undefined;

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><HandCoins className="h-6 w-6" aria-hidden="true" />Clientes y fiado</h1>
          <p className="text-muted-foreground">Cupos, deudas y abonos. Los clientes son de toda la empresa.</p>
        </div>
        <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4 mr-1" aria-hidden="true" />Nuevo cliente</Button>
      </header>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <Card><CardContent className="pt-5">
          <p className="text-sm text-muted-foreground">Por cobrar</p>
          <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(totalOwed)}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-5">
          <p className="text-sm text-muted-foreground">Clientes que deben</p>
          <p className="text-2xl font-semibold tabular-nums mt-1">{owed.length}</p>
        </CardContent></Card>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Filter label="Buscar"><Input type="search" className="w-64" placeholder="Nombre, RUT o teléfono" value={query} onChange={(e) => setQuery(e.target.value)} /></Filter>
        <Filter label="Mostrar">
          <select className={cn(selectClass, "w-44")} value={show} onChange={(e) => setShow(e.target.value as Show)}>
            <option value="all">Todos</option>
            <option value="debt">Con deuda</option>
            <option value="credit">Con fiado habilitado</option>
          </select>
        </Filter>
      </div>

      {customers.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      {customers.isError && <p role="alert" className="text-destructive">{customers.error.message}</p>}
      <div className="md:border md:rounded-lg md:overflow-x-auto">
        <table className="table-cards w-full text-sm">
          <thead className="bg-muted"><tr>{["Cliente", "Cupo", "Debe", "Disponible", ""].map((h, i) => <th key={i} className={cn("p-3", i && i < 4 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.slice(page * PAGE, (page + 1) * PAGE).map((c) => {
              const debt = c.balance ?? 0;
              return (
                <tr key={c.id} className="border-t">
                  <td data-label="Cliente" className="p-3">
                    <div className="min-w-0">
                      <span className="font-medium">{c.name}</span>
                      <span className="block text-xs text-muted-foreground">{c.rut}{c.phone ? ` · ${c.phone}` : ""}</span>
                    </div>
                  </td>
                  <td data-label="Cupo" className="p-3 text-right tabular-nums">{c.creditLimit != null ? formatCurrency(c.creditLimit) : <span className="text-muted-foreground">Sin fiado</span>}</td>
                  <td data-label="Debe" className={cn("p-3 text-right tabular-nums font-medium", debt > 0 && "text-destructive", debt < 0 && "text-success")}>{debt < 0 ? `A favor ${formatCurrency(-debt)}` : formatCurrency(debt)}</td>
                  <td data-label="Disponible" className="p-3 text-right tabular-nums">{c.creditLimit != null ? formatCurrency(Math.max(0, c.creditLimit - debt)) : "–"}</td>
                  <td data-label="" className="p-3 text-right">
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditing(c)}>Editar</Button>
                      <Button size="sm" onClick={() => setOpenId(c.id)}>Cuenta</Button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {!customers.isPending && !rows.length && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">{query || show !== "all" ? "Nadie coincide con el filtro." : "Todavía no hay clientes."}</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > PAGE && <Pager page={page} count={rows.length} size={PAGE} onChange={setPage} />}

      <AccountDialog customerId={openId} branchId={selectedBranch.id} sessionId={ownSession} onClose={() => setOpenId(null)} onChanged={refresh} />
      <CustomerFormDialog value={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await refresh(); }} />
    </div>
  );
}

function AccountDialog({ customerId, branchId, sessionId, onClose, onChanged }: {
  customerId: string | null; branchId: string; sessionId?: string; onClose: () => void; onChanged: () => void;
}) {
  const qc = useQueryClient();
  const account = useQuery({ queryKey: ["customer-account", customerId], queryFn: () => apiClient.getCustomerAccount(customerId!), enabled: !!customerId });
  const [limit, setLimit] = useState("");
  const [paying, setPaying] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [busy, setBusy] = useState(false);
  const c = account.data?.customer;
  useEffect(() => { if (c) setLimit(c.creditLimit != null ? String(c.creditLimit) : ""); }, [c]);

  const reload = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: ["customer-account", customerId] }), onChanged()]);
  };
  const saveLimit = async (value: number | null) => {
    if (!c) return;
    if (value != null && (!Number.isInteger(value) || value < 0)) return toast.error("El cupo debe ser un monto en pesos, 0 o más");
    setBusy(true);
    try {
      await apiClient.setCustomerCredit(c.id, value);
      toast.success(value == null ? "Fiado deshabilitado" : `Cupo de fiado: ${formatCurrency(value)}`);
      await reload();
    } catch (e) {
      toast.error(errorMessage(e, "No se pudo guardar el cupo"));
    } finally {
      setBusy(false);
    }
  };
  const share = () => {
    if (!c) return;
    const last = (account.data?.entries ?? []).slice(0, 5).map((e) =>
      `• ${new Date(e.createdAt).toLocaleDateString("es-CL")} ${ENTRY[e.type]}${e.folio ? ` N° ${e.folio}` : ""}: ${e.amount > 0 ? "+" : "−"}${formatCurrency(Math.abs(e.amount))}`);
    const text = [`Hola ${c.name}, tu saldo de fiado al ${new Date().toLocaleDateString("es-CL")} es ${formatCurrency(c.balance ?? 0)}.`, ...(last.length ? ["Últimos movimientos:", ...last] : []), "¡Gracias!"].join("\n");
    const number = whatsappNumber(c.phone);
    if (number) window.open(`https://wa.me/${number}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    else navigator.clipboard?.writeText(text).then(() => toast.success("Estado de cuenta copiado (el cliente no tiene celular registrado)"), () => toast.error("No se pudo copiar"));
  };

  const debt = c?.balance ?? 0;
  return (
    <Dialog open={!!customerId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{c?.name ?? "Cuenta"}</DialogTitle>
          <DialogDescription>{c ? `${c.rut}${c.phone ? ` · ${c.phone}` : ""}` : "Cargando…"}</DialogDescription>
        </DialogHeader>
        {account.isError && <p role="alert" className="text-destructive">{account.error.message}</p>}
        {c && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
              <div className="rounded-lg border p-3"><p className="text-muted-foreground">Debe</p><p className={cn("text-xl font-semibold tabular-nums", debt > 0 && "text-destructive")}>{debt < 0 ? `A favor ${formatCurrency(-debt)}` : formatCurrency(debt)}</p></div>
              <div className="rounded-lg border p-3"><p className="text-muted-foreground">Disponible</p><p className="text-xl font-semibold tabular-nums">{c.creditLimit != null ? formatCurrency(Math.max(0, c.creditLimit - debt)) : "–"}</p></div>
              <div className="rounded-lg border p-3 col-span-2 sm:col-span-1 space-y-1">
                <Label htmlFor="cupo">Cupo de fiado</Label>
                <div className="flex gap-2">
                  <Input id="cupo" inputMode="numeric" className="h-9 tabular-nums" placeholder="Sin fiado" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} />
                  <Button size="sm" className="h-9" disabled={busy || limit === "" || Number(limit) === c.creditLimit} onClick={() => saveLimit(Number(limit))}>Guardar</Button>
                </div>
                {c.creditLimit != null && <button type="button" className="text-xs text-muted-foreground underline" disabled={busy} onClick={() => saveLimit(null)}>Quitar fiado</button>}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setPaying(true)} disabled={debt <= 0}><HandCoins className="h-4 w-4 mr-1" aria-hidden="true" />Registrar abono</Button>
              <Button variant="outline" onClick={() => setAdjusting(true)}>Ajuste de saldo</Button>
              <Button variant="outline" onClick={share}><MessageCircle className="h-4 w-4 mr-1" aria-hidden="true" />{whatsappNumber(c.phone) ? "Enviar por WhatsApp" : "Copiar estado de cuenta"}</Button>
            </div>
            <EntriesTable entries={account.data?.entries ?? []} />
          </div>
        )}
        <AccountPaymentDialog customer={paying ? c ?? null : null} branchId={branchId} sessionId={sessionId}
          onOpenChange={(o) => !o && setPaying(false)} onDone={async () => { setPaying(false); await reload(); }} />
        <AdjustDialog open={adjusting} customer={c ?? null} branchId={branchId} onClose={() => setAdjusting(false)} onDone={async () => { setAdjusting(false); await reload(); }} />
      </DialogContent>
    </Dialog>
  );
}

function EntriesTable({ entries }: { entries: CustomerAccountEntry[] }) {
  if (!entries.length) return <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p>;
  return (
    <div className="md:border md:rounded-lg md:max-h-80 md:overflow-auto">
      <table className="table-cards w-full text-sm">
        <thead className="bg-muted sticky top-0"><tr>{["Fecha", "Detalle", "Monto", "Saldo"].map((h, i) => <th key={h} className={cn("p-2", i >= 2 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id} className="border-t align-top">
              <td data-label="Fecha" className="p-2 whitespace-nowrap">{formatDateTime(e.createdAt)}</td>
              <td data-label="Detalle" className="p-2">
                <div className="min-w-0">
                  <span className="font-medium">{ENTRY[e.type]}</span>
                  {e.folio && <span> · {e.docType ? DOC[e.docType] : "Documento"} N° {e.folio}</span>}
                  {e.type === "PAYMENT" && e.method && <span> · {getPaymentMethodLabel(e.method)}</span>}
                  <span className="block text-xs text-muted-foreground">{e.branchName} · {e.createdByName}{e.notes ? ` · ${e.notes}` : ""}</span>
                </div>
              </td>
              <td data-label="Monto" className={cn("p-2 text-right tabular-nums", e.amount > 0 ? "text-destructive" : "text-success")}>{e.amount > 0 ? "+" : "−"}{formatCurrency(Math.abs(e.amount))}</td>
              <td data-label="Saldo" className="p-2 text-right tabular-nums">{formatCurrency(e.balanceAfter)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AdjustDialog({ open, customer, branchId, onClose, onDone }: { open: boolean; customer: Customer | null; branchId: string; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<"up" | "down">("up");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setKind("up"); setAmount(""); setNotes(""); } }, [open]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer) return;
    const value = Number(amount);
    if (!Number.isInteger(value) || value <= 0) return toast.error("Ingresa un monto en pesos");
    if (!notes.trim()) return toast.error("Explica el ajuste (p. ej. saldo de la libreta)");
    setBusy(true);
    try {
      await apiClient.adjustCustomerAccount(customer.id, { branchId, amount: kind === "up" ? value : -value, notes: notes.trim() });
      toast.success("Ajuste registrado");
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo registrar el ajuste"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Ajuste de saldo</DialogTitle>
            <DialogDescription>Para cargar lo que ya debía (la libreta) o corregir un error. Queda en Auditoría.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="aj-kind">Tipo</Label>
              <select id="aj-kind" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as "up" | "down")}>
                <option value="up">Sube la deuda</option>
                <option value="down">Baja la deuda</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="aj-amount">Monto</Label>
              <Input id="aj-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="aj-notes">Motivo</Label>
            <Input id="aj-notes" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Saldo inicial de la libreta" />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Registrar ajuste"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CustomerFormDialog({ value, onClose, onSaved }: { value: Customer | "new" | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: "", rut: "", phone: "", email: "", address: "", comuna: "", giro: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (value && value !== "new") setForm({ name: value.name, rut: value.rut, phone: value.phone ?? "", email: value.email ?? "", address: value.address ?? "", comuna: value.comuna ?? "", giro: value.giro ?? "" });
    else if (value === "new") setForm({ name: "", rut: "", phone: "", email: "", address: "", comuna: "", giro: "" });
  }, [value]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.rut.trim()) return toast.error("Nombre y RUT son obligatorios");
    const data = {
      name: form.name.trim(), rut: form.rut.trim(), phone: form.phone.trim() || undefined, email: form.email.trim() || undefined,
      address: form.address.trim() || undefined, comuna: form.comuna.trim() || undefined, giro: form.giro.trim() || undefined,
    };
    setBusy(true);
    try {
      if (value === "new") await apiClient.createCustomer(data);
      else if (value) await apiClient.updateCustomer(value.id, data);
      toast.success("Cliente guardado");
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo guardar el cliente"));
    } finally {
      setBusy(false);
    }
  };
  const field = (key: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`cf-${key}`}>{label}</Label>
      <Input id={`cf-${key}`} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
    </div>
  );
  return (
    <Dialog open={value !== null} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-3">
          <DialogHeader><DialogTitle>{value === "new" ? "Nuevo cliente" : "Editar cliente"}</DialogTitle></DialogHeader>
          {field("name", "Nombre", { autoFocus: true, maxLength: 120 })}
          {field("rut", "RUT", { placeholder: "12.345.678-9", maxLength: 20 })}
          {field("phone", "Celular (para WhatsApp)", { inputMode: "tel", placeholder: "9 1234 5678", maxLength: 20 })}
          {field("email", "Correo", { type: "email", maxLength: 120 })}
          {field("address", "Dirección", { maxLength: 200 })}
          {field("comuna", "Comuna", { maxLength: 20 })}
          {field("giro", "Giro (para facturas)", { maxLength: 40 })}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
