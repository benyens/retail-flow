import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ClipboardList, Copy, MessageCircle } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { ReorderGroup, ReorderItem } from "@/types";
import { formatCurrency } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Filter, exportCsv, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 2 });
const whatsappNumber = (phone?: string) => {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (/^9\d{8}$/.test(digits)) return `56${digits}`;
  if (/^569\d{8}$/.test(digits)) return digits;
  return null;
};

/** Qué comprarle a cada proveedor según lo que se vende y el stock mínimo. Editable antes de enviar. */
export default function ReorderPage() {
  const { selectedBranch } = useApp();
  const [days, setDays] = useState(30);
  const [cover, setCover] = useState(14);
  const report = useQuery({
    queryKey: ["reorder", selectedBranch?.id, days, cover],
    queryFn: () => apiClient.getReorderSuggestions(selectedBranch!.id, days, cover),
    enabled: !!selectedBranch,
  });
  // Cantidades editadas y productos quitados del pedido (por variante).
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  useEffect(() => { setEdits({}); setExcluded(new Set()); }, [report.data]);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const groups = report.data?.groups ?? [];
  const amount = (i: ReorderItem) => edits[i.variantId] ?? i.suggested;
  const chosen = (g: ReorderGroup) => g.items.filter((i) => !excluded.has(i.variantId) && amount(i) > 0);
  const cost = (g: ReorderGroup) => chosen(g).reduce((s, i) => s + (i.unitCost == null ? 0 : Math.round(i.unitCost * amount(i))), 0);

  const orderText = (g: ReorderGroup) => [
    `Pedido para ${g.supplierId ? g.supplierName : "proveedor"} — ${selectedBranch.name} (${new Date().toLocaleDateString("es-CL")})`,
    ...chosen(g).map((i) => `• ${qty.format(amount(i))} ${i.unit === "UN" ? "×" : i.unit.toLowerCase()} ${i.name}${i.barcode ? ` (${i.barcode})` : ` (${i.sku})`}`),
    "¡Gracias!",
  ].join("\n");
  const copy = (g: ReorderGroup) =>
    navigator.clipboard?.writeText(orderText(g)).then(() => toast.success("Pedido copiado"), () => toast.error("No se pudo copiar"));
  const csv = (g: ReorderGroup) => exportCsv(`pedido_${g.supplierName.replace(/\W+/g, "_")}.csv`, [
    ["Producto", "SKU", "Código de barras", "Cantidad", "Unidad", "Costo neto unitario", "Costo neto total"],
    ...chosen(g).map((i) => [i.name, i.sku, i.barcode ?? "", amount(i), i.unit, i.unitCost ?? "", i.unitCost == null ? "" : Math.round(i.unitCost * amount(i))]),
  ]);

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5 max-w-5xl">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><ClipboardList className="h-6 w-6" aria-hidden="true" />Pedido sugerido</h1>
        <p className="text-muted-foreground">{selectedBranch.name}</p>
      </header>

      <Card>
        <CardContent className="pt-6 space-y-3">
          <div className="flex flex-wrap gap-3 items-end">
            <Filter label="Según las ventas de los últimos">
              <select className={cn(selectClass, "w-40")} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} días</option>)}
              </select>
            </Filter>
            <Filter label="Para que alcance">
              <select className={cn(selectClass, "w-40")} value={cover} onChange={(e) => setCover(Number(e.target.value))}>
                {[7, 14, 21, 30, 45].map((d) => <option key={d} value={d}>{d} días</option>)}
              </select>
            </Filter>
          </div>
          <p className="text-sm text-muted-foreground">
            Sugiere lo necesario para {cover} días al ritmo de venta, y nunca menos que el stock mínimo; descuenta lo que viene
            en traslados. Se agrupa por el último proveedor al que se le compró. Puedes cambiar cantidades o quitar productos.
          </p>
        </CardContent>
      </Card>

      {report.isPending && <p role="status" className="text-muted-foreground">Calculando…</p>}
      {report.isError && <p role="alert" className="text-destructive">{report.error.message}</p>}
      {report.data && !groups.length && (
        <p className="text-sm text-muted-foreground py-4">No hay nada que pedir: todo lo que se vende alcanza para {cover} días y está sobre su mínimo.</p>
      )}

      {groups.map((g) => {
        const phone = whatsappNumber(g.supplierPhone);
        return (
          <Card key={g.supplierId ?? "none"}>
            <CardHeader className="pb-3 flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle className="text-base">{g.supplierName}</CardTitle>
                <p className="text-sm text-muted-foreground">{chosen(g).length} productos · costo neto aprox. <span className="tabular-nums">{formatCurrency(cost(g))}</span>{g.supplierPhone ? ` · ${g.supplierPhone}` : ""}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => copy(g)} disabled={!chosen(g).length}><Copy className="h-4 w-4 mr-1" aria-hidden="true" />Copiar</Button>
                {phone && (
                  <Button size="sm" variant="outline" disabled={!chosen(g).length}
                    onClick={() => window.open(`https://wa.me/${phone}?text=${encodeURIComponent(orderText(g))}`, "_blank", "noopener,noreferrer")}>
                    <MessageCircle className="h-4 w-4 mr-1" aria-hidden="true" />WhatsApp
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => csv(g)} disabled={!chosen(g).length}>CSV</Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="md:border md:rounded-lg md:overflow-x-auto">
                <table className="table-cards w-full text-sm">
                  <thead className="bg-muted"><tr>{["Producto", "Stock", "Vende al día", "Alcanza", "Pedir", "Costo neto"].map((h, i) => <th key={i} className={cn("p-2", i >= 1 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
                  <tbody>
                    {g.items.map((i) => {
                      const off = excluded.has(i.variantId);
                      return (
                        <tr key={i.variantId} className={cn("border-t", off && "opacity-50")}>
                          <td data-label="Producto" className="p-2">
                            {/* Un solo hijo: en celular la celda es flex. */}
                            <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                              <Checkbox aria-label={`Incluir ${i.name}`} className="mt-0.5" checked={!off} onCheckedChange={(v) => setExcluded((prev) => {
                                const next = new Set(prev); if (v === true) next.delete(i.variantId); else next.add(i.variantId); return next;
                              })} />
                              <span className="min-w-0">
                                <span className="font-medium">{i.name}</span>
                                <span className="block text-xs text-muted-foreground font-mono">{i.barcode || i.sku}{i.minQuantity != null ? ` · mínimo ${qty.format(i.minQuantity)}` : ""}</span>
                              </span>
                            </label>
                          </td>
                          <td data-label="Stock" className="p-2 text-right tabular-nums">
                            <span>{qty.format(i.stock)}{i.incoming > 0 && <span className="text-muted-foreground"> +{qty.format(i.incoming)} en camino</span>}</span>
                          </td>
                          <td data-label="Vende al día" className="p-2 text-right tabular-nums">{i.soldUnits > 0 ? qty.format(i.dailyRate) : "—"}</td>
                          <td data-label="Alcanza" className={cn("p-2 text-right tabular-nums", i.daysLeft != null && i.daysLeft < 3 && "text-destructive font-medium")}>
                            {i.daysLeft == null ? "—" : i.daysLeft === 0 ? "Agotado" : `${i.daysLeft} días`}
                          </td>
                          <td data-label="Pedir" className="p-2 text-right">
                            <Input aria-label={`Cantidad a pedir de ${i.name}`} inputMode="decimal" className="w-20 h-8 text-right tabular-nums ml-auto" disabled={off}
                              value={amount(i)} onChange={(e) => {
                                const n = Number(e.target.value.replace(",", "."));
                                setEdits((prev) => ({ ...prev, [i.variantId]: Number.isFinite(n) && n >= 0 ? n : 0 }));
                              }} />
                          </td>
                          <td data-label="Costo neto" className="p-2 text-right tabular-nums">{i.unitCost == null ? "—" : formatCurrency(Math.round(i.unitCost * amount(i)))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        );
      })}
      {report.data && groups.length > 0 && (
        <p className="text-xs text-muted-foreground">Los productos sin ventas en el período y sin stock mínimo no aparecen. Calculado {new Date(report.data.generatedAt).toLocaleString("es-CL")}.</p>
      )}
    </div>
  );
}
