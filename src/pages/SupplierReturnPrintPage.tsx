import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { apiClient } from "@/api";
import { formatCurrency } from "@/utils/format";
import { returnReasonLabel } from "@/utils/supplierReturns";
import { Button } from "@/components/ui/button";

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });

/** Guía de devolución a proveedor (A4): acompaña la mercadería y la firma quien la retira. */
export default function SupplierReturnPrintPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ["supplier-return", id], queryFn: () => apiClient.getSupplierReturn(id!), enabled: !!id });
  const r = query.data;

  useEffect(() => {
    if (r) document.title = `Devolución ${r.number} · ${r.supplierName}`;
    return () => { document.title = "Retail Flow · Punto de venta"; };
  }, [r]);

  return (
    <div className="min-h-dvh bg-muted print:bg-white">
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <div className="print:hidden sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Button variant="ghost" size="sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/admin/devoluciones-proveedor"))}><ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />Volver</Button>
        <p className="text-sm text-muted-foreground hidden sm:block">Imprime dos copias: una para el proveedor y otra firmada para el local.</p>
        <Button size="sm" className="ml-auto" onClick={() => window.print()} disabled={!r}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Button>
      </div>
      {query.isPending && <p role="status" className="p-6 text-center text-muted-foreground">Cargando devolución…</p>}
      {query.isError && <p role="alert" className="p-6 text-center text-destructive">{query.error.message}</p>}
      {r && (
        <article className="mx-auto my-6 print:my-0 w-full max-w-[210mm] bg-white text-black shadow print:shadow-none p-8 sm:p-12 print:p-0 text-[13px] leading-relaxed" aria-label={`Devolución N° ${r.number}`}>
          <header className="flex flex-wrap items-start justify-between gap-6 border-b border-black/20 pb-4">
            <div>
              <p className="text-xl font-bold break-words">{r.company?.name ?? r.branchName}</p>
              {r.company?.rut && <p>RUT {r.company.rut}</p>}
              <p className="break-words">{r.branchName}{r.branchAddress && r.branchAddress !== "Sin dirección" ? ` · ${r.branchAddress}` : ""}</p>
            </div>
            <div className="text-right">
              <p className="text-xl font-bold tracking-wide">DEVOLUCIÓN A PROVEEDOR</p>
              <p className="text-lg">N° {r.number}</p>
              <p>Fecha: {new Date(r.createdAt).toLocaleDateString("es-CL", { timeZone: "America/Santiago" })}</p>
              {r.voidedAt && <p className="font-bold">ANULADA</p>}
            </div>
          </header>
          <section className="py-4 border-b border-black/20 grid gap-1 sm:grid-cols-2">
            <p><span className="text-black/60">Proveedor:</span> {r.supplierName}</p>
            <p><span className="text-black/60">RUT:</span> {r.supplierRut}</p>
            <p><span className="text-black/60">Factura de origen:</span> {r.invoiceNumber ?? "–"}</p>
            <p><span className="text-black/60">Motivo:</span> {returnReasonLabel(r.reason)}</p>
            {r.creditNoteNumber && <p><span className="text-black/60">Nota de crédito:</span> {r.creditNoteNumber}</p>}
            {r.notes && <p className="sm:col-span-2 break-words"><span className="text-black/60">Detalle:</span> {r.notes}</p>}
          </section>
          <table className="w-full mt-4 border-collapse">
            <thead>
              <tr className="border-b-2 border-black text-left">
                <th className="py-1.5 pr-2 w-16 text-right">Cant.</th>
                <th className="py-1.5 px-2">Producto</th>
                <th className="py-1.5 px-2">Código</th>
                <th className="py-1.5 px-2 text-right">Costo neto</th>
                <th className="py-1.5 pl-2 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={l.id} className="border-b border-black/15 align-top">
                  <td className="py-1.5 pr-2 text-right tabular-nums">{qty.format(l.quantity)}</td>
                  <td className="py-1.5 px-2 break-words">{l.productName}</td>
                  <td className="py-1.5 px-2 font-mono text-[11px] break-all">{l.sku}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums">{formatCurrency(l.unitCost)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{formatCurrency(l.subtotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 ml-auto w-full max-w-[260px] space-y-0.5">
            <div className="flex justify-between"><span>Neto</span><span className="tabular-nums">{formatCurrency(r.subtotal)}</span></div>
            <div className="flex justify-between"><span>IVA 19%</span><span className="tabular-nums">{formatCurrency(r.tax)}</span></div>
            <div className="flex justify-between border-t border-black pt-1 font-bold"><span>Total</span><span className="tabular-nums">{formatCurrency(r.total)}</span></div>
          </div>
          <div className="mt-16 grid grid-cols-2 gap-10 text-center">
            <div className="border-t border-black pt-1">Entrega (local)<br /><span className="text-black/60">{r.createdByName}</span></div>
            <div className="border-t border-black pt-1">Recibe (proveedor)<br /><span className="text-black/60">Nombre, RUT y fecha</span></div>
          </div>
          <p className="mt-8 text-[11px] text-black/60">Documento interno, no tributario. El proveedor debe emitir la nota de crédito por el total devuelto.</p>
        </article>
      )}
    </div>
  );
}
