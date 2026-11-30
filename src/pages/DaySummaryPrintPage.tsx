import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { apiClient } from "@/api";
import { formatCurrency, getCashMovementConceptLabel, getPaymentMethodLabel } from "@/utils/format";
import { PAYMENT_ORDER, cashDiff, longDate } from "@/utils/daySummary";
import { Button } from "@/components/ui/button";
import { lossReasonLabel } from "@/utils/stockLosses";

const PAPER_PREF = "day_summary_paper";
const time = (iso: string) => new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const qty = (n: number) => n.toLocaleString("es-CL", { maximumFractionDigits: 3 });

/** Resumen del día para imprimir en rollo de 80 mm o en hoja A4 (o guardar como PDF). */
export default function DaySummaryPrintPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const branchId = params.get("local") ?? "";
  const date = params.get("fecha") ?? "";
  const [paper, setPaper] = useState<"80" | "A4">(() => {
    try { return localStorage.getItem(PAPER_PREF) === "A4" ? "A4" : "80"; } catch { return "80"; }
  });
  useEffect(() => { try { localStorage.setItem(PAPER_PREF, paper); } catch { /* sin almacenamiento */ } }, [paper]);
  const summary = useQuery({
    queryKey: ["day-summary", branchId, date],
    queryFn: () => apiClient.getDaySummary(branchId, date),
    enabled: !!branchId && /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const s = summary.data;
  useEffect(() => {
    if (s) document.title = `Resumen ${s.branchName} ${date} · Retail Flow`;
    return () => { document.title = "Retail Flow · Punto de venta"; };
  }, [s, date]);

  const row = (label: string, value: string, bold = false) => (
    <p className={`flex justify-between gap-2${bold ? " font-bold" : ""}`}><span className="min-w-0 break-words">{label}</span><span className="shrink-0 text-right">{value}</span></p>
  );
  const hr = <hr className="my-2 border-dashed border-black" />;
  const width = paper === "A4" ? "190mm" : "80mm";

  return (
    <div className="min-h-dvh bg-muted print:bg-white">
      <style>{`@media print { @page { size: ${paper === "A4" ? "A4" : "80mm auto"}; margin: ${paper === "A4" ? "12mm" : "3mm"}; } }`}</style>
      <div className="print:hidden sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Button variant="ghost" size="sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/admin/resumen-dia"))}><ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />Volver</Button>
        <div className="ml-auto flex items-center gap-2">
          <label className="text-sm text-muted-foreground" htmlFor="paper">Papel</label>
          <select id="paper" className="h-9 rounded-md border bg-background px-2 text-sm" value={paper} onChange={(e) => setPaper(e.target.value as "80" | "A4")}>
            <option value="80">Rollo 80 mm</option><option value="A4">Hoja A4</option>
          </select>
          <Button size="sm" onClick={() => window.print()} disabled={!s}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Button>
        </div>
      </div>

      {summary.isPending && <p role="status" className="p-6 text-center text-muted-foreground">Cargando resumen…</p>}
      {summary.isError && <p role="alert" className="p-6 text-center text-destructive">{summary.error.message}</p>}

      {s && (
        <article className={`mx-auto my-4 print:my-0 bg-white text-black shadow print:shadow-none px-3 py-4 print:p-0 ${paper === "A4" ? "text-[13px]" : "font-mono text-[12px]"} leading-snug`}
          style={{ width, maxWidth: "100%" }} aria-label="Resumen del día">
          <header className="text-center space-y-0.5">
            <p className="font-bold text-[15px] uppercase">Resumen del día</p>
            <p className="font-bold">{s.branchName}</p>
            <p>{longDate(s.date)}</p>
            <p className="text-[11px]">Impreso {new Date().toLocaleString("es-CL", { timeZone: "America/Santiago" })}</p>
          </header>
          {hr}
          {row("Venta neta", formatCurrency(s.sales.net), true)}
          {row(`Boletas/facturas (${s.sales.tickets})`, formatCurrency(s.sales.gross))}
          {row("Ticket promedio", formatCurrency(s.sales.average))}
          {!!s.sales.refunds && row("Devoluciones", `−${formatCurrency(s.sales.refunds)}`)}
          {!!s.sales.voidedCount && row(`Anuladas (${s.sales.voidedCount})`, formatCurrency(s.sales.voidedTotal))}
          {!!s.sales.discounts && row("Descuentos (a mano / promo)", `${formatCurrency(s.sales.manualDiscounts)} / ${formatCurrency(s.sales.promoDiscounts)}`)}
          {row("Neto sin IVA / IVA", `${formatCurrency(s.sales.netWithoutTax)} / ${formatCurrency(s.sales.tax)}`)}
          {!!s.profit.netRevenue && row(`Ganancia bruta est.${s.profit.marginPct != null ? ` (${s.profit.marginPct}%)` : ""}`, formatCurrency(s.profit.profit))}
          {hr}
          <p className="font-bold">Medios de pago</p>
          {PAYMENT_ORDER.filter((m) => s.payments[m]).map((m) => <div key={m}>{row(getPaymentMethodLabel(m), formatCurrency(s.payments[m]))}</div>)}
          {!PAYMENT_ORDER.some((m) => s.payments[m]) && <p>Sin ventas.</p>}
          {hr}
          <p className="font-bold">Cajas</p>
          {s.sessions.length ? s.sessions.map((c) => (
            <div key={c.id} className="mb-1">
              <p>{c.registerName} · {c.userName} · {time(c.openedAt)}–{c.closedAt ? time(c.closedAt) : "abierta"}</p>
              {c.status === "CLOSED" && c.difference != null
                ? <p className="pl-2">Efectivo {formatCurrency(c.declaredCash ?? 0)} de {formatCurrency(c.expectedCash)}: {cashDiff(c.difference)}{c.cardDifference != null ? ` · tarjetas ${Math.round(c.cardDifference) === 0 ? "cuadran" : `${c.cardDifference > 0 ? "+" : "−"}${formatCurrency(Math.abs(c.cardDifference))}`}` : ""}</p>
                : <p className="pl-2">Efectivo esperado {formatCurrency(c.expectedCash)}</p>}
            </div>
          )) : <p>No se abrieron cajas.</p>}
          {(s.movements.items.length > 0 || s.expenses.items.length > 0) && (
            <>
              {hr}
              <p className="font-bold">Movimientos y gastos</p>
              {s.movements.items.map((m, i) => <div key={i}>{row(`${time(m.createdAt)} ${getCashMovementConceptLabel(m.concept)}${m.reason ? `: ${m.reason}` : ""}`, `${m.type === "OUT" ? "−" : "+"}${formatCurrency(m.amount)}`)}</div>)}
              {s.expenses.items.map((e, i) => <div key={`e${i}`}>{row(`Gasto: ${e.description}`, formatCurrency(e.amount))}</div>)}
            </>
          )}
          {!!s.losses?.count && (
            <>
              {hr}
              <p className="font-bold">Mermas ({s.losses.count})</p>
              {s.losses.items.map((l, i) => <div key={i}>{row(`${l.productName} × ${qty(l.quantity)} · ${lossReasonLabel(l.reason)}`, l.value != null ? formatCurrency(l.value) : "s/costo")}</div>)}
              {row("Total a costo", formatCurrency(s.losses.value), true)}
            </>
          )}
          {(s.account.charged > 0 || s.account.paid > 0) && (<>{hr}{row("Fiado vendido / abonado", `${formatCurrency(s.account.charged)} / ${formatCurrency(s.account.paid)}`)}</>)}
          {s.products.length > 0 && (
            <>
              {hr}
              <p className="font-bold">Más vendidos (neto)</p>
              {s.products.map((p, i) => <div key={i}>{row(`${i + 1}. ${p.label} × ${qty(p.units)}`, formatCurrency(p.netRevenue))}</div>)}
            </>
          )}
          {s.cashiers.length > 0 && (
            <>
              {hr}
              <p className="font-bold">Cajeros</p>
              {s.cashiers.map((c) => <div key={c.userId}>{row(`${c.name} (${c.tickets})`, formatCurrency(c.total))}</div>)}
            </>
          )}
          {hr}
          <p className="text-center text-[11px]">Documento interno, no tributario.</p>
        </article>
      )}
    </div>
  );
}
