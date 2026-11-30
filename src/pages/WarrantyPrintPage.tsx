import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { apiClient } from "@/api";
import { formatDateTime } from "@/utils/format";
import { CLAIM_STATUS, RESOLUTION_LABEL, dmy } from "@/utils/warranty";
import { Button } from "@/components/ui/button";

const WIDTH_PREF = "receipt_width";
const DOC: Record<string, string> = { BOLETA: "Boleta", FACTURA: "Factura" };

/** Orden de garantía para el cliente (58/80 mm o "Guardar como PDF"): lo que dejó, la falla y firmas. */
export default function WarrantyPrintPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [width, setWidth] = useState<"58" | "80">(() => {
    try { return localStorage.getItem(WIDTH_PREF) === "58" ? "58" : "80"; } catch { return "80"; }
  });
  useEffect(() => { try { localStorage.setItem(WIDTH_PREF, width); } catch { /* sin almacenamiento */ } }, [width]);
  const claim = useQuery({ queryKey: ["warranty-claim", id], queryFn: () => apiClient.getWarrantyClaim(id!), enabled: !!id });
  const c = claim.data;
  useEffect(() => {
    if (c) document.title = `Orden de garantía N° ${c.number} · Retail Flow`;
    return () => { document.title = "Retail Flow · Punto de venta"; };
  }, [c]);

  const row = (label: string, value: string, bold = false) => (
    <p className={`flex justify-between gap-2${bold ? " font-bold" : ""}`}><span className="shrink-0">{label}</span><span className="text-right break-words min-w-0">{value}</span></p>
  );
  const hr = <hr className="my-2 border-dashed border-black" />;

  return (
    <div className="min-h-dvh bg-muted print:bg-white">
      <style>{`@media print { @page { size: ${width}mm auto; margin: 3mm; } }`}</style>
      <div className="print:hidden sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Button variant="ghost" size="sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/garantias"))}><ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />Volver</Button>
        <div className="ml-auto flex items-center gap-2">
          <label className="text-sm text-muted-foreground" htmlFor="paper">Papel</label>
          <select id="paper" className="h-9 rounded-md border bg-background px-2 text-sm" value={width} onChange={(e) => setWidth(e.target.value as "58" | "80")}>
            <option value="80">80 mm</option><option value="58">58 mm</option>
          </select>
          <Button size="sm" onClick={() => window.print()} disabled={!c}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Button>
        </div>
      </div>

      {claim.isPending && <p role="status" className="p-6 text-center text-muted-foreground">Cargando orden…</p>}
      {claim.isError && <p role="alert" className="p-6 text-center text-destructive">{claim.error.message}</p>}

      {c && (
        <article className="mx-auto my-4 print:my-0 bg-white text-black shadow print:shadow-none px-3 py-4 print:p-0 font-mono text-[12px] leading-snug"
          style={{ width: `${width}mm`, maxWidth: "100%" }} aria-label="Orden de garantía">
          <header className="text-center space-y-0.5">
            <p className="font-bold text-[14px] uppercase">Orden de garantía</p>
            <p className="font-bold text-[16px]">N° {c.number}</p>
            <p className="break-words">{c.companyName}</p>
            <p>RUT {c.companyRut}</p>
            <p className="break-words">{c.branchName}{c.branchAddress ? ` · ${c.branchAddress}` : ""}</p>
          </header>
          {hr}
          {row("Recibido", formatDateTime(c.createdAt))}
          {row("Estado", CLAIM_STATUS[c.status].label)}
          {row("Atendió", c.createdByName)}
          {hr}
          <p className="font-bold">Cliente</p>
          <p className="break-words">{c.customerName}</p>
          {c.customerRut && <p>RUT {c.customerRut}</p>}
          {c.customerPhone && <p>Tel. {c.customerPhone}</p>}
          {hr}
          <p className="font-bold">Producto</p>
          <p className="break-words">{c.productName}</p>
          {c.serialNumber && <p className="break-all">N° serie: {c.serialNumber}</p>}
          {c.purchaseDate && <p>Compra: {dmy(c.purchaseDate)}{c.folio ? ` · ${DOC[c.docType ?? ""] ?? "Venta"} N° ${c.folio}` : ""}</p>}
          {c.warrantyUntil
            ? <p className="font-bold">{c.inWarranty ? `EN GARANTÍA (hasta ${dmy(c.warrantyUntil)})` : `FUERA DE GARANTÍA (venció ${dmy(c.warrantyUntil)})`}</p>
            : <p>Garantía: sin datos de la compra</p>}
          {hr}
          <p className="font-bold">Falla declarada</p>
          <p className="break-words whitespace-pre-wrap">{c.problem}</p>
          {c.accessories && <p className="break-words mt-1">Deja: {c.accessories}</p>}
          {c.resolution && (
            <>
              {hr}
              <p className="font-bold">Resolución</p>
              <p className="break-words">{RESOLUTION_LABEL[c.resolution]}{c.resolutionNotes ? `: ${c.resolutionNotes}` : ""}</p>
            </>
          )}
          {hr}
          <p>Presenta esta orden para retirar el producto. Te avisaremos cuando esté listo.</p>
          <div className="mt-8 space-y-8">
            <p className="border-t border-black pt-1 text-center">Firma cliente</p>
            <p className="border-t border-black pt-1 text-center">Firma local</p>
          </div>
        </article>
      )}
    </div>
  );
}
