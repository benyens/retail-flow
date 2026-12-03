import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Copy, Landmark } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import type { VatReport } from "@/types";
import { formatCurrency } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { localDay } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const PPM_PREF = "vat_ppm_rate";
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const monthName = (m: string) => { const [y, mm] = m.split("-").map(Number) as [number, number]; return `${MONTHS[mm - 1]} ${y}`; };
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const shiftMonth = (m: string, delta: number) => {
  const [y, mm] = m.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mm - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
/** "0,25" o "0.25" → 0.25 (tasa en %). */
const parseRate = (s: string) => { const n = Number(s.trim().replace(",", ".")); return s.trim() && Number.isFinite(n) && n >= 0 && n <= 30 ? n : null; };

function vatText(v: VatReport, ppm: number | null, rate: number | null) {
  const line = (label: string, n: number) => `${label}: ${formatCurrency(n)}`;
  return [
    `IVA estimado ${monthName(v.month)} (${v.branches.map((b) => b.name).join(", ")})`,
    "",
    line(`Boletas (${v.sales.boletas.count}) IVA`, v.sales.boletas.tax),
    line(`Facturas (${v.sales.facturas.count}) IVA`, v.sales.facturas.tax),
    line(`Notas de crédito (${v.sales.creditNotes.count}) IVA`, -v.sales.creditNotes.tax),
    line("Débito fiscal", v.debit),
    ...(v.supplierReturns?.count
      ? [line(`Facturas de compra (${v.purchases.count}) IVA`, v.purchases.tax), line(`Devoluciones a proveedor (${v.supplierReturns.count}) IVA`, -v.supplierReturns.tax), line("Crédito fiscal", v.credit)]
      : [line(`Facturas de compra (${v.purchases.count}) IVA crédito`, v.credit)]),
    v.result >= 0 ? line("IVA a pagar", v.result) : line("Remanente a favor", -v.result),
    line("Ventas netas (sin IVA)", v.netSales),
    ...(ppm != null && rate != null ? [line(`PPM ${String(rate).replace(".", ",")}%`, ppm)] : []),
    "",
    "Calculado con lo registrado en el sistema; no reemplaza el F29.",
  ].join("\n");
}

/** IVA estimado del mes para conversarlo con el contador (débito de ventas − crédito de compras). */
export default function VatPage() {
  const thisMonth = localDay().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [rateText, setRateText] = useState(() => { try { return localStorage.getItem(PPM_PREF) ?? ""; } catch { return ""; } });
  useEffect(() => { try { localStorage.setItem(PPM_PREF, rateText); } catch { /* sin almacenamiento */ } }, [rateText]);
  const report = useQuery({ queryKey: ["vat", month], queryFn: () => apiClient.getVatReport(month) });
  const v = report.data;
  const rate = parseRate(rateText);
  const ppm = v && rate != null ? Math.round(Math.max(0, v.netSales) * rate / 100) : null;
  const maxBar = v ? Math.max(1, ...v.history.map((h) => Math.max(h.debit, h.credit))) : 1;

  const copy = async () => {
    if (!v) return;
    try { await navigator.clipboard.writeText(vatText(v, ppm, rate)); toast.success("Copiado para el contador"); }
    catch { toast.error("No se pudo copiar"); }
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5 max-w-5xl">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Landmark className="h-6 w-6" aria-hidden="true" />IVA del mes</h1>
          <p className="text-muted-foreground">Estimación con lo registrado en el sistema{v?.branches.length ? ` · ${v.branches.map((b) => b.name).join(", ")}` : ""}.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Mes anterior" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <Input type="month" className="w-44" value={month} max={thisMonth} aria-label="Mes" onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <Button variant="outline" size="icon" aria-label="Mes siguiente" disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
          <Button variant="outline" size="sm" onClick={copy} disabled={!v}><Copy className="h-4 w-4" aria-hidden="true" />Copiar para el contador</Button>
        </div>
      </header>

      {report.isPending && <p role="status" className="text-muted-foreground">Calculando…</p>}
      {report.isError && <p role="alert" className="text-destructive">No se pudo calcular. {report.error instanceof Error ? report.error.message : ""}</p>}

      {v && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className={cn(v.result > 0 ? "border-amber-300" : "border-emerald-300")}><CardContent className="p-4">
              <p className="text-sm text-muted-foreground">{v.result >= 0 ? "IVA a pagar" : "Remanente a favor"} · {monthName(v.month)}</p>
              <p className="text-3xl font-bold tabular-nums">{formatCurrency(Math.abs(v.result))}</p>
              <p className="text-xs text-muted-foreground">{v.result >= 0 ? "Débito − crédito" : "El crédito superó al débito: pasa al mes siguiente"}</p>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <p className="text-sm text-muted-foreground">IVA de ventas (débito)</p>
              <p className="text-2xl font-bold tabular-nums">{formatCurrency(v.debit)}</p>
              <p className="text-xs text-muted-foreground">Ventas netas {formatCurrency(v.netSales)}</p>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <p className="text-sm text-muted-foreground">IVA de compras (crédito)</p>
              <p className="text-2xl font-bold tabular-nums">{formatCurrency(v.credit)}</p>
              <p className="text-xs text-muted-foreground">{v.purchases.count} factura{v.purchases.count === 1 ? "" : "s"} de compra · neto {formatCurrency(v.purchases.net)}{v.supplierReturns?.count ? ` · menos ${formatCurrency(v.supplierReturns.tax)} de devoluciones` : ""}</p>
            </CardContent></Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card><CardContent className="p-4 space-y-2">
              <h2 className="font-semibold">Detalle del mes</h2>
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground"><tr><th className="py-1 font-normal">Documento</th><th className="py-1 font-normal text-right">Cant.</th><th className="py-1 font-normal text-right">Neto</th><th className="py-1 font-normal text-right">IVA</th></tr></thead>
                <tbody className="tabular-nums">
                  <tr className="border-t"><td className="py-1">Boletas</td><td className="text-right">{v.sales.boletas.count}</td><td className="text-right">{formatCurrency(v.sales.boletas.net)}</td><td className="text-right">{formatCurrency(v.sales.boletas.tax)}</td></tr>
                  <tr className="border-t"><td className="py-1">Facturas</td><td className="text-right">{v.sales.facturas.count}</td><td className="text-right">{formatCurrency(v.sales.facturas.net)}</td><td className="text-right">{formatCurrency(v.sales.facturas.tax)}</td></tr>
                  <tr className="border-t"><td className="py-1">Notas de crédito</td><td className="text-right">{v.sales.creditNotes.count}</td><td className="text-right">−{formatCurrency(v.sales.creditNotes.net)}</td><td className="text-right">−{formatCurrency(v.sales.creditNotes.tax)}</td></tr>
                  <tr className="border-t font-medium"><td className="py-1">Débito fiscal</td><td /><td className="text-right">{formatCurrency(v.netSales)}</td><td className="text-right">{formatCurrency(v.debit)}</td></tr>
                  <tr className="border-t"><td className="py-1">Facturas de compra</td><td className="text-right">{v.purchases.count}</td><td className="text-right">{formatCurrency(v.purchases.net)}</td><td className="text-right">{formatCurrency(v.purchases.tax)}</td></tr>
                  {!!v.supplierReturns?.count && (
                    <>
                      <tr className="border-t"><td className="py-1">Devoluciones a proveedor</td><td className="text-right">{v.supplierReturns.count}</td><td className="text-right">−{formatCurrency(v.supplierReturns.net)}</td><td className="text-right">−{formatCurrency(v.supplierReturns.tax)}</td></tr>
                      <tr className="border-t font-medium"><td className="py-1">Crédito fiscal</td><td /><td /><td className="text-right">{formatCurrency(v.credit)}</td></tr>
                    </>
                  )}
                </tbody>
              </table>
              <div className="flex flex-wrap items-end gap-3 border-t pt-3">
                <div className="space-y-1">
                  <label htmlFor="ppm-rate" className="text-xs font-medium">Tasa de PPM (%)</label>
                  <Input id="ppm-rate" inputMode="decimal" className="w-28" value={rateText} onChange={(e) => setRateText(e.target.value)} placeholder="Ej.: 0,25" aria-invalid={!!rateText.trim() && rate == null} />
                </div>
                <p className="text-sm pb-2">{ppm != null ? <>PPM estimado <strong className="tabular-nums">{formatCurrency(ppm)}</strong>{v.result > 0 && <> · total aprox. <strong className="tabular-nums">{formatCurrency(v.result + ppm)}</strong></>}</> : <span className="text-muted-foreground">Pregúntale la tasa a tu contador (se guarda en este equipo).</span>}</p>
              </div>
            </CardContent></Card>

            <Card><CardContent className="p-4 space-y-3">
              <h2 className="font-semibold">Últimos 6 meses</h2>
              <ul className="space-y-2 text-sm">
                {v.history.map((h) => (
                  <li key={h.month}>
                    <div className="flex justify-between gap-2">
                      <button type="button" className={cn("hover:underline", h.month === v.month && "font-semibold")} onClick={() => setMonth(h.month)}>{capital(monthName(h.month))}</button>
                      <span className="tabular-nums">{h.result >= 0 ? formatCurrency(h.result) : `${formatCurrency(-h.result)} a favor`}</span>
                    </div>
                    <div className="mt-1 space-y-0.5" aria-hidden="true">
                      <div className="h-1.5 rounded-full bg-amber-500/80" style={{ width: `${Math.max(1, Math.round((h.debit / maxBar) * 100))}%` }} />
                      <div className="h-1.5 rounded-full bg-emerald-500/80" style={{ width: `${Math.max(1, Math.round((h.credit / maxBar) * 100))}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground"><span className="inline-block h-2 w-3 rounded bg-amber-500/80 align-middle" /> débito (ventas) · <span className="inline-block h-2 w-3 rounded bg-emerald-500/80 align-middle" /> crédito (compras)</p>
            </CardContent></Card>
          </div>

          {v.byBranch.length > 1 && (
            <Card><CardContent className="p-4 space-y-2">
              <h2 className="font-semibold">Por local</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground"><tr><th className="py-1 font-normal">Local</th><th className="py-1 font-normal text-right">Ventas netas</th><th className="py-1 font-normal text-right">Débito</th><th className="py-1 font-normal text-right">Crédito</th><th className="py-1 font-normal text-right">Diferencia</th></tr></thead>
                  <tbody className="tabular-nums">
                    {v.byBranch.map((b) => (
                      <tr key={b.branchId} className="border-t"><td className="py-1">{b.branchName}</td><td className="text-right">{formatCurrency(b.netSales)}</td><td className="text-right">{formatCurrency(b.debit)}</td><td className="text-right">{formatCurrency(b.credit)}</td><td className="text-right">{formatCurrency(b.result)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent></Card>
          )}

          <details className="rounded-md border bg-muted/30 px-4 py-2 text-sm">
            <summary className="cursor-pointer font-medium">Cómo se calcula y qué no incluye</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>Débito: IVA de las boletas y facturas emitidas en el mes (hora de Chile) menos el de las notas de crédito. Las ventas anuladas no cuentan.</li>
              <li>Crédito: IVA de las facturas de compra ingresadas en el sistema, según su fecha, menos el de las devoluciones a proveedor del mes (las notas de crédito que debe emitir el proveedor).</li>
              <li>No incluye gastos con factura que no se ingresaron como compra (luz, internet, arriendo con IVA), retenciones ni otros impuestos.</li>
              <li>Es una guía para conversar con tu contador: la declaración (F29) la hace él con los documentos del SII.</li>
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
