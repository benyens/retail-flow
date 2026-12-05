import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { apiClient } from "@/api";
import type { PayrollLine } from "@/types";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/utils/format";
import { absenceLabel, advanceMethodLabel, advanceTypeLabel, dateRange, formatDays, monthLabel, shortDate } from "@/utils/payroll";

/** Pre-liquidación en A4, una hoja por empleado (`empleado` = solo uno). Documento interno. */
export default function PayrollPrintPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const branchId = params.get("local") ?? "";
  const month = params.get("mes") ?? "";
  const only = params.get("empleado");
  const query = useQuery({ queryKey: ["payroll", branchId, month], queryFn: () => apiClient.getPayroll({ branchId, month }), enabled: !!branchId && !!month });
  const p = query.data;
  const lines = (p?.lines ?? []).filter((l) => !only || l.employee.id === only);

  useEffect(() => {
    if (p) document.title = `Pre-liquidación ${monthLabel(month)} · ${p.branchName}`;
    return () => { document.title = "Retail Flow · Punto de venta"; };
  }, [p, month]);

  return (
    <div className="min-h-dvh bg-muted print:bg-white">
      <style>{"@media print { @page { size: A4; margin: 14mm; } .payroll-sheet + .payroll-sheet { break-before: page; } }"}</style>
      <div className="print:hidden sticky top-0 z-10 flex items-center gap-2 border-b bg-background px-3 py-2">
        <Button variant="ghost" size="sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/admin/employees?tab=liquidaciones"))}>
          <ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />Volver
        </Button>
        <Button size="sm" className="ml-auto" onClick={() => window.print()} disabled={!lines.length}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Button>
      </div>
      {query.isPending && <p role="status" className="p-6 text-center text-muted-foreground">Cargando…</p>}
      {query.isError && <p role="alert" className="p-6 text-center text-destructive">{query.error.message}</p>}
      {p && lines.length === 0 && <p className="p-6 text-center text-muted-foreground">No hay nada que imprimir.</p>}
      {p && lines.map((l) => <Sheet key={l.employee.id} line={l} companyName={p.companyName} companyRut={p.companyRut} branchName={p.branchName} />)}
    </div>
  );
}

