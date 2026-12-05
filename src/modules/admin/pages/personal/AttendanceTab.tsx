import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Edit2, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import type { AbsenceType, Employee, EmployeeAbsence } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";
import { ABSENCE_TYPES, JUSTIFIED_TYPES, absenceLabel, dateRange, daysInMonth, defaultDays, formatDays, monthBounds, spanDays, errorText } from "@/utils/payroll";

type Mode = { kind: "new" } | { kind: "edit"; absence: EmployeeAbsence } | { kind: "justify"; absence: EmployeeAbsence };

/** Asistencia por excepción: faltas, licencias, permisos, vacaciones y atrasos del mes. */
export function AttendanceTab({ branchId, month, employees }: { branchId: string; month: string; employees: Employee[] }) {
  const queryClient = useQueryClient();
  const { first, last } = monthBounds(month);
  const absences = useQuery({
    queryKey: ["employee-absences", branchId, month],
    queryFn: () => apiClient.getEmployeeAbsences({ branchId, from: first, to: last }),
  });
  const [who, setWho] = useState("");
  const [mode, setMode] = useState<Mode | null>(null);
  const [deleting, setDeleting] = useState<EmployeeAbsence | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => (absences.data ?? []).filter((a) => !who || a.employeeId === who), [absences.data, who]);
  const pending = rows.filter((a) => a.type === "UNJUSTIFIED");
  // Resumen del mes por persona (los días de un registro que cruza meses se reparten).
  const summary = useMemo(() => {
    const by = new Map<string, { name: string; unjustified: number; sick: number; unpaid: number; paid: number; vacation: number; late: number }>();
    for (const a of rows) {
      const s = by.get(a.employeeId) ?? { name: a.employeeName, unjustified: 0, sick: 0, unpaid: 0, paid: 0, vacation: 0, late: 0 };
      const d = daysInMonth(a, month);
      if (a.type === "UNJUSTIFIED") s.unjustified += d;
      else if (a.type === "SICK_LEAVE") s.sick += d;
      else if (a.type === "UNPAID_LEAVE") s.unpaid += d;
      else if (a.type === "PAID_LEAVE") s.paid += d;
      else if (a.type === "VACATION") s.vacation += d;
      else if (a.startDate >= first && a.startDate <= last) s.late += a.minutes;
      by.set(a.employeeId, s);
    }
    return [...by.values()].sort((x, y) => x.name.localeCompare(y.name, "es"));
  }, [rows, month, first, last]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["employee-absences"] });
    queryClient.invalidateQueries({ queryKey: ["payroll"] });
  };
  async function remove() {
    if (!deleting) return;
    setBusy(true);
    try {
      await apiClient.deleteEmployeeAbsence(deleting.id);
      toast.success("Registro eliminado");
      setDeleting(null);
      refresh();
    } catch (err) {
      toast.error(errorText(err, "No se pudo eliminar"));
    } finally {
      setBusy(false);
    }
  }

  const active = employees.filter((e) => e.isActive);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="grid gap-1 text-sm font-medium">
          Empleado
          <select className={cn(selectClass, "w-56")} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Todos</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}{e.isActive ? "" : " (inactivo)"}</option>)}
          </select>
        </label>
        <Button onClick={() => setMode({ kind: "new" })} disabled={active.length === 0}>
          <CalendarPlus className="h-4 w-4 mr-1" aria-hidden="true" />Anotar falta, permiso o licencia
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">Solo se anota lo que no fue un día normal: los demás días cuentan como trabajados.</p>

      {pending.length > 0 && (
        <div role="status" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
          {pending.length === 1 ? "Hay 1 falta sin justificar" : `Hay ${pending.length} faltas sin justificar`} este mes. Si traen licencia o permiso, usa <strong>Justificar</strong>.
        </div>
      )}

      {summary.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {summary.map((s) => (
            <Card key={s.name}><CardContent className="p-3 text-sm">
              <p className="font-medium">{s.name}</p>
              <p className="text-muted-foreground">
                {[
                  s.unjustified && `${formatDays(s.unjustified)} sin justificar`,
                  s.sick && `${formatDays(s.sick)} de licencia`,
                  s.unpaid && `${formatDays(s.unpaid)} sin goce`,
                  s.paid && `${formatDays(s.paid)} con goce`,
                  s.vacation && `${formatDays(s.vacation)} de vacaciones`,
                  s.late && `${s.late} min de atraso`,
                ].filter(Boolean).join(" · ") || "Sin registros este mes"}
              </p>
            </CardContent></Card>
          ))}
        </div>
      )}

      <Card className="border-0 shadow-none md:border md:shadow-sm bg-transparent md:bg-card">
        <CardContent className="p-0">
          <Table className="table-cards">
            <TableHeader>
              <TableRow>
                <TableHead>Fecha</TableHead><TableHead>Empleado</TableHead><TableHead>Tipo</TableHead><TableHead className="text-right">Cuenta</TableHead>
                <TableHead>Motivo o respaldo</TableHead><TableHead className="w-60"><span className="sr-only">Acciones</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {absences.isPending && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-8">Cargando…</TableCell></TableRow>}
              {absences.isError && <TableRow><TableCell colSpan={6} className="text-center text-destructive py-8">{errorText(absences.error, "No se pudo cargar")}</TableCell></TableRow>}
              {absences.isSuccess && rows.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-8">Nada anotado este mes.</TableCell></TableRow>}
              {rows.map((a) => (
                <TableRow key={a.id}>
                  <TableCell data-label="Fecha" className="whitespace-nowrap tabular-nums">{dateRange(a.startDate, a.endDate)}</TableCell>
                  <TableCell data-label="Empleado" className="font-medium">{a.employeeName}</TableCell>
                  <TableCell data-label="Tipo">
                    <Badge variant={a.type === "UNJUSTIFIED" ? "destructive" : a.type === "PAID_LEAVE" || a.type === "VACATION" ? "secondary" : "outline"}>{absenceLabel(a.type)}</Badge>
                  </TableCell>
                  <TableCell data-label="Cuenta" className="text-right tabular-nums">{a.type === "LATE" ? `${a.minutes} min` : formatDays(a.days)}</TableCell>
                  <TableCell data-label="Motivo o respaldo" data-empty={!a.note && !a.document ? true : undefined} className="max-w-xs">
                    {a.document && <span className="block font-medium break-words">{a.type === "SICK_LEAVE" ? "Licencia " : "Respaldo "}{a.document}</span>}
                    {a.note && <span className="block text-muted-foreground break-words">{a.note}</span>}
                  </TableCell>
                  <TableCell data-label="">
                    <div className="flex flex-wrap md:flex-nowrap justify-end gap-1">
                      {a.type === "UNJUSTIFIED" && (
                        <Button size="sm" variant="outline" onClick={() => setMode({ kind: "justify", absence: a })} aria-label={`Justificar la falta de ${a.employeeName} del ${dateRange(a.startDate, a.endDate)}`}>
                          <ShieldCheck className="h-4 w-4 mr-1" aria-hidden="true" />Justificar
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => setMode({ kind: "edit", absence: a })} aria-label={`Editar el registro de ${a.employeeName} del ${dateRange(a.startDate, a.endDate)}`}>
                        <Edit2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeleting(a)} aria-label={`Eliminar el registro de ${a.employeeName} del ${dateRange(a.startDate, a.endDate)}`}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {mode && <AbsenceDialog mode={mode} employees={active} defaultEmployee={who} onClose={() => setMode(null)} onSaved={() => { setMode(null); refresh(); }} />}

      <Dialog open={!!deleting} onOpenChange={(v) => !v && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Eliminar el registro?</DialogTitle>
            <DialogDescription>
              {deleting && `${absenceLabel(deleting.type)} de ${deleting.employeeName}, ${dateRange(deleting.startDate, deleting.endDate)}. Esos días vuelven a contar como trabajados.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={busy}>Cancelar</Button>
            <Button variant="destructive" onClick={remove} disabled={busy}>{busy ? "Eliminando…" : "Eliminar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AbsenceDialog({ mode, employees, defaultEmployee, onClose, onSaved }: {
  mode: Mode; employees: Employee[]; defaultEmployee: string; onClose: () => void; onSaved: () => void;
}) {
  const existing = mode.kind === "new" ? null : mode.absence;
  const today = localDay();
  const [employeeId, setEmployeeId] = useState(existing?.employeeId ?? defaultEmployee ?? "");
  const [type, setType] = useState<AbsenceType>(existing ? (mode.kind === "justify" ? "SICK_LEAVE" : existing.type) : "UNJUSTIFIED");
  const [from, setFrom] = useState(existing?.startDate ?? today);
  const [to, setTo] = useState(existing?.endDate ?? today);
  const [days, setDays] = useState(String(existing?.days ?? 1));
  const [daysTouched, setDaysTouched] = useState(!!existing && mode.kind === "edit");
  const [minutes, setMinutes] = useState(String(existing?.minutes || ""));
  const [note, setNote] = useState(existing?.note ?? "");
  const [document, setDocument] = useState(existing?.document ?? "");
  const [saving, setSaving] = useState(false);

  const isLate = type === "LATE";
  const span = from && to && to >= from ? spanDays(from, to) : 0;
  // Los días se recalculan solos hasta que se corrigen a mano.
  useEffect(() => {
    if (!daysTouched) setDays(String(defaultDays(type, from, isLate ? from : to)));
  }, [type, from, to, isLate, daysTouched]);

  const options = mode.kind === "justify" ? ABSENCE_TYPES.filter((t) => JUSTIFIED_TYPES.includes(t.type)) : ABSENCE_TYPES;
  const title = mode.kind === "justify" ? `Justificar la falta de ${existing!.employeeName}` : mode.kind === "edit" ? `Editar registro de ${existing!.employeeName}` : "Anotar falta, permiso o licencia";

  async function save() {
    if (!employeeId) { toast.error("Elige a quién"); return; }
    const end = isLate ? from : to;
    const nDays = isLate ? 0 : Number(days.replace(",", "."));
    const nMinutes = isLate ? Number(minutes) : 0;
    if (!from || end < from) { toast.error("Revisa las fechas"); return; }
    if (isLate && !(Number.isInteger(nMinutes) && nMinutes > 0)) { toast.error("Indica los minutos de atraso"); return; }
    if (!isLate && !(nDays > 0 && nDays <= spanDays(from, end) && Number.isInteger(nDays * 2))) { toast.error(`Los días van de 0,5 a ${spanDays(from, end)}, enteros o medios`); return; }
    const input = { type, startDate: from, endDate: end, days: nDays, minutes: nMinutes, note: note.trim() || undefined, document: document.trim() || undefined };
    setSaving(true);
    try {
      if (existing) await apiClient.updateEmployeeAbsence(existing.id, { ...input, note: note.trim(), document: document.trim() });
      else await apiClient.createEmployeeAbsence(employeeId, input);
      toast.success(mode.kind === "justify" ? "Falta justificada" : existing ? "Registro actualizado" : "Anotado");
      onSaved();
    } catch (err) {
      toast.error(errorText(err, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {mode.kind === "justify" ? "Elige qué fue y anota el respaldo (por ejemplo, el N° de la licencia)." : "Se descuenta o no según el tipo."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {mode.kind === "new" && (
            <label className="grid gap-1 text-sm font-medium">
              Empleado
              <select className={selectClass} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">Elegir…</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </label>
          )}
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Tipo</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {options.map((t) => (
                <label key={t.type} className={cn("flex cursor-pointer gap-2 rounded-md border p-2 text-sm", type === t.type ? "border-primary bg-primary/5" : "hover:bg-muted")}>
                  <input type="radio" name="absence-type" className="mt-1 accent-[hsl(var(--primary))]" checked={type === t.type} onChange={() => { setType(t.type); setDaysTouched(false); }} />
                  <span><span className="block font-medium">{t.label}</span><span className="block text-xs text-muted-foreground">{t.effect}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="abs-from">{isLate ? "Día" : "Desde"}</Label><Input id="abs-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (!to || e.target.value > to) setTo(e.target.value); }} /></div>
            {!isLate && <div className="space-y-1"><Label htmlFor="abs-to">Hasta</Label><Input id="abs-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>}
            {isLate ? (
              <div className="space-y-1"><Label htmlFor="abs-min">Minutos de atraso</Label><Input id="abs-min" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ""))} placeholder="Ej: 20" /></div>
            ) : (
              <div className="space-y-1">
                <Label htmlFor="abs-days">Días que cuenta</Label>
                <Input id="abs-days" inputMode="decimal" value={days} onChange={(e) => { setDays(e.target.value); setDaysTouched(true); }} aria-describedby="abs-days-help" />
                <p id="abs-days-help" className="text-xs text-muted-foreground">
                  {span > 0 ? `${span} ${span === 1 ? "día" : "días"} entre las fechas. ` : ""}
                  {type === "SICK_LEAVE" ? "Una licencia cuenta los días corridos." : type === "VACATION" ? "Vacaciones: de lunes a viernes; resta los feriados." : "Sin domingos. Medio día = 0,5."}
                </p>
              </div>
            )}
          </div>
          {(type === "SICK_LEAVE" || mode.kind === "justify" || document) && (
            <div className="space-y-1"><Label htmlFor="abs-doc">{type === "SICK_LEAVE" ? "N° de licencia" : "Respaldo"}</Label><Input id="abs-doc" value={document} onChange={(e) => setDocument(e.target.value)} placeholder={type === "SICK_LEAVE" ? "Ej: 12345678" : "Opcional"} maxLength={100} /></div>
          )}
          <div className="space-y-1"><Label htmlFor="abs-note">{mode.kind === "justify" ? "Justificación" : "Motivo"}</Label><Input id="abs-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Opcional" maxLength={300} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Guardando…" : mode.kind === "justify" ? "Justificar" : "Guardar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
