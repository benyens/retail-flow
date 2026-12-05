import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, Eye, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import type { PayrollLine, PayrollMonth } from "@/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { exportCsv, selectClass } from "@/components/ui/data-tools";
import { formatCurrency } from "@/utils/format";
import { parsePesos } from "@/utils/expenses";
import { absenceLabel, advanceMethodLabel, advanceTypeLabel, dateRange, formatDays, monthLabel, payrollText, shortDate, errorText } from "@/utils/payroll";

/** Pre-liquidación del mes (solo administradores). No incluye imposiciones ni impuesto. */
export function PayrollTab({ branchId, month }: { branchId: string; month: string }) {
  const payroll = useQuery({ queryKey: ["payroll", branchId, month], queryFn: () => apiClient.getPayroll({ branchId, month }) });
  const [detailId, setDetailId] = useState<string | null>(null);
  const p = payroll.data;
  const detail = p?.lines.find((l) => l.employee.id === detailId) ?? null;
  const missing = p?.lines.filter((l) => l.missingSalary) ?? [];

  const copyAll = async () => {
    if (!p) return;
    const text = [`Pre-liquidación ${monthLabel(month)} · ${p.branchName}`, "(sin AFP, salud, seguro de cesantía ni impuesto)", "", ...p.lines.map(payrollText)].join("\n\n");
    try { await navigator.clipboard.writeText(text); toast.success("Copiado para el contador"); } catch { toast.error("No se pudo copiar"); }
  };
  const csv = () => {
    if (!p) return;
    exportCsv(`pre-liquidacion-${month}.csv`, [
      ["Empleado", "RUT", "Cargo", "Sueldo base", "Días trabajados", "Faltas sin justificar", "Licencia", "Permiso sin goce", "Vacaciones", "Atrasos (min)",
        "Sueldo proporcional", "Colación y movilización", "Bonos entregados", "Otros haberes", "Descuento atrasos", "Otros descuentos", "Anticipos", "Por pagar antes de imposiciones"],
      ...p.lines.map((l) => [l.employee.name, l.employee.rut, l.employee.position, l.employee.baseSalary ?? "", l.workedDays, l.unpaidDays.unjustified, l.unpaidDays.sickLeave,
        l.unpaidDays.unpaidLeave, l.vacationDays, l.lateMinutes, l.earnings.base, l.earnings.allowances, l.earnings.bonusesPaid, l.earnings.manual,
        l.deductions.late, l.deductions.manual, l.alreadyPaid.advances, l.balance]),
    ]);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground max-w-2xl">
          Lo que hay que pagar según la asistencia, los anticipos y los bonos del mes. Faltan AFP, salud, seguro de cesantía e impuesto: los calcula el contador en la liquidación oficial.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={copyAll} disabled={!p?.lines.length}><Copy className="h-4 w-4 mr-1" aria-hidden="true" />Copiar para el contador</Button>
          <Button variant="outline" size="sm" onClick={csv} disabled={!p?.lines.length}><Download className="h-4 w-4 mr-1" aria-hidden="true" />CSV</Button>
          <Button variant="outline" size="sm" asChild>
            <Link to={`/liquidacion/imprimir?local=${encodeURIComponent(branchId)}&mes=${month}`}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Link>
          </Button>
        </div>
      </div>

      {payroll.isPending && <p role="status" className="text-muted-foreground">Calculando…</p>}
      {payroll.isError && <p role="alert" className="text-destructive">{errorText(payroll.error, "No se pudo calcular")}</p>}

      {p && (
        <>
          {missing.length > 0 && (
            <div role="status" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
              {missing.map((l) => l.employee.name).join(", ")} {missing.length === 1 ? "no tiene" : "no tienen"} sueldo base: ponlo en la pestaña Equipo para calcular lo que corresponde.
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card><CardContent className="p-4">
              <p className="text-sm text-muted-foreground">Por pagar · {monthLabel(month)}</p>
              <p className="text-3xl font-bold tabular-nums">{formatCurrency(p.totals.balance)}</p>
              <p className="text-xs text-muted-foreground">Antes de imposiciones e impuesto</p>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <p className="text-sm text-muted-foreground">Ganado en el mes</p>
              <p className="text-2xl font-bold tabular-nums">{formatCurrency(p.totals.earnings)}</p>
              <p className="text-xs text-muted-foreground">Sueldo por días trabajados, colación y bonos</p>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <p className="text-sm text-muted-foreground">Ya entregado</p>
              <p className="text-2xl font-bold tabular-nums">{formatCurrency(p.totals.alreadyPaid)}</p>
              <p className="text-xs text-muted-foreground">Anticipos y bonos pagados</p>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <p className="text-sm text-muted-foreground">Descuentos</p>
              <p className="text-2xl font-bold tabular-nums">{formatCurrency(p.totals.deductions)}</p>
              <p className="text-xs text-muted-foreground">Atrasos y descuentos anotados</p>
            </CardContent></Card>
          </div>

          <Card className="border-0 shadow-none md:border md:shadow-sm bg-transparent md:bg-card">
            <CardContent className="p-0">
              <Table className="table-cards">
                <TableHeader>
                  <TableRow>
                    <TableHead>Empleado</TableHead><TableHead className="text-right">Días trabajados</TableHead><TableHead className="text-right">Ganado</TableHead>
                    <TableHead className="text-right">Descuentos</TableHead><TableHead className="text-right">Ya entregado</TableHead><TableHead className="text-right">Por pagar</TableHead>
                    <TableHead className="w-24"><span className="sr-only">Detalle</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {p.lines.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-8">No hay empleados activos en este local.</TableCell></TableRow>}
                  {p.lines.map((l) => (
                    <TableRow key={l.employee.id}>
                      <TableCell data-label="Empleado"><span className="font-medium">{l.employee.name}</span><span className="block text-xs text-muted-foreground">{l.employee.position}</span></TableCell>
                      <TableCell data-label="Días trabajados" className="text-right tabular-nums">{l.workedDays} de {l.periodDays}</TableCell>
                      <TableCell data-label="Ganado" className="text-right tabular-nums">{l.missingSalary ? <span className="text-warning">Sin sueldo</span> : formatCurrency(l.earnings.total)}</TableCell>
                      <TableCell data-label="Descuentos" className="text-right tabular-nums">{l.deductions.total ? `−${formatCurrency(l.deductions.total)}` : "–"}</TableCell>
                      <TableCell data-label="Ya entregado" className="text-right tabular-nums">{l.alreadyPaid.total ? `−${formatCurrency(l.alreadyPaid.total)}` : "–"}</TableCell>
                      <TableCell data-label="Por pagar" className="text-right tabular-nums font-semibold">{formatCurrency(l.balance)}</TableCell>
                      <TableCell data-label="">
                        <Button size="sm" variant="outline" onClick={() => setDetailId(l.employee.id)} aria-label={`Ver el detalle de ${l.employee.name}`}>
                          <Eye className="h-4 w-4 mr-1" aria-hidden="true" />Detalle
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}

      {detail && p && <PayrollDetail line={detail} payroll={p} onClose={() => setDetailId(null)} />}
    </div>
  );
}

function PayrollDetail({ line, payroll, onClose }: { line: PayrollLine; payroll: PayrollMonth; onClose: () => void }) {
  const queryClient = useQueryClient();
  const e = line.employee;
  const [kind, setKind] = useState<"EARNING" | "DEDUCTION">("EARNING");
  const [concept, setConcept] = useState("");
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll", payroll.branchId, payroll.month] });

  async function addItem() {
    const value = parsePesos(amount);
    if (!concept.trim()) { toast.error("Indica el concepto"); return; }
    if (!(value > 0)) { toast.error("Indica el monto"); return; }
    setSaving(true);
    try {
      await apiClient.createPayrollItem(e.id, { month: payroll.month, kind, concept: concept.trim(), amount: value });
      setConcept(""); setAmount("");
      await refresh();
    } catch (err) {
      toast.error(errorText(err, "No se pudo agregar"));
    } finally {
      setSaving(false);
    }
  }
  async function removeItem(id: string) {
    try { await apiClient.deletePayrollItem(id); await refresh(); } catch (err) { toast.error(errorText(err, "No se pudo quitar")); }
  }
  const row = (label: string, value: number, sign = "", strong = false) => (
    <div className={`flex justify-between gap-3 ${strong ? "font-semibold border-t pt-1" : ""}`}><span className="min-w-0">{label}</span><span className="tabular-nums whitespace-nowrap">{sign}{formatCurrency(value)}</span></div>
  );
  const u = line.unpaidDays;

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{e.name} · {monthLabel(line.month)}</DialogTitle>
          <DialogDescription>
            {e.position} · RUT {e.rut}{e.hireDate ? ` · ingresó el ${shortDate(e.hireDate)}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-2 text-sm">
          <section className="space-y-1">
            <h3 className="font-semibold">Asistencia</h3>
            <p>Trabajó <strong>{line.workedDays}</strong> de {line.periodDays} días</p>
            {!!u.unjustified && <p>Faltas sin justificar: {formatDays(u.unjustified)}</p>}
            {!!u.sickLeave && <p>Licencia médica: {formatDays(u.sickLeave)} <span className="text-muted-foreground">(los paga Fonasa o la isapre)</span></p>}
            {!!u.unpaidLeave && <p>Permiso sin goce: {formatDays(u.unpaidLeave)}</p>}
            {!!u.beforeHire && <p>Antes de ingresar: {formatDays(u.beforeHire)}</p>}
            {!!line.paidLeaveDays && <p>Permiso con goce: {formatDays(line.paidLeaveDays)} <span className="text-muted-foreground">(no se descuenta)</span></p>}
            {!!line.vacationDays && <p>Vacaciones: {formatDays(line.vacationDays)}</p>}
            {!!line.lateMinutes && <p>Atrasos: {line.lateMinutes} min a {formatCurrency(line.minuteValue)} el minuto</p>}
            {line.absences.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                {line.absences.map((a) => (
                  <li key={a.id}>{dateRange(a.startDate, a.endDate)} · {absenceLabel(a.type)}{a.type === "LATE" ? ` ${a.minutes} min` : ""}{a.document ? ` · ${a.document}` : ""}</li>
                ))}
              </ul>
            )}
          </section>
          <section className="space-y-1">
            <h3 className="font-semibold">Cálculo</h3>
            {line.missingSalary && <p className="text-warning">Sin sueldo base: ponlo en Equipo.</p>}
            {row(`Sueldo base (${line.workedDays} de ${line.periodDays} días)`, line.earnings.base)}
            {!!line.earnings.allowances && row("Colación y movilización", line.earnings.allowances)}
            {!!line.earnings.bonusesPaid && row("Bonos entregados", line.earnings.bonusesPaid)}
            {line.items.filter((i) => i.kind === "EARNING").map((i) => <div key={i.id}>{row(i.concept, i.amount)}</div>)}
            {row("Ganado", line.earnings.total, "", true)}
            {!!line.deductions.late && row(`Atrasos (${line.lateMinutes} min)`, line.deductions.late, "−")}
            {line.items.filter((i) => i.kind === "DEDUCTION").map((i) => <div key={i.id}>{row(i.concept, i.amount, "−")}</div>)}
            {line.advances.filter((a) => !a.voidedAt).map((a) => (
              <div key={a.id}>{row(`${advanceTypeLabel(a.type)} ${shortDate(a.paidAt)} (${advanceMethodLabel(a.method).toLowerCase()})`, a.amount, "−")}</div>
            ))}
            {row("Por pagar antes de imposiciones", line.balance, "", true)}
          </section>
        </div>

        <section className="space-y-2 border-t pt-3 text-sm">
          <h3 className="font-semibold">Haberes y descuentos a mano</h3>
          {line.items.length > 0 && (
            <ul className="space-y-1">
              {line.items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2">
                  <span>{i.kind === "EARNING" ? "Haber" : "Descuento"}: {i.concept}</span>
                  <span className="flex items-center gap-1 tabular-nums">{i.kind === "DEDUCTION" ? "−" : ""}{formatCurrency(i.amount)}
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => removeItem(i.id)} aria-label={`Quitar ${i.concept}`}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-2 sm:grid-cols-[9rem_1fr_8rem_auto] sm:items-end">
            <label className="grid gap-1 text-xs font-medium">
              Tipo
              <select className={selectClass} value={kind} onChange={(ev) => setKind(ev.target.value as "EARNING" | "DEDUCTION")}>
                <option value="EARNING">Haber</option><option value="DEDUCTION">Descuento</option>
              </select>
            </label>
            <div className="grid gap-1"><Label htmlFor="item-concept" className="text-xs">Concepto</Label><Input id="item-concept" value={concept} onChange={(ev) => setConcept(ev.target.value)} placeholder={kind === "EARNING" ? "Ej: bono por metas" : "Ej: compra de mercadería"} maxLength={120} /></div>
            <div className="grid gap-1"><Label htmlFor="item-amount" className="text-xs">Monto</Label><Input id="item-amount" inputMode="numeric" value={amount} onChange={(ev) => setAmount(ev.target.value)} placeholder="Ej: 15.000" /></div>
            <Button onClick={addItem} disabled={saving}>{saving ? "Agregando…" : "Agregar"}</Button>
          </div>
        </section>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" asChild>
            <Link to={`/liquidacion/imprimir?local=${encodeURIComponent(payroll.branchId)}&mes=${payroll.month}&empleado=${encodeURIComponent(e.id)}`}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Link>
          </Button>
          <Button variant="outline" onClick={async () => {
            try { await navigator.clipboard.writeText(payrollText(line)); toast.success("Copiado"); } catch { toast.error("No se pudo copiar"); }
          }}><Copy className="h-4 w-4 mr-1" aria-hidden="true" />Copiar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
