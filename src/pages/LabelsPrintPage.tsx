import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/utils/format";
import { barcodeSvg, encodeBarcode } from "@/utils/barcode";
import { LABEL_LAYOUTS, readJob, type PrintLabel } from "@/utils/labels";

/**
 * Vista de impresión de etiquetas, fuera del menú para que salga limpia. Las medidas van en
 * milímetros: hay que imprimir al 100 % (sin "ajustar a la página") y sin márgenes.
 */
export default function LabelsPrintPage() {
  const job = useMemo(readJob, []);
  if (!job || !job.labels.length) {
    return (
      <div className="p-8 space-y-3">
        <p>No hay etiquetas para imprimir.</p>
        <Button asChild variant="outline"><Link to="/admin/etiquetas">Volver a etiquetas</Link></Button>
      </div>
    );
  }
  const spec = LABEL_LAYOUTS[job.layout];
  const roll = job.layout === "roll-50x30";
  // Las posiciones ya usadas de una hoja a medias quedan en blanco (null).
  const skip = roll ? 0 : Math.max(0, Math.min(spec.perPage - 1, Math.floor(job.skip ?? 0)));
  const cells: (PrintLabel | null)[] = [...Array.from({ length: skip }, () => null), ...job.labels];
  const pages: (PrintLabel | null)[][] = [];
  for (let i = 0; i < cells.length; i += spec.perPage) pages.push(cells.slice(i, i + spec.perPage));
  // Las hojas adhesivas tienen posiciones fijas: la grilla parte arriba, centrada en el sobrante.
  const rows = spec.perPage / spec.cols;
  const top = roll ? 0 : Math.max(0, (297 - rows * spec.h) / 2);
  // Escala del texto según el alto de la etiqueta (37 mm = base).
  const k = spec.h / 37;

  return (
    <div className="labels-print">
      <style>{`
        @page { size: ${roll ? `${spec.w}mm ${spec.h}mm` : "A4"}; margin: 0; }
        @media print { .no-print, [data-sonner-toaster] { display: none !important; } body { background: #fff !important; } .sheet { box-shadow: none !important; margin: 0 !important; } }
        .sheet { width: ${roll ? spec.w : 210}mm; height: ${roll ? spec.h : 297}mm; background: #fff; color: #000; margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0,0,0,.15);
          display: grid; grid-template-columns: repeat(${spec.cols}, ${spec.w}mm); grid-auto-rows: ${spec.h}mm; align-content: start; justify-content: center; padding-top: ${top}mm; box-sizing: border-box;
          page-break-after: always; break-after: page; overflow: hidden; }
        .label { box-sizing: border-box; padding: ${1.6 * k}mm ${2.2 * k}mm; display: flex; flex-direction: column; overflow: hidden; font-family: Arial, Helvetica, sans-serif; }
        .label .name { font-size: ${8.5 * k}pt; line-height: 1.15; font-weight: 600; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
        .label .variant { font-size: ${7 * k}pt; color: #333; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .label .price { font-size: ${20 * k}pt; font-weight: 800; line-height: 1.05; margin-top: auto; letter-spacing: -0.02em; }
        .label .price small { font-size: ${7 * k}pt; font-weight: 600; margin-left: 1mm; }
        .label .bc { height: ${8 * k}mm; margin-top: ${0.8 * k}mm; }
        .label .bc svg { width: 100%; height: 100%; display: block; }
        .label .code { font-size: ${6 * k}pt; text-align: center; letter-spacing: .05em; }
        .screen-only-outline .label { outline: 1px dashed #ccc; outline-offset: -1px; }
        @media print { .screen-only-outline .label { outline: none; } }
      `}</style>
      <div className="no-print sticky top-0 z-10 bg-background border-b p-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Button>
        <Button asChild variant="outline"><Link to="/admin/etiquetas">Volver</Link></Button>
        <p className="text-sm text-muted-foreground">
          {job.labels.length} etiquetas · {spec.name}{skip ? ` · empieza en la posición ${skip + 1}` : ""}. En el diálogo de impresión elige escala 100 % (no "ajustar") y márgenes "ninguno".
        </p>
      </div>
      <div className="py-6 bg-muted/40 print:p-0 print:bg-white screen-only-outline">
        {pages.map((page, p) => (
          <section key={p} className="sheet" aria-label={`Hoja ${p + 1}`}>
            {page.map((l, i) => (l ? <LabelCell key={i} label={l} /> : <div key={i} className="label" aria-hidden="true" />))}
          </section>
        ))}
      </div>
    </div>
  );
}

function LabelCell({ label }: { label: PrintLabel }) {
  const code = label.code ? encodeBarcode(label.code) : null;
  return (
    <div className="label">
      <div className="name">{label.name}</div>
      {label.variant && <div className="variant">{label.variant}</div>}
      <div className="price">{formatCurrency(label.price)}{label.unit && <small>/{label.unit.toLowerCase()}</small>}</div>
      {code && (
        <>
          {/* SVG generado por nosotros a partir del código: solo rectángulos, sin texto del usuario. */}
          <div className="bc" dangerouslySetInnerHTML={{ __html: barcodeSvg(code, 40) }} />
          <div className="code">{code.text}</div>
        </>
      )}
    </div>
  );
}