function Sheet({ line, companyName, companyRut, branchName }: { line: PayrollLine; companyName: string; companyRut: string; branchName: string }) {
  const e = line.employee;
  const u = line.unpaidDays;
  const row = (label: string, value: number, sign = "") => (
    <tr className="border-b border-black/15"><td className="py-1 pr-2">{label}</td><td className="py-1 text-right tabular-nums">{sign}{formatCurrency(value)}</td></tr>
  );
  const total = (label: string, value: number) => (
    <tr className="border-b-2 border-black font-bold"><td className="py-1 pr-2">{label}</td><td className="py-1 text-right tabular-nums">{formatCurrency(value)}</td></tr>
  );
  const earnings = line.items.filter((i) => i.kind === "EARNING");
  const deductions = line.items.filter((i) => i.kind === "DEDUCTION");
  const paid = line.advances.filter((a) => !a.voidedAt);
  return (
    <article className="payroll-sheet mx-auto my-6 print:my-0 w-full max-w-[210mm] bg-white text-black shadow print:shadow-none p-8 sm:p-12 print:p-0 text-[13px] leading-relaxed"
      aria-label={`Pre-liquidación de ${e.name}`}>
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-black/20 pb-4">
        <div>
          <p className="text-xl font-bold break-words">{companyName || branchName}</p>
          {companyRut && <p>RUT {companyRut}</p>}
          <p>{branchName}</p>
        </div>
        <div className="text-right">
          <p className="text-xl font-bold tracking-wide">PRE-LIQUIDACIÓN DE SUELDO</p>
          <p className="text-lg">{monthLabel(line.month).replace(/^./, (c) => c.toUpperCase())}</p>
        </div>
      </header>
      <section className="py-4 border-b border-black/20 grid gap-1 sm:grid-cols-2">
        <p><span className="text-black/60">Trabajador:</span> {e.name}</p>
        <p><span className="text-black/60">RUT:</span> {e.rut}</p>
        <p><span className="text-black/60">Cargo:</span> {e.position}</p>
        <p><span className="text-black/60">Ingreso:</span> {e.hireDate ? shortDate(e.hireDate) : "–"}</p>
        <p><span className="text-black/60">Sueldo base:</span> {e.baseSalary != null ? formatCurrency(e.baseSalary) : "sin definir"}</p>
        <p><span className="text-black/60">Días trabajados:</span> {line.workedDays} de {line.periodDays}</p>
      </section>
      <div className="grid gap-8 sm:grid-cols-2 mt-4">
        <section>
          <h2 className="font-bold mb-1">Haberes</h2>
          <table className="w-full border-collapse"><tbody>
            {row(`Sueldo base (${line.workedDays} de ${line.periodDays} días)`, line.earnings.base)}
            {!!line.earnings.allowances && row("Colación y movilización", line.earnings.allowances)}
            {!!line.earnings.bonusesPaid && row("Bonos entregados", line.earnings.bonusesPaid)}
            {earnings.map((i) => <tr key={i.id} className="border-b border-black/15"><td className="py-1 pr-2">{i.concept}</td><td className="py-1 text-right tabular-nums">{formatCurrency(i.amount)}</td></tr>)}
            {total("Total haberes", line.earnings.total)}
          </tbody></table>
        </section>
        <section>
          <h2 className="font-bold mb-1">Descuentos y ya entregado</h2>
          <table className="w-full border-collapse"><tbody>
            {!!line.deductions.late && row(`Atrasos (${line.lateMinutes} min)`, line.deductions.late, "−")}
            {deductions.map((i) => <tr key={i.id} className="border-b border-black/15"><td className="py-1 pr-2">{i.concept}</td><td className="py-1 text-right tabular-nums">−{formatCurrency(i.amount)}</td></tr>)}
            {paid.map((a) => (
              <tr key={a.id} className="border-b border-black/15">
                <td className="py-1 pr-2">{advanceTypeLabel(a.type)} {shortDate(a.paidAt)} ({advanceMethodLabel(a.method).toLowerCase()})</td>
                <td className="py-1 text-right tabular-nums">−{formatCurrency(a.amount)}</td>
              </tr>
            ))}
            {!line.deductions.total && !paid.length && <tr><td className="py-1 text-black/60" colSpan={2}>Sin descuentos ni anticipos</td></tr>}
            {total("Total", line.deductions.total + line.alreadyPaid.total)}
          </tbody></table>
        </section>
      </div>
      <div className="mt-6 ml-auto w-full max-w-[320px] border-2 border-black p-3 flex justify-between font-bold text-[15px]">
        <span>Por pagar antes de imposiciones</span><span className="tabular-nums">{formatCurrency(line.balance)}</span>
      </div>
      {(line.absences.length > 0 || u.beforeHire > 0) && (
        <section className="mt-6">
          <h2 className="font-bold mb-1">Asistencia del mes</h2>
          <ul className="space-y-0.5">
            {u.beforeHire > 0 && <li>Ingresó el {shortDate(e.hireDate!)}: {formatDays(u.beforeHire)} antes de ingresar</li>}
            {line.absences.map((a) => (
              <li key={a.id}>{dateRange(a.startDate, a.endDate)} · {absenceLabel(a.type)} · {a.type === "LATE" ? `${a.minutes} min` : formatDays(a.days)}{a.document ? ` · ${a.document}` : ""}{a.note ? ` · ${a.note}` : ""}</li>
            ))}
          </ul>
        </section>
      )}
      <p className="mt-10 text-[11px] text-black/60">
        Documento interno, no es la liquidación oficial: faltan las cotizaciones (AFP, salud, seguro de cesantía) y el impuesto, que calcula el contador.
        Los días se cuentan sobre 30; la licencia médica la paga Fonasa o la isapre.
      </p>
    </article>
  );
}
