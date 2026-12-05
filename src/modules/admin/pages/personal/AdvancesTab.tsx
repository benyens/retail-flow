import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, HandCoins, Printer } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { Employee, EmployeeAdvance } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/utils/format";
import { parsePesos } from "@/utils/expenses";
import { advanceMethodLabel, advanceTypeLabel, shortDate, errorText } from "@/utils/payroll";

/** Anticipos y bonos del mes: los de caja (Movimientos de caja) y los anotados aquí. */
export function AdvancesTab({ branchId, month, employees }: { branchId: string; month: string; employees: Employee[] }) {
  const queryClient = useQueryClient();
  const { currentSession, selectedCashRegister, auth } = useApp();
  const advances = useQuery({ queryKey: ["employee-advances", branchId, month], queryFn: () => apiClient.listEmployeeAdvances({ branchId, month }) });
  const [creating, setCreating] = useState(false);
  const [voiding, setVoiding] = useState<EmployeeAdvance | null>(null);
  const [busy, setBusy] = useState(false);
  const [returnTo, setReturnTo] = useState("");

  // Un anticipo de caja se anula devolviendo la plata a una caja abierta propia de este local.
  // Admin y encargado no traen la caja elegida al recargar, así que se buscan sus cajas abiertas.
  const contextSession = currentSession?.status === "OPEN" && currentSession.userId === auth.user?.id && selectedCashRegister?.branchId === branchId
    ? currentSession.id : undefined;
  const openSessions = useQuery({
    queryKey: ["open-sessions", branchId],
    queryFn: () => apiClient.getOpenSessions(branchId),
    enabled: voiding?.method === "CASH",
  });
  const mySessions = useMemo(() => (openSessions.data ?? []).filter((s) => s.userId === auth.user?.id), [openSessions.data, auth.user?.id]);
  const ownSession = mySessions.some((s) => s.id === returnTo) ? returnTo : contextSession ?? mySessions[0]?.id;
  const ownRegister = mySessions.find((s) => s.id === ownSession)?.registerName ?? (ownSession === contextSession ? selectedCashRegister?.name : undefined);
  const lookingForSession = voiding?.method === "CASH" && !ownSession && openSessions.isPending;
  const rows = useMemo(() => advances.data ?? [], [advances.data]);
  const totals = useMemo(() => {
    const by = new Map<string, { name: string; advances: number; bonuses: number }>();
    for (const a of rows) {
      if (a.voidedAt) continue;
      const t = by.get(a.employeeId) ?? { name: a.employeeName ?? "", advances: 0, bonuses: 0 };
      if (a.type === "BONUS") t.bonuses += a.amount; else t.advances += a.amount;
      by.set(a.employeeId, t);
    }
    return [...by.values()].sort((x, y) => x.name.localeCompare(y.name, "es"));
  }, [rows]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["employee-advances"] });
    queryClient.invalidateQueries({ queryKey: ["payroll"] });
  };
  function closeVoid() {
    setVoiding(null);
    setReturnTo("");
  }
  async function voidIt() {
    if (!voiding) return;
    setBusy(true);
    try {
      await apiClient.voidEmployeeAdvance(voiding.id, { sessionId: voiding.method === "CASH" ? ownSession : undefined });
      toast.success(voiding.method === "CASH" ? `Anulado: ${formatCurrency(voiding.amount)} vuelven a ${ownRegister ?? "tu caja"}` : "Anulado");
      closeVoid();
      refresh();
    } catch (err) {
      toast.error(errorText(err, "No se pudo anular"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground max-w-xl">
          Cuando alguien pide plata de la caja, regístralo en <Link className="underline" to="/pos/movimientos">Movimientos de caja</Link> como anticipo: queda aquí y en su liquidación. Si fue por transferencia, anótalo con el botón.
        </p>
        <Button onClick={() => setCreating(true)} disabled={!employees.some((e) => e.isActive)}>
          <HandCoins className="h-4 w-4 mr-1" aria-hidden="true" />Anotar anticipo o bono
        </Button>
      </div>

      {totals.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {totals.map((t) => (
            <Card key={t.name}><CardContent className="p-3 text-sm">
              <p className="font-medium">{t.name}</p>
              <p className="tabular-nums">{formatCurrency(t.advances + t.bonuses)} <span className="text-muted-foreground">entregado</span></p>
              <p className="text-xs text-muted-foreground">{[t.advances && `Anticipos ${formatCurrency(t.advances)}`, t.bonuses && `Bonos ${formatCurrency(t.bonuses)}`].filter(Boolean).join(" · ")}</p>
            </CardContent></Card>
          ))}
        </div>
      )}

      <Card className="border-0 shadow-none md:border md:shadow-sm bg-transparent md:bg-card">
        <CardContent className="p-0">
          <Table className="table-cards">
            <TableHeader>
              <TableRow>
                <TableHead>Fecha</TableHead><TableHead>Empleado</TableHead><TableHead>Tipo</TableHead><TableHead>Medio</TableHead>
                <TableHead className="text-right">Monto</TableHead><TableHead>Motivo</TableHead><TableHead className="w-40"><span className="sr-only">Acciones</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {advances.isPending && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-8">Cargando…</TableCell></TableRow>}
              {advances.isError && <TableRow><TableCell colSpan={7} className="text-center text-destructive py-8">{errorText(advances.error, "No se pudo cargar")}</TableCell></TableRow>}
              {advances.isSuccess && rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-8">Sin anticipos ni bonos este mes.</TableCell></TableRow>}
              {rows.map((a) => (
                <TableRow key={a.id} className={cn(a.voidedAt && "text-muted-foreground")}>
                  <TableCell data-label="Fecha" className="whitespace-nowrap tabular-nums">{shortDate(a.paidAt)}</TableCell>
                  <TableCell data-label="Empleado" className="font-medium">{a.employeeName}</TableCell>
                  <TableCell data-label="Tipo">
                    {a.voidedAt ? <Badge variant="secondary">Anulado</Badge> : <Badge variant={a.type === "BONUS" ? "secondary" : "outline"}>{advanceTypeLabel(a.type)}</Badge>}
                  </TableCell>
                  <TableCell data-label="Medio">{advanceMethodLabel(a.method)}</TableCell>
                  <TableCell data-label="Monto" className={cn("text-right tabular-nums", a.voidedAt && "line-through")}>{formatCurrency(a.amount)}</TableCell>
                  <TableCell data-label="Motivo" className="max-w-xs break-words">{a.reason}{a.createdByName && <span className="block text-xs text-muted-foreground">Registró {a.createdByName}</span>}</TableCell>
                  <TableCell data-label="">
                    <div className="flex flex-wrap justify-end gap-1">
                      <Button size="sm" variant="outline" asChild>
                        <Link to={`/anticipo/${a.id}/imprimir`} aria-label={`Imprimir el vale de ${a.employeeName} por ${formatCurrency(a.amount)}`}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Vale</Link>
                      </Button>
                      {!a.voidedAt && (
                        <Button size="sm" variant="ghost" onClick={() => setVoiding(a)} aria-label={`Anular el ${advanceTypeLabel(a.type).toLowerCase()} de ${a.employeeName} por ${formatCurrency(a.amount)}`}>
                          <Ban className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {creating && <AdvanceDialog employees={employees.filter((e) => e.isActive)} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); refresh(); }} />}

      <Dialog open={!!voiding} onOpenChange={(v) => !v && closeVoid()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Anular este {voiding ? advanceTypeLabel(voiding.type).toLowerCase() : ""}?</DialogTitle>
            <DialogDescription>
              {voiding && `${voiding.employeeName}, ${formatCurrency(voiding.amount)} del ${shortDate(voiding.paidAt)}. Deja de descontarse en su liquidación.`}
            </DialogDescription>
          </DialogHeader>
          {voiding?.method === "CASH" && (
            lookingForSession
              ? <p className="text-sm text-muted-foreground">Buscando tu caja abierta…</p>
              : ownSession
                ? (
                  <div className="space-y-2 text-sm">
                    {mySessions.length > 1 && (
                      <div className="space-y-1">
                        <Label htmlFor="void-session">¿A qué caja vuelve la plata?</Label>
                        <select id="void-session" className={cn(selectClass, "w-full")} value={ownSession} onChange={(e) => setReturnTo(e.target.value)}>
                          {mySessions.map((s) => <option key={s.id} value={s.id}>{s.registerName}</option>)}
                        </select>
                      </div>
                    )}
                    <p>Salió de la caja: la plata vuelve a {ownRegister ?? "tu caja abierta"} como un ingreso, para que el arqueo calce.</p>
                  </div>
                )
                : <p role="alert" className="text-sm text-destructive">Salió de la caja: para anularlo abre una caja tuya en este local (la plata vuelve a ella). <Link className="underline" to="/pos">Ir a la caja</Link></p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={closeVoid} disabled={busy}>Cancelar</Button>
            <Button variant="destructive" onClick={voidIt} disabled={busy || (voiding?.method === "CASH" && !ownSession)}>{busy ? "Anulando…" : "Anular"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AdvanceDialog({ employees, onClose, onSaved }: { employees: Employee[]; onClose: () => void; onSaved: () => void }) {
  const today = localDay();
  const [employeeId, setEmployeeId] = useState("");
  const [type, setType] = useState<"ADVANCE" | "BONUS">("ADVANCE");
  const [method, setMethod] = useState<"TRANSFER" | "OTHER">("TRANSFER");
  const [amount, setAmount] = useState("");
  const [paidAt, setPaidAt] = useState(today);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const value = parsePesos(amount);
    if (!employeeId) { toast.error("Elige a quién"); return; }
    if (!(value > 0)) { toast.error("Indica el monto"); return; }
    if (!reason.trim()) { toast.error("Indica el motivo"); return; }
    setSaving(true);
    try {
      const created = await apiClient.createEmployeeAdvance(employeeId, { type, method, amount: value, reason: reason.trim(), paidAt });
      toast.success(`${advanceTypeLabel(type)} de ${formatCurrency(created.amount)} anotado`);
      onSaved();
    } catch (err) {
      toast.error(errorText(err, "No se pudo anotar"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Anotar anticipo o bono</DialogTitle>
          <DialogDescription>Para lo que no salió de la caja. Si salió de la caja, regístralo en Movimientos de caja.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="grid gap-1 text-sm font-medium">
            Empleado
            <select className={selectClass} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">Elegir…</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-sm font-medium">
              Tipo
              <select className={selectClass} value={type} onChange={(e) => setType(e.target.value as "ADVANCE" | "BONUS")}>
                <option value="ADVANCE">Anticipo (se descuenta)</option>
                <option value="BONUS">Bono ya pagado</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Medio
              <select className={selectClass} value={method} onChange={(e) => setMethod(e.target.value as "TRANSFER" | "OTHER")}>
                <option value="TRANSFER">Transferencia</option>
                <option value="OTHER">Otro</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label htmlFor="adv-amount">Monto</Label><Input id="adv-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Ej: 50.000" /></div>
            <div className="space-y-1"><Label htmlFor="adv-date">Fecha</Label><Input id="adv-date" type="date" value={paidAt} max={today} onChange={(e) => setPaidAt(e.target.value)} /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="adv-reason">Motivo</Label><Input id="adv-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej: lo pidió para el arriendo" maxLength={200} /></div>
          <p className="text-xs text-muted-foreground">Un anticipo se descuenta en la liquidación del mes de la fecha. Un bono suma a lo ganado y, como ya se pagó, también se descuenta de lo que queda por pagar.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Guardando…" : "Anotar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
