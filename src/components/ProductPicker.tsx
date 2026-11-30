import { useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { VariantWithProduct } from "@/types";
import { Input } from "@/components/ui/input";
import BarcodeScanButton from "@/components/BarcodeScanButton";
import { toast } from "sonner";
import { codeCandidates } from "@/utils/barcode";

const qtyFmt = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });

export const productLabel = (v: VariantWithProduct) =>
  v.name && v.name !== "Única" && v.name !== v.product?.name ? `${v.product?.name ?? v.name} · ${v.name}` : v.product?.name ?? v.name;

/**
 * Buscador de productos para traslados y conteos. Enter con un código exacto (barras o
 * SKU) lo elige directo —así funcionan las pistolas lectoras, que "escriben" el código y
 * Enter—; acepta "12*código" para indicar cantidad. También lee con la cámara.
 */
export default function ProductPicker({ variants, stock, onPick, placeholder = "Escanea o busca…", autoFocus }: {
  variants: VariantWithProduct[];
  /** Stock del local por variante, para mostrar disponibilidad. */
  stock?: Map<string, number>;
  onPick: (variant: VariantWithProduct, quantity: number) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => {
    const m = query.trim().match(/^(\d+(?:[.,]\d+)?)\s*\*\s*(.+)$/);
    return m ? { qty: Number(m[1]!.replace(",", ".")), text: m[2]!.trim() } : { qty: 1, text: query.trim() };
  }, [query]);

  const exact = (code: string) => {
    const codes = codeCandidates(code);
    return variants.find((v) => codes.includes((v.barcode ?? "").toLowerCase())) ?? variants.find((v) => v.sku.toLowerCase() === code.trim().toLowerCase());
  };

  const results = useMemo(() => {
    const q = parsed.text.toLowerCase();
    if (q.length < 2) return [];
    return variants.filter((v) =>
      productLabel(v).toLowerCase().includes(q) || v.sku.toLowerCase().includes(q) || (v.barcode ?? "").includes(parsed.text),
    ).slice(0, 8);
  }, [variants, parsed.text]);

  const pick = (v: VariantWithProduct, qty = parsed.qty) => {
    onPick(v, qty);
    setQuery("");
    inputRef.current?.focus();
  };

  const onEnter = () => {
    const match = exact(parsed.text) ?? (results.length === 1 ? results[0] : undefined);
    if (match) pick(match);
    else if (parsed.text) toast.info(results.length ? "Hay varios productos: elige uno de la lista" : `No hay un producto con "${parsed.text}"`);
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Input ref={inputRef} type="search" enterKeyHint="enter" autoComplete="off" spellCheck={false} autoFocus={autoFocus}
            aria-label="Buscar o escanear producto" placeholder={placeholder} className="pl-8 h-11"
            value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } }} />
        </div>
        <BarcodeScanButton className="h-11" onDetected={(code) => {
          const match = exact(code);
          if (match) pick(match, 1);
          else { setQuery(code); toast.info(`No hay un producto con el código ${code}`); }
        }} />
      </div>
      {results.length > 0 && (
        <ul className="rounded-md border divide-y max-h-64 overflow-auto" aria-label="Resultados">
          {results.map((v) => (
            <li key={v.id}>
              <button type="button" onClick={() => pick(v)}
                className="w-full text-left px-3 py-2 hover:bg-muted/60 flex items-center justify-between gap-3 focus-visible:outline-none focus-visible:bg-muted">
                <span className="min-w-0">
                  <span className="block truncate">{productLabel(v)}</span>
                  <span className="block text-xs text-muted-foreground font-mono truncate">{v.sku}{v.barcode ? ` · ${v.barcode}` : ""}</span>
                </span>
                {stock && <span className="text-xs text-muted-foreground tabular-nums shrink-0">Stock {qtyFmt.format(stock.get(v.id) ?? 0)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">Enter agrega el producto con ese código. Usa <span className="font-mono">5*código</span> para varias unidades.</p>
    </div>
  );
}
