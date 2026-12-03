import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { apiClient } from "@/api";
import { formatCurrency } from "@/utils/format";
import { fmtDay } from "@/utils/quotes";
import { Button } from "@/components/ui/button";

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });

/** Cotización en hoja carta/A4 para imprimir o guardar como PDF y mandar al cliente. */
export default function QuotePrintPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const quote = useQuery({ queryKey: ["quote", id], queryFn: () => apiClient.getQuote(id!), enabled: !!id });
  const q = quote.data;

  useEffect(() => {
    if (q) document.title = `Cotización ${q.number} · ${q.customerName || q.branchName}`;
    return () => { document.title = "Retail Flow · Punto de venta"; };
  }, [q]);

  const net = q ? Math.round(q.total / 1.19) : 0;
  return (
    <div className="min-h-dvh bg-muted print:bg-white">
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <div className="print:hidden sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Button variant="ghost" size="sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate(`/cotizaciones/${id}`))}><ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />Volver</Button>
        <p className="text-sm text-muted-foreground hidden sm:block">Para un PDF elige «Guardar como PDF» al imprimir.</p>
        <Button size="sm" className="ml-auto" onClick={() => window.print()} disabled={!q}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Button>
      </div>
      {quote.isPending && <p role="status" className="p-6 text-center text-muted-foreground">Cargando cotización…</p>}
      {quote.isError && <p role="alert" className="p-6 text-center text-destructive">{quote.error.message}</p>}
      {q && (
        <article className="mx-auto my-6 print:my-0 w-full max-w-[210mm] bg-white text-black shadow print:shadow-none p-8 sm:p-12 print:p-0 text-[13px] leading-relaxed" aria-label={`Cotización N° ${q.number}`}>
          <header className="flex flex-wrap items-start justify-between gap-6 border-b border-black/20 pb-4">
            <div>
              <p className="text-xl font-bold break-words">{q.company?.name ?? q.branchName}</p>
              {q.company?.rut && <p>RUT {q.company.rut}</p>}
              <p className="break-words">{q.branchName}{q.branchAddress && q.branchAddress !== "Sin dirección" ? ` · ${q.branchAddress}` : ""}</p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold tracking-wide">COTIZACIÓN</p>
              <p className="text-lg">N° {q.number}</p>
              <p>Fecha: {new Date(q.createdAt).toLocaleDateString("es-CL")}</p>
              <p>Válida hasta: <strong>{fmtDay(q.validUntil)}</strong></p>
            </div>
          </header>
          <section className="py-4 border-b border-black/20 grid gap-1 sm:grid-cols-2">
            <p><span className="text-black/60">Cliente:</span> {q.customerName || "–"}</p>
            {q.customerRut && <p><span className="text-black/60">RUT:</span> {q.customerRut}</p>}
            {(q.customerContact || q.customerPhone || q.customerEmail) && <p className="break-words"><span className="text-black/60">Contacto:</span> {q.customerContact || [q.customerPhone, q.customerEmail].filter(Boolean).join(" · ")}</p>}
            <p><span className="text-black/60">Atendido por:</span> {q.createdByName}</p>
          </section>
          <table className="w-full mt-4 border-collapse">
            <thead>
              <tr className="border-b-2 border-black text-left">
                <th className="py-1.5 pr-2 w-16 text-right">Cant.</th>
                <th className="py-1.5 px-2">Descripción</th>
                <th className="py-1.5 px-2 text-right">P. unitario</th>
                <th className="py-1.5 px-2 text-right">Descuento</th>
                <th className="py-1.5 pl-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {q.lines.map((l) => (
                <tr key={l.id} className="border-b border-black/10 align-top">
                  <td className="py-1.5 pr-2 text-right tabular-nums">{qty.format(l.quantity)}</td>
                  <td className="py-1.5 px-2 break-words">{l.description}<span className="block text-[11px] text-black/50">{l.sku}{l.priceSource === "WHOLESALE" ? " · precio mayorista" : ""}</span></td>
                  <td className="py-1.5 px-2 text-right tabular-nums">{formatCurrency(l.unitPrice)}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums">{l.discountAmount ? `−${formatCurrency(l.discountAmount)}` : ""}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{formatCurrency(l.subtotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ml-auto mt-4 w-64 space-y-1 tabular-nums">
            {q.discountTotal > 0 && <div className="flex justify-between"><dt>Descuentos</dt><dd>−{formatCurrency(q.discountTotal)}</dd></div>}
            <div className="flex justify-between"><dt>Neto</dt><dd>{formatCurrency(net)}</dd></div>
            <div className="flex justify-between"><dt>IVA 19%</dt><dd>{formatCurrency(q.total - net)}</dd></div>
            <div className="flex justify-between border-t border-black pt-1 text-lg font-bold"><dt>Total</dt><dd>{formatCurrency(q.total)}</dd></div>
          </dl>
          {q.notes && <section className="mt-6"><p className="font-semibold">Notas</p><p className="whitespace-pre-line break-words">{q.notes}</p></section>}
          <footer className="mt-8 border-t border-black/20 pt-3 text-[11px] text-black/60 space-y-0.5">
            <p>Precios en pesos chilenos con IVA incluido. Válida hasta la fecha indicada y sujeta a disponibilidad de stock.</p>
            <p>Este documento es una cotización y no es un documento tributario.</p>
          </footer>
        </article>
      )}
    </div>
  );
}
