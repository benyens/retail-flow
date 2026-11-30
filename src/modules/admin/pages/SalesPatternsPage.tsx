import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import { formatCurrency } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Filter, exportCsv, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const DAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const SHORT = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const compact = new Intl.NumberFormat("es-CL", { notation: "compact", maximumFractionDigits: 1 });
const daysAgo = (n: number) => new Date(Date.parse(`${localDay()}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
const ROLE: Record<string, string> = { ADMIN: "Administrador", MANAGER: "Encargado", CASHIER: "Cajero/a" };

/** Cuándo se vende más (día × hora) y cómo le va a cada cajero/a. */
export default function SalesPatternsPage() {
  const { selectedBranch, branches } = useApp();
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const [from, setFrom] = useState(() => daysAgo(27));
  const [to, setTo] = useState(() => localDay());
  const [metric, setMetric] = useState<"tickets" | "sales">("tickets");
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const report = useQuery({
    queryKey: ["sales-patterns", branchId ?? "all", from, to],
    queryFn: () => apiClient.getSalesPatterns({ branchId, from, to }),
    enabled: valid && (scope === "all" || !!selectedBranch), placeholderData: keepPreviousData,
  });
  const r = report.data;
  const grid = useMemo(() => {
    const cells = new Map((r?.heatmap ?? []).map((c) => [`${c.dow}-${c.hour}`, c]));
    const hours = (r?.heatmap ?? []).map((c) => c.hour);
    const first = Math.min(9, ...hours), last = Math.max(20, ...hours);
    const max = Math.max(1, ...(r?.heatmap ?? []).map((c) => c[metric]));
    return { cells, hours: Array.from({ length: last - first + 1 }, (_, i) => first + i), max };
  }, [r, metric]);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const days = valid ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 : 0;
  const peak = [...(r?.heatmap ?? [])].sort((a, b) => b[metric] - a[metric])[0];
  const bestDay = [...(r?.byWeekday ?? [])].sort((a, b) => b[metric] - a[metric])[0];
  const show = (v: { tickets: number; sales: number }) => (metric === "tickets" ? String(v.tickets) : compact.format(v.sales));
  const maxHour = Math.max(1, ...(r?.byHour ?? []).map((h) => h[metric]));

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Activity className="h-6 w-6" aria-hidden="true" />Ventas por hora y cajero</h1>
        <p className="text-muted-foreground">{scope === "all" ? "Todos tus locales" : selectedBranch.name} · para saber cuándo reforzar las cajas y cómo le va a cada uno</p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        {branches.length > 1 && (
          <Filter label="Locales">
            <select className={cn(selectClass, "w-48")} value={scope} onChange={(e) => setScope(e.target.value as "branch" | "all")}>
              <option value="branch">{selectedBranch.name}</option>
              <option value="all">Todos mis locales</option>
            </select>
          </Filter>
        )}
        <Filter label="Desde"><Input type="date" className="w-40 min-w-0" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Filter>
        <Filter label="Hasta"><Input type="date" className="w-40 min-w-0" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Filter>
        <div className="flex gap-1.5">
          {[[7, "7 días"], [28, "4 semanas"], [90, "3 meses"]].map(([n, label]) => (
            <Button key={n} type="button" size="sm" variant="outline" onClick={() => { setFrom(daysAgo(Number(n) - 1)); setTo(localDay()); }}>{label}</Button>
          ))}
        </div>
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Qué mostrar">
          <Button type="button" size="sm" variant={metric === "tickets" ? "secondary" : "ghost"} aria-pressed={metric === "tickets"} onClick={() => setMetric("tickets")}>Boletas</Button>
          <Button type="button" size="sm" variant={metric === "sales" ? "secondary" : "ghost"} aria-pressed={metric === "sales"} onClick={() => setMetric("sales")}>Monto</Button>
        </div>
      </div>

      {!valid && <p role="alert" className="text-sm text-destructive">Revisa las fechas: «Desde» tiene que ser antes de «Hasta».</p>}
      {report.isError && <p role="alert" className="text-destructive">{report.error.message}</p>}
      {report.isPending && valid && <p role="status" className="text-muted-foreground">Cargando…</p>}

      {r && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Boletas</p><p className="text-2xl font-semibold tabular-nums mt-1">{r.totals.tickets.toLocaleString("es-CL")}</p><p className="text-xs text-muted-foreground mt-1">{days ? `${(r.totals.tickets / days).toLocaleString("es-CL", { maximumFractionDigits: 1 })} por día` : ""}</p></CardContent></Card>
            <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Venta</p><p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(r.totals.sales)}</p><p className="text-xs text-muted-foreground mt-1">con IVA, sin devoluciones</p></CardContent></Card>
            <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Ticket promedio</p><p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(r.totals.average)}</p></CardContent></Card>
            <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Momento más fuerte</p>
              <p className="text-lg font-semibold mt-1">{peak ? `${SHORT[peak.dow - 1]} ${hourLabel(peak.hour)}–${hourLabel(peak.hour + 1)}` : "—"}</p>
              <p className="text-xs text-muted-foreground mt-1">{bestDay && bestDay[metric] > 0 ? `Mejor día: ${DAYS[bestDay.dow - 1]}` : ""}</p>
            </CardContent></Card>
          </div>

          <section className="space-y-2" aria-labelledby="heat-title">
            <h2 id="heat-title" className="text-lg font-semibold">{metric === "tickets" ? "Boletas" : "Venta"} por día y hora</h2>
            <p className="text-sm text-muted-foreground">Suma del período ({days} {days === 1 ? "día" : "días"}). Más oscuro = más movimiento.</p>
            <div className="max-w-full overflow-x-auto rounded-lg border">
              <table className="text-xs tabular-nums border-separate border-spacing-0.5 p-1">
                <thead>
                  <tr><th className="sticky left-0 bg-background px-1.5" />{grid.hours.map((h) => <th key={h} scope="col" className="px-0.5 font-normal text-muted-foreground">{String(h).padStart(2, "0")}</th>)}</tr>
                </thead>
                <tbody>
                  {SHORT.map((d, i) => (
                    <tr key={d}>
                      <th scope="row" className="sticky left-0 bg-background px-1.5 text-left font-medium">{d}</th>
                      {grid.hours.map((h) => {
                        const c = grid.cells.get(`${i + 1}-${h}`);
                        const v = c ? c[metric] : 0;
                        const alpha = v ? 0.12 + 0.88 * (v / grid.max) : 0;
                        return (
                          <td key={h} className={cn("h-8 min-w-9 rounded text-center", alpha > 0.55 ? "text-primary-foreground" : "text-foreground", !v && "text-muted-foreground/40 bg-muted/40")}
                            style={v ? { backgroundColor: `hsl(var(--primary) / ${alpha.toFixed(2)})` } : undefined}
                            title={`${DAYS[i]} ${hourLabel(h)}: ${c ? `${c.tickets} boletas · ${formatCurrency(c.sales)}` : "sin ventas"}`}>
                            {v ? show(c!) : "·"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-2" aria-labelledby="hours-title">
            <h2 id="hours-title" className="text-lg font-semibold">Por hora (todos los días)</h2>
            <ul className="space-y-1 text-sm">
              {r.byHour.filter((h) => grid.hours.includes(h.hour)).map((h) => (
                <li key={h.hour} className="grid grid-cols-[3.5rem_1fr_7rem] items-center gap-2">
                  <span className="tabular-nums text-muted-foreground">{hourLabel(h.hour)}</span>
                  <span className="h-3 rounded bg-muted" aria-hidden="true"><span className="block h-full rounded bg-primary/80" style={{ width: `${(h[metric] / maxHour) * 100}%` }} /></span>
                  <span className="text-right tabular-nums">{metric === "tickets" ? `${h.tickets} boletas` : formatCurrency(h.sales)}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-2" aria-labelledby="cashiers-title">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <h2 id="cashiers-title" className="text-lg font-semibold">Por cajero/a</h2>
              <Button variant="outline" size="sm" disabled={!r.cashiers.length} onClick={() => exportCsv(`cajeros_${from}_${to}.csv`, [
                ["Nombre", "Rol", "Boletas", "Venta", "Ticket promedio", "Descuentos", "Promociones", "Devoluciones", "Monto devuelto", "Anuladas", "Cierres", "Diferencia de caja", "Faltantes"],
                ...r.cashiers.map((c) => [c.name, ROLE[c.role] ?? c.role, c.tickets, c.sales, c.average, c.discounts, c.promoDiscounts, c.refunds, c.refundsTotal, c.voided, c.closings, c.cashDifference, c.cashMissing]),
              ])}>Exportar CSV</Button>
            </div>
            <div className="md:border md:rounded-lg md:overflow-x-auto">
              <table className="table-cards w-full text-sm">
                <thead className="bg-muted"><tr>{["Cajero/a", "Boletas", "Venta", "Ticket prom.", "Descuentos", "Devoluciones", "Anuladas", "Caja"].map((h, i) => <th key={h} className={cn("p-3", i ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
                <tbody>
                  {r.cashiers.map((c) => (
                    <tr key={c.userId} className="border-t">
                      <td data-label="Cajero/a" className="p-3"><div><span className="font-medium">{c.name}</span><span className="block text-xs text-muted-foreground">{ROLE[c.role] ?? c.role}</span></div></td>
                      <td data-label="Boletas" className="p-3 text-right tabular-nums">{c.tickets}</td>
                      <td data-label="Venta" className="p-3 text-right tabular-nums">{formatCurrency(c.sales)}</td>
                      <td data-label="Ticket prom." className="p-3 text-right tabular-nums">{formatCurrency(c.average)}</td>
                      <td data-label="Descuentos" className="p-3 text-right tabular-nums">
                        <div><span>{formatCurrency(c.discounts)}</span>{c.promoDiscounts > 0 && <span className="block text-xs text-muted-foreground">+ {formatCurrency(c.promoDiscounts)} en promociones</span>}</div>
                      </td>
                      <td data-label="Devoluciones" className="p-3 text-right tabular-nums"><div><span>{c.refunds}</span>{c.refundsTotal > 0 && <span className="block text-xs text-muted-foreground">{formatCurrency(c.refundsTotal)}</span>}</div></td>
                      <td data-label="Anuladas" className={cn("p-3 text-right tabular-nums", c.voided > 0 && "text-amber-700 dark:text-amber-400")}>{c.voided}</td>
                      <td data-label="Caja" className="p-3 text-right tabular-nums">
                        {c.closings ? (
                          <div>
                            <span className={cn(c.cashMissing < 0 && "text-destructive")}>{c.cashMissing < 0 ? `Faltó ${formatCurrency(-c.cashMissing)}` : "Sin faltantes"}</span>
                            <span className="block text-xs text-muted-foreground">{c.closings} {c.closings === 1 ? "cierre" : "cierres"}</span>
                          </div>
                        ) : <span className="text-muted-foreground">—</span>}
                      </td>
                    </tr>
                  ))}
                  {!r.cashiers.length && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Sin ventas en el período.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">Descuentos = los que se dieron a mano (las promociones van aparte). Anuladas = ventas suyas que después se anularon. Caja = faltantes de los cierres de las cajas que abrió (ver Cierres de caja).</p>
          </section>
        </>
      )}
    </div>
  );
}
