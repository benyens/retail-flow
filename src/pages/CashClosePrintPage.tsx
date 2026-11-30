import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { apiClient } from "@/api";
import { formatCurrency, formatDateTime, getCashMovementConceptLabel } from "@/utils/format";
import { cardDifferenceLabel, countRows, differenceLabel } from "@/utils/cash";
import { Button } from "@/components/ui/button";

const WIDTH_PREF = "receipt_width";

/** Comprobante de cierre de caja (58/80 mm o "Guardar como PDF"), con el conteo de billetes y firmas. */
export default function CashClosePrintPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [width, setWidth] = useState<"58" | "80">(() => {
    try { return localStorage.getItem(WIDTH_PREF) === "58" ? "58" : "80"; } catch { return "80"; }
  });
  useEffect(() => { try { localStorage.setItem(WIDTH_PREF, width); } catch { /* sin almacenamiento */ } }, [width]);
  const summary = useQuery({ queryKey: ["cash-summary", id], queryFn: () => apiClient.getSessionSummary(id!), enabled: !!id });
  const s = summary.data;
  const session = s?.session;

  useEffect(() => {
    if (s) document.title = `Cierre de caja ${s.registerName ?? ""} · Retail Flow`;
    return () => { document.title = "Retail Flow · Punto de venta"; };
  }, [s]);

  const row = (label: string, value: string, bold = false) => (
    <p className={`flex justify-between gap-2 tabular-nums${bold ? " font-bold" : ""}`}><span>{label}</span><span>{value}</span></p>
  );
  const countBlock = (title: string, count?: Record<string, number>) => {
    const rows = countRows(count);
    if (!rows.length) return null;
    return (
      <>
        <hr className="my-2 border-dashed border-black" />
        <p className="font-bold">{title}</p>
        {rows.map((r) => row(`${formatCurrency(r.value)} x ${r.quantity}`, formatCurrency(r.subtotal)))}
      </>
    );
  };

  return (
    <div className="min-h-dvh bg-muted print:bg-white">
      <style>{`@media print { @page { size: ${width}mm auto; margin: 3mm; } }`}</style>
      <div className="print:hidden sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Button variant="ghost" size="sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/pos"))}><ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />Volver</Button>
        <div className="ml-auto flex items-center gap-2">
          <label className="text-sm text-muted-foreground" htmlFor="paper">Papel</label>
          <select id="paper" className="h-9 rounded-md border bg-background px-2 text-sm" value={width} onChange={(e) => setWidth(e.target.value as "58" | "80")}>
            <option value="80">80 mm</option><option value="58">58 mm</option>
          </select>
          <Button size="sm" onClick={() => window.print()} disabled={!s}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Button>
        </div>
      </div>

      {summary.isPending && <p role="status" className="p-6 text-center text-muted-foreground">Cargando cierre…</p>}
      {summary.isError && <p role="alert" className="p-6 text-center text-destructive">{summary.error.message}</p>}

      {s && session && (
        <article className="mx-auto my-4 print:my-0 bg-white text-black shadow print:shadow-none px-3 py-4 print:p-0 font-mono text-[12px] leading-snug"
          style={{ width: `${width}mm`, maxWidth: "100%" }} aria-label="Comprobante de cierre de caja">
          <header className="text-center space-y-0.5">
            <p className="font-bold text-[14px] uppercase">{session.status === "CLOSED" ? "Cierre de caja" : "Resumen de caja (abierta)"}</p>
            {s.branchName && <p className="break-words">{s.branchName}</p>}
            <p className="break-words">{[s.registerName, s.userName].filter(Boolean).join(" · ")}</p>
          </header>
          <hr className="my-2 border-dashed border-black" />
          {row("Apertura", formatDateTime(session.openedAt))}
          {session.closedAt && row("Cierre", formatDateTime(session.closedAt))}
          <hr className="my-2 border-dashed border-black" />
          {row("Fondo inicial", formatCurrency(session.initialFund))}
          {row("Ventas efectivo", formatCurrency(s.totalCashSales))}
          {row("Ventas tarjeta", formatCurrency(s.totalCardSales))}
          {row("Ventas transferencia", formatCurrency(s.totalTransferSales))}
          {!!s.totalOtherSales && row("Otros medios", formatCurrency(s.totalOtherSales))}
          {!!s.totalAccountSales && row("Fiado", formatCurrency(s.totalAccountSales))}
          {row(`Total ventas${s.totalTransactions ? ` (${s.totalTransactions} doc.)` : ""}`, formatCurrency(s.totalSales), true)}
          {s.movements.length > 0 && (
            <>
              <hr className="my-2 border-dashed border-black" />
              <p className="font-bold">Movimientos de caja</p>
              {s.movements.map((m) => (
                <p key={m.id} className="flex justify-between gap-2 tabular-nums">
                  <span className="break-words min-w-0">{getCashMovementConceptLabel(m.concept)}</span>
                  <span>{m.type === "OUT" ? "−" : "+"}{formatCurrency(m.amount)}</span>
                </p>
              ))}
            </>
          )}
          <hr className="my-2 border-dashed border-black" />
          {row("Efectivo esperado", formatCurrency(s.expectedCash))}
          {session.declaredCash != null && row("Efectivo contado", formatCurrency(session.declaredCash))}
          {session.difference != null && row("Diferencia", differenceLabel(session.difference, formatCurrency), true)}
          {session.cardExpected != null && (
            <>
              <hr className="my-2 border-dashed border-black" />
              {row(`Tarjetas sistema (${session.cardCount ?? 0} ${session.cardCount === 1 ? "pago" : "pagos"})`, formatCurrency(session.cardExpected))}
              {session.cardDeclared != null && row("Máquina de tarjetas", formatCurrency(session.cardDeclared))}
              {session.cardDifference != null && row("Tarjetas", cardDifferenceLabel(session.cardDifference, formatCurrency), true)}
            </>
          )}
          {countBlock("Conteo al cerrar", session.closingCount)}
          {countBlock("Conteo al abrir", session.openingCount)}
          {session.closingNotes && (
            <>
              <hr className="my-2 border-dashed border-black" />
              <p className="break-words">Nota: {session.closingNotes}</p>
            </>
          )}
          <div className="mt-8 space-y-8">
            <p className="border-t border-black pt-1 text-center">Firma cajero/a</p>
            <p className="border-t border-black pt-1 text-center">Firma encargado/a</p>
          </div>
        </article>
      )}
    </div>
  );
}
