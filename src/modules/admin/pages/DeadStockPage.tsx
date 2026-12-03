import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { BadgePercent, Download, PackageX } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { DeadStockItem } from "@/types";
import { formatCurrency } from "@/utils/format";
import type { PromotionPreset } from "@/modules/admin/pages/PromotionsPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Filter, exportCsv, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const PERIODS = [30, 60, 90, 180, 365];
const chileDate = (iso: string) =>
  new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(iso));
const qty = (n: number) => n.toLocaleString("es-CL", { maximumFractionDigits: 3 });
const ago = (days: number) =>
  days <= 0 ? "hoy" : days === 1 ? "hace 1 día" : days < 60 ? `hace ${days} días` : days < 730 ? `hace ${Math.round(days / 30)} meses` : `hace ${Math.floor(days / 365)} años`;
const periodLabel = (d: number) => (d === 365 ? "1 año" : d >= 60 ? `${d / 30} meses` : `${d} días`);

/** Stock que no se vende: cuánta plata hay detenida y qué hacer con ella. */
export default function DeadStockPage() {
  const { selectedBranch } = useApp();
  const navigate = useNavigate();
  const [days, setDays] = useState(90);
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const branchId = selectedBranch?.id;
  const report = useQuery({
    queryKey: ["dead-stock", branchId, days],
    queryFn: () => apiClient.getDeadStock(branchId!, days),
    enabled: !!branchId,
  });
  useEffect(() => setSelected(new Set()), [branchId, days]);

  const items = useMemo(() => report.data?.items ?? [], [report.data]);
  const categories = useMemo(() => [...new Map(items.filter((i) => i.categoryId).map((i) => [i.categoryId!, i.categoryName ?? ""])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])), [items]);
  const q = search.trim().toLowerCase();
  const shown = items.filter((i) => (!category || (category === "none" ? !i.categoryId : i.categoryId === category))
    && (!q || i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q) || (i.barcode ?? "").includes(q)));
  const picked = items.filter((i) => selected.has(i.variantId));
  const allShownSelected = shown.length > 0 && shown.every((i) => selected.has(i.variantId));
  const setMany = (ids: string[], on: boolean) => setSelected((prev) => {
    const next = new Set(prev);
    for (const id of ids) { if (on) next.add(id); else next.delete(id); }
    return next;
  });
  const t = report.data?.totals;
  const movable = items.filter((i) => i.soldElsewhere.length > 0).length;

  const liquidate = () => {
    const sellable = picked.filter((i) => i.isActive);
    if (!sellable.length) return toast.error("Los productos elegidos están desactivados: actívalos en Catálogo para poder venderlos");
    if (sellable.length < picked.length) toast.info(`${picked.length - sellable.length} desactivado(s) quedaron fuera de la promoción`);
    const preset: PromotionPreset = {
      name: "Liquidación", type: "PERCENT_OFF", percent: 30, variantIds: sellable.map((i) => i.variantId), branchIds: branchId ? [branchId] : [], days: 30,
    };
    navigate("/admin/promociones", { state: { promotionPreset: preset } });
  };
  const csv = () => exportCsv(`sin-movimiento-${days}-dias.csv`, [
    ["Producto", "SKU", "Categoría", "Stock", "Costo neto", "Capital a costo", "Precio", "Valor a precio", "Última venta", "Llegó", "Última entrada", "Proveedor", "Se vende en"],
    ...shown.map((i) => [i.name, i.sku, i.categoryName ?? "", i.stock, i.unitCost ?? "", i.costValue ?? "", i.price ?? "", i.priceValue ?? "",
      i.lastSale ? chileDate(i.lastSale) : "Nunca", i.firstEntry ? chileDate(i.firstEntry) : "", i.lastEntry ? chileDate(i.lastEntry) : "", i.supplierName ?? "",
      i.soldElsewhere.map((s) => `${s.branchName} (${qty(s.units)})`).join(", ")]),
  ]);

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><PackageX className="h-6 w-6" aria-hidden="true" />Productos sin movimiento</h1>
        <p className="text-muted-foreground">{selectedBranch?.name ?? "Elige un local"} · lo que tiene stock pero no se vende: plata detenida en la bodega.</p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <Filter label="Sin ventas hace más de">
          <select className={cn(selectClass, "w-40")} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map((d) => <option key={d} value={d}>{periodLabel(d)}</option>)}
          </select>
        </Filter>
        <Filter label="Categoría">
          <select className={cn(selectClass, "w-52")} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Todas</option>
            {categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            {items.some((i) => !i.categoryId) && <option value="none">Sin categoría</option>}
          </select>
        </Filter>
        <Filter label="Buscar">
          <Input className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nombre, SKU o código" />
        </Filter>
        <Button variant="outline" onClick={csv} disabled={!shown.length}><Download className="h-4 w-4" aria-hidden="true" />CSV</Button>
      </div>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Card><CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Productos detenidos</p>
          <p className="text-2xl font-bold tabular-nums">{t ? t.items : "…"}</p>
          <p className="text-xs text-muted-foreground">{t ? `${qty(t.units)} unidades` : ""}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Plata detenida</p>
          <p className="text-2xl font-bold tabular-nums">{t ? formatCurrency(t.costValue) : "…"}</p>
          <p className="text-xs text-muted-foreground">a costo neto{t?.withoutCost ? ` · ${t.withoutCost} sin costo registrado` : ""}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-sm text-muted-foreground">A precio de venta</p>
          <p className="text-2xl font-bold tabular-nums">{t ? formatCurrency(t.priceValue) : "…"}</p>
          <p className="text-xs text-muted-foreground">con IVA, si se vendiera todo</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Se venden en otro local</p>
          <p className="text-2xl font-bold tabular-nums">{t ? movable : "…"}</p>
          <p className="text-xs text-muted-foreground">conviene trasladarlos</p>
        </CardContent></Card>
      </div>

      <details className="rounded-md border bg-muted/30 px-4 py-2 text-sm">
        <summary className="cursor-pointer font-medium">Cómo se calcula</summary>
        <p className="mt-2 text-muted-foreground">
          Aparecen los productos con stock en este local que no se venden hace más de {periodLabel(days)} (o nunca), y que llegaron hace más de {periodLabel(days)}:
          lo recién comprado no cuenta. La plata detenida es stock × último costo neto (sin IVA). "Se vende en" muestra otros de tus locales donde sí se vendió en el mismo período.
        </p>
      </details>

      {picked.length > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-md border bg-background/95 p-3 shadow-sm backdrop-blur" role="region" aria-label="Seleccionados">
          <span className="text-sm"><strong>{picked.length}</strong> seleccionado{picked.length === 1 ? "" : "s"} · {formatCurrency(picked.reduce((s, i) => s + (i.costValue ?? 0), 0))} a costo</span>
          <Button size="sm" onClick={liquidate}><BadgePercent className="h-4 w-4" aria-hidden="true" />Liquidar con promoción</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Quitar selección</Button>
        </div>
      )}

      {report.isLoading ? <p className="text-muted-foreground" role="status">Calculando…</p>
        : report.isError ? <p className="text-destructive" role="alert">No se pudo cargar el reporte. {report.error instanceof Error ? report.error.message : ""}</p>
        : !items.length ? (
          <Card><CardContent className="p-6 text-center text-muted-foreground">
            Nada detenido: todo lo que tiene stock en este local se vendió en {periodLabel(days) === "1 año" ? "el último año" : `los últimos ${periodLabel(days)}`} o llegó hace menos.
          </CardContent></Card>
        ) : (
          <div className="rounded-md border overflow-x-auto">
            <table className="table-cards w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="p-3 w-10"><Checkbox aria-label="Seleccionar todos los que se muestran" checked={allShownSelected} onCheckedChange={(v) => setMany(shown.map((i) => i.variantId), v === true)} /></th>
                  <th className="p-3">Producto</th>
                  <th className="p-3 text-right">Stock</th>
                  <th className="p-3 text-right">Plata detenida</th>
                  <th className="p-3 text-right">A precio venta</th>
                  <th className="p-3">Última venta</th>
                  <th className="p-3">Llegó</th>
                  <th className="p-3">Se vende en</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((i) => <Row key={i.variantId} item={i} checked={selected.has(i.variantId)} onCheck={(on) => setMany([i.variantId], on)} />)}
              </tbody>
            </table>
            {!shown.length && <p className="p-4 text-center text-muted-foreground">Ningún producto calza con el filtro.</p>}
          </div>
        )}
    </div>
  );
}

