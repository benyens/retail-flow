import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { TrendingUp } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { ProfitGroupBy, ProfitRow } from "@/types";
import { formatCurrency } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Filter, Pager, exportCsv, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const PAGE = 50;
const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const pct = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("es-CL", { maximumFractionDigits: 1 })}%`);
const GROUPS: Record<ProfitGroupBy, string> = { product: "Producto", category: "Categoría", branch: "Local" };
const SORTS = {
  profitDesc: { label: "Más ganancia", fn: (a: ProfitRow, b: ProfitRow) => b.profit - a.profit },
  profitAsc: { label: "Menos ganancia", fn: (a: ProfitRow, b: ProfitRow) => a.profit - b.profit },
  revenueDesc: { label: "Más venta", fn: (a: ProfitRow, b: ProfitRow) => b.netRevenue - a.netRevenue },
  marginAsc: { label: "Menor margen", fn: (a: ProfitRow, b: ProfitRow) => (a.marginPct ?? Infinity) - (b.marginPct ?? Infinity) },
  marginDesc: { label: "Mayor margen", fn: (a: ProfitRow, b: ProfitRow) => (b.marginPct ?? -Infinity) - (a.marginPct ?? -Infinity) },
} as const;
type Sort = keyof typeof SORTS;

const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const previousMonth = () => {
  const [y, m] = localDay().split("-").map(Number) as [number, number];
  const start = new Date(Date.UTC(y, m - 2, 1));
  const end = new Date(Date.UTC(y, m - 1, 0));
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)] as const;
};

/** Ganancia = ventas netas (sin IVA, con descuentos y menos devoluciones) − costo neto de lo vendido. */
export default function ProfitPage() {
  const { selectedBranch, branches } = useApp();
  const [from, setFrom] = useState(() => monthStart(localDay()));
  const [to, setTo] = useState(localDay());
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const [groupBy, setGroupBy] = useState<ProfitGroupBy>("product");
  const [sort, setSort] = useState<Sort>("profitDesc");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const multi = branches.length > 1;
  const valid = !!from && !!to && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 366;
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;

  const report = useQuery({
    queryKey: ["profit-report", branchId ?? "all", from, to, groupBy],
    queryFn: () => apiClient.getProfitReport({ branchId, from, to, groupBy }),
    enabled: valid && (scope === "all" || !!selectedBranch),
    placeholderData: keepPreviousData,
  });
  useEffect(() => setPage(0), [branchId, from, to, groupBy, sort, query]);

  const data = valid ? report.data : undefined;
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (data?.rows ?? []).filter((r) => !q || r.label.toLowerCase().includes(q) || (r.sublabel ?? "").toLowerCase().includes(q));
    return [...list].sort(SORTS[sort].fn);
  }, [data, query, sort]);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const t = data?.totals;
  const scopeName = scope === "all" ? "Todos tus locales" : selectedBranch.name;

  const download = () => {
    if (!data) return;
    exportCsv(`ganancia_${from}_${to}.csv`, [
      [GROUPS[groupBy], "Detalle", "Unidades", "Venta neta", "Costo", "Ganancia", "Margen %", "Venta sin costo", "Costo estimado"],
      ...rows.map((r) => [r.label, r.sublabel ?? "", r.units, r.netRevenue, r.cost, r.profit, r.marginPct ?? "", r.netRevenueWithoutCost, r.costEstimated ? "Sí" : "No"]),
    ]);
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-6">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><TrendingUp className="h-6 w-6" aria-hidden="true" />Ganancia</h1>
        <p className="text-muted-foreground">{scopeName} · montos sin IVA, en horario de Chile</p>
      </header>

      <Card>
        <CardContent className="pt-6 grid gap-3 sm:gap-4 grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
          <Filter label="Desde"><Input type="date" className="min-w-0" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Filter>
          <Filter label="Hasta"><Input type="date" className="min-w-0" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Filter>
          {multi && (
            <Filter label="Locales">
              <select className={selectClass} value={scope} onChange={(e) => setScope(e.target.value as "branch" | "all")}>
                <option value="branch">{selectedBranch.name}</option>
                <option value="all">Todos mis locales</option>
              </select>
            </Filter>
          )}
          <Filter label="Agrupar por">
            <select className={selectClass} value={groupBy} onChange={(e) => setGroupBy(e.target.value as ProfitGroupBy)}>
              {(Object.keys(GROUPS) as ProfitGroupBy[]).filter((g) => g !== "branch" || multi).map((g) => <option key={g} value={g}>{GROUPS[g]}</option>)}
            </select>
          </Filter>
          <div className="flex flex-wrap gap-2 items-end col-span-2 lg:col-span-4">
            <Button variant="outline" size="sm" onClick={() => { setFrom(localDay()); setTo(localDay()); }}>Hoy</Button>
            <Button variant="outline" size="sm" onClick={() => { setFrom(monthStart(localDay())); setTo(localDay()); }}>Este mes</Button>
            <Button variant="outline" size="sm" onClick={() => { const [a, b] = previousMonth(); setFrom(a); setTo(b); }}>Mes pasado</Button>
          </div>
        </CardContent>
      </Card>

      {!valid && <p role="alert" className="text-destructive">Elige un rango válido de hasta un año.</p>}
      {report.isFetching && <p role="status" className="text-sm text-muted-foreground">Calculando…</p>}
      {report.isError && <p role="alert" className="text-destructive">{report.error.message} <Button variant="outline" size="sm" onClick={() => report.refetch()}>Reintentar</Button></p>}

      {t && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
            {[
              ["Venta neta", formatCurrency(t.netRevenue), ""],
              ["Costo de lo vendido", formatCurrency(t.cost), ""],
              ["Ganancia", formatCurrency(t.profit), t.profit < 0 ? "text-destructive" : t.profit > 0 ? "text-success" : ""],
              ["Margen", pct(t.marginPct), ""],
            ].map(([label, value, tone]) => (
              <Card key={label}><CardContent className="pt-5">
                <p className="text-sm text-muted-foreground">{label}</p>
                <p className={cn("text-xl sm:text-2xl font-semibold mt-2 tabular-nums", tone)}>{value}</p>
              </CardContent></Card>
            ))}
          </div>
          <div className="text-sm text-muted-foreground space-y-1">
            <p>{qty.format(t.units)} unidades vendidas. La venta neta ya tiene los descuentos y resta las notas de crédito; el costo es el costo neto de compra de cada producto al momento de venderlo.</p>
            {t.netRevenueWithoutCost > 0 && (
              <p className="text-amber-700 dark:text-amber-400">
                {formatCurrency(t.netRevenueWithoutCost)} son de productos sin costo registrado y no entran en la ganancia ni el margen. Se arregla registrando sus facturas de compra.
              </p>
            )}
            {t.costEstimated && <p>Algunas ventas antiguas no guardaron su costo: para ellas se usa el último costo de compra (marcadas con *).</p>}
            <p><Link to="/admin/gastos" className="underline underline-offset-2">Ver el resultado del mes, descontando arriendo, sueldos y otros gastos</Link></p>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap gap-3 items-end">
              <Filter label={`Buscar ${GROUPS[groupBy].toLowerCase()}`}><Input type="search" className="w-56" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nombre o SKU" /></Filter>
              <Filter label="Ordenar">
                <select className={cn(selectClass, "w-44")} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  {(Object.keys(SORTS) as Sort[]).map((s) => <option key={s} value={s}>{SORTS[s].label}</option>)}
                </select>
              </Filter>
            </div>
            <Button variant="outline" disabled={!rows.length} onClick={download}>Exportar CSV</Button>
          </div>

          <div className="md:border md:rounded-lg md:overflow-x-auto">
            <table className="table-cards w-full text-sm">
              <thead className="bg-muted">
                <tr>{[GROUPS[groupBy], "Unidades", "Venta neta", "Costo", "Ganancia", "Margen"].map((h, i) => <th key={h} className={cn("p-3", i ? "text-right" : "text-left")}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows.slice(page * PAGE, (page + 1) * PAGE).map((r) => (
                  <tr key={r.key} className="border-t">
                    <td data-label={GROUPS[groupBy]} className="p-3">
                      {/* Un solo hijo: en celular la celda es flex y separaría cada línea. */}
                      <div className="min-w-0">
                        <span className="font-medium">{r.label}</span>
                        {r.sublabel && <span className="block text-xs text-muted-foreground font-mono break-all">{r.sublabel}</span>}
                        {r.netRevenueWithoutCost > 0 && <span className="block text-xs text-amber-700 dark:text-amber-400">Sin costo: {formatCurrency(r.netRevenueWithoutCost)}</span>}
                      </div>
                    </td>
                    <td data-label="Unidades" className="p-3 text-right tabular-nums">{qty.format(r.units)}</td>
                    <td data-label="Venta neta" className="p-3 text-right tabular-nums">{formatCurrency(r.netRevenue)}</td>
                    <td data-label="Costo" className="p-3 text-right tabular-nums"><span>{formatCurrency(r.cost)}{r.costEstimated && <abbr title="Costo estimado con el último costo de compra" className="no-underline">*</abbr>}</span></td>
                    <td data-label="Ganancia" className={cn("p-3 text-right tabular-nums font-medium", r.profit < 0 && "text-destructive")}>{formatCurrency(r.profit)}</td>
                    <td data-label="Margen" className={cn("p-3 text-right tabular-nums", (r.marginPct ?? 0) < 0 && "text-destructive")}>{pct(r.marginPct)}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">{query ? "Nada coincide con la búsqueda." : "No hay ventas en este período."}</td></tr>}
              </tbody>
            </table>
          </div>
          {rows.length > PAGE && <Pager page={page} count={rows.length} size={PAGE} onChange={setPage} />}
        </>
      )}
    </div>
  );
}