function Row({ item: i, checked, onCheck }: { item: DeadStockItem; checked: boolean; onCheck: (on: boolean) => void }) {
  return (
    <tr className={cn("border-t align-top", checked && "bg-primary/5")}>
      <td className="p-3" data-label=""><Checkbox aria-label={`Seleccionar ${i.name}`} checked={checked} onCheckedChange={(v) => onCheck(v === true)} /></td>
      <td className="p-3" data-label="Producto">
        <div>
          <p className="font-medium">{i.name}{!i.isActive && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Desactivado</span>}</p>
          <p className="text-xs text-muted-foreground">{[i.sku, i.categoryName, i.supplierName && `Prov.: ${i.supplierName}`].filter(Boolean).join(" · ")}</p>
        </div>
      </td>
      <td className="p-3 text-right tabular-nums whitespace-nowrap" data-label="Stock">{qty(i.stock)}{i.unit.toLowerCase() !== "un" ? ` ${i.unit}` : ""}</td>
      <td className="p-3 text-right tabular-nums" data-label="Plata detenida">
        {i.costValue != null
          ? <div><p className="font-medium">{formatCurrency(i.costValue)}</p><p className="text-xs text-muted-foreground">{formatCurrency(i.unitCost!)} c/u</p></div>
          : <span className="text-muted-foreground">Sin costo</span>}
      </td>
      <td className="p-3 text-right tabular-nums" data-label="A precio venta">{i.priceValue != null ? formatCurrency(i.priceValue) : <span className="text-muted-foreground">Sin precio</span>}</td>
      <td className="p-3" data-label="Última venta">
        {i.lastSale
          ? <span title={chileDate(i.lastSale)}>{ago(i.daysWithoutSale ?? 0)}</span>
          : <span className="font-medium text-amber-700 dark:text-amber-400">Nunca se ha vendido</span>}
      </td>
      <td className="p-3" data-label="Llegó">
        {i.firstEntry
          ? <div className="whitespace-nowrap"><p>{chileDate(i.firstEntry)}</p>{i.lastEntry && chileDate(i.lastEntry) !== chileDate(i.firstEntry) && <p className="text-xs text-muted-foreground">Última entrada {chileDate(i.lastEntry)}</p>}</div>
          : <span className="text-muted-foreground">Sin registro</span>}
      </td>
      <td className="p-3" data-label="Se vende en">
        {i.soldElsewhere.length
          ? <div>{i.soldElsewhere.slice(0, 2).map((s) => <p key={s.branchId}><span className="font-medium">{s.branchName}</span> · {qty(s.units)} u.</p>)}
              {i.soldElsewhere.length > 2 && <p className="text-xs text-muted-foreground">y {i.soldElsewhere.length - 2} más</p>}</div>
          : <span className="text-muted-foreground">–</span>}
      </td>
    </tr>
  );
}
