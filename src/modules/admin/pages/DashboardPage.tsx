import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import { formatCurrency, formatDateTime } from "@/utils/format";
import type { Dashboard, DashboardDay, Overview } from "@/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertTriangle, ArrowRight, HandCoins, Hourglass, LayoutDashboard, TrendingDown, TrendingUp, Truck, Wallet } from "lucide-react";

const weekday = new Intl.DateTimeFormat("es-CL", { weekday: "short", timeZone: "UTC" });
const longDay = new Intl.DateTimeFormat("es-CL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const qty = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const dayDate = (d: string) => new Date(`${d}T12:00:00Z`);

/** Barras de los últimos 7 días: una sola serie, sin leyenda; valor al pasar o enfocar. */
function WeekBars({ days }: { days: DashboardDay[] }) {
  const max = Math.max(1, ...days.map((d) => d.net));
  return (
    <figure>
      <div className="flex items-end gap-1.5 sm:gap-3 h-36" role="list" aria-label="Ventas netas por día, últimos 7 días">
        {days.map((d, i) => {
          const isToday = i === days.length - 1;
          const pct = Math.max(0, d.net) / max;
          const label = `${longDay.format(dayDate(d.day))}: ${formatCurrency(d.net)}, ${d.transactions} ventas`;
          return (
            <div key={d.day} role="listitem" className="group relative flex-1 h-full flex flex-col justify-end items-center outline-none"
              tabIndex={0} aria-label={label}>
              {/* Tooltip */}
              <div className="pointer-events-none absolute bottom-full mb-1 z-10 hidden group-hover:block group-focus:block whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md tabular-nums">
                {formatCurrency(d.net)} · {d.transactions} ventas
              </div>
              <div className="w-full max-w-10 rounded-t-[4px] bg-primary transition-opacity group-hover:opacity-80 group-focus:ring-2 group-focus:ring-ring"
                style={{ height: `${Math.max(pct * 100, d.net > 0 ? 2 : 0)}%`, opacity: isToday ? 1 : 0.55 }} />
            </div>
          );
        })}
      </div>
      <div className="flex gap-1.5 sm:gap-3 border-t pt-1.5 mt-0.5" aria-hidden="true">
        {days.map((d, i) => (
          <span key={d.day} className={`flex-1 text-center text-xs capitalize ${i === days.length - 1 ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
            {i === days.length - 1 ? "Hoy" : weekday.format(dayDate(d.day)).replace(".", "")}
          </span>
        ))}
      </div>
    </figure>
  );
}

const SCOPE_PREF = "dashboard_scope";

export default function DashboardPage() {
  const { selectedBranch, setSelectedBranch, branches, auth } = useApp();
  const multi = branches.length > 1;
  const [scopePref, setScopePref] = useState<"branch" | "all">(() => {
    try { return localStorage.getItem(SCOPE_PREF) === "all" ? "all" : "branch"; } catch { return "branch"; }
  });
  const scope = multi ? scopePref : "branch";
  const changeScope = (v: "branch" | "all") => {
    setScopePref(v);
    try { localStorage.setItem(SCOPE_PREF, v); } catch { /* sin almacenamiento */ }
  };
  const dash = useQuery<Dashboard | Overview>({
    queryKey: ["dashboard", scope, scope === "all" ? "all" : selectedBranch?.id],
    queryFn: () => (scope === "all" ? apiClient.getOverview() : apiClient.getDashboard(selectedBranch!.id)),
    enabled: scope === "all" || !!selectedBranch,
    refetchInterval: 60_000,
  });
  if (!selectedBranch) return <p className="p-8">Selecciona una sucursal.</p>;
  const d = dash.data;
  const perBranch = d && "branches" in d ? d.branches : null;
  const openBranch = (id: string) => {
    const b = branches.find((x) => x.id === id);
    if (b) { setSelectedBranch(b); changeScope("branch"); }
  };
  const diff = d ? d.today.net - d.yesterday.net : 0;
  const firstName = auth.user?.name?.split(" ")[0];

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5 max-w-6xl">
      <header>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold flex items-center gap-2"><LayoutDashboard className="h-6 w-6" aria-hidden="true" />Inicio</h1>
          <Button asChild size="sm" variant="outline"><Link to="/admin/resumen-dia">Resumen del día<ArrowRight className="h-4 w-4 ml-1" aria-hidden="true" /></Link></Button>
        </div>
        <p className="text-muted-foreground">{firstName ? `Hola, ${firstName}. ` : ""}{scope === "all" ? "Todas las sucursales" : selectedBranch.name} · {longDay.format(dayDate(d?.today.day ?? new Date().toISOString().slice(0, 10)))}</p>
        {multi && (
          <div role="tablist" aria-label="Alcance del resumen" className="mt-3 inline-flex rounded-lg border p-0.5 bg-muted/40">
            {([["branch", selectedBranch.name], ["all", "Todas las sucursales"]] as const).map(([v, label]) => (
              <button key={v} type="button" role="tab" aria-selected={scope === v} onClick={() => changeScope(v)}
                className={`px-3 h-9 rounded-md text-sm font-medium max-w-[50vw] truncate ${scope === v ? "bg-background shadow-sm" : "text-muted-foreground"}`}>
                {label}
              </button>
            ))}
          </div>
        )}
      </header>

      {dash.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      {dash.isError && (
        <p role="alert" className="text-destructive">{dash.error.message} <Button variant="outline" size="sm" onClick={() => dash.refetch()}>Reintentar</Button></p>
      )}

      {d && <>
        {(d.incomingTransfers ?? 0) > 0 && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
            <span className="flex items-center gap-2">
              <Truck className="h-4 w-4 shrink-0" aria-hidden="true" />
              {d.incomingTransfers === 1 ? "Hay 1 traslado" : `Hay ${d.incomingTransfers} traslados`} en camino {scope === "all" ? "a tus locales" : `a ${selectedBranch.name}`}. El stock entra cuando se confirma la recepción.
            </span>
            <Button asChild size="sm" variant="outline" className="bg-background"><Link to="/admin/traslados">Ver traslados<ArrowRight className="h-4 w-4 ml-1" aria-hidden="true" /></Link></Button>
          </div>
        )}
        {(d.payables?.overdueCount ?? 0) > 0 && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
              {d.payables!.overdueCount === 1 ? "1 factura de proveedor vencida" : `${d.payables!.overdueCount} facturas de proveedor vencidas`}: <strong className="tabular-nums">{formatCurrency(d.payables!.overdue)}</strong>
            </span>
            <Button asChild size="sm" variant="outline" className="bg-background"><Link to="/admin/por-pagar">Ver por pagar<ArrowRight className="h-4 w-4 ml-1" aria-hidden="true" /></Link></Button>
          </div>
        )}
        {d.expiring && d.expiring.expired + d.expiring.soon > 0 && (
          <div role="status" className={d.expiring.expired > 0
            ? "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"
            : "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"}>
            <span className="flex items-center gap-2">
              <Hourglass className={d.expiring.expired > 0 ? "h-4 w-4 shrink-0 text-destructive" : "h-4 w-4 shrink-0"} aria-hidden="true" />
              <span>
                {[
                  d.expiring.expired > 0 ? `${d.expiring.expired} ${d.expiring.expired === 1 ? "producto vencido" : "productos vencidos"} en la repisa` : "",
                  d.expiring.soon > 0 ? `${d.expiring.soon} ${d.expiring.soon === 1 ? "vence" : "vencen"} en los próximos 7 días` : "",
                ].filter(Boolean).join(" y ")}
                {d.expiring.value > 0 && <> · <strong className="tabular-nums">{formatCurrency(d.expiring.value)}</strong> a costo</>}
              </span>
            </span>
            <Button asChild size="sm" variant="outline" className="bg-background"><Link to="/admin/vencimientos">Ver vencimientos<ArrowRight className="h-4 w-4 ml-1" aria-hidden="true" /></Link></Button>
          </div>
        )}
        {(d.receivables?.total ?? 0) > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 text-sm">
            <span className="flex items-center gap-2">
              <HandCoins className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              Fiado por cobrar: <strong className="tabular-nums">{formatCurrency(d.receivables!.total)}</strong>
              <span className="text-muted-foreground">({d.receivables!.customers} {d.receivables!.customers === 1 ? "cliente" : "clientes"})</span>
            </span>
            <Button asChild size="sm" variant="outline"><Link to="/admin/clientes">Ver clientes<ArrowRight className="h-4 w-4 ml-1" aria-hidden="true" /></Link></Button>
          </div>
        )}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 [&>*]:min-w-0">
          <Card className="col-span-2 lg:col-span-1">
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">Ventas de hoy</p>
              <p className="text-3xl font-bold tabular-nums mt-1">{formatCurrency(d.today.net)}</p>
              <p className={`text-sm mt-1 flex items-center gap-1 tabular-nums ${diff >= 0 ? "text-success" : "text-destructive"}`}>
                {diff >= 0 ? <TrendingUp className="h-4 w-4" aria-hidden="true" /> : <TrendingDown className="h-4 w-4" aria-hidden="true" />}
                {diff >= 0 ? "+" : "−"}{formatCurrency(Math.abs(diff))} vs. ayer
              </p>
            </CardContent>
          </Card>
          <Card><CardContent className="p-4">
            <p className="text-sm text-muted-foreground">Ventas hoy</p>
            <p className="text-2xl font-semibold tabular-nums mt-1">{d.today.transactions}</p>
          </CardContent></Card>
          <Card><CardContent className="p-4">
            <p className="text-sm text-muted-foreground">Ticket promedio</p>
            <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(d.today.transactions ? d.today.net / d.today.transactions : 0)}</p>
          </CardContent></Card>
          <Card className="col-span-2 lg:col-span-1"><CardContent className="p-4">
            <p className="text-sm text-muted-foreground">Últimos 7 días</p>
            <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(d.weekNet)}</p>
          </CardContent></Card>
        </div>

        {perBranch && (
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Por sucursal</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y">
                {perBranch.map((b) => (
                  <li key={b.branchId}>
                    <button type="button" onClick={() => openBranch(b.branchId)}
                      className="w-full text-left py-3 flex flex-wrap items-center gap-x-4 gap-y-1 hover:bg-muted/50 rounded-md px-2 -mx-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Ver resumen de ${b.name}`}>
                      <span className="font-medium flex-1 min-w-[8rem]">{b.name}</span>
                      <span className="tabular-nums text-sm"><span className="text-muted-foreground">Hoy </span><span className="font-semibold">{formatCurrency(b.todayNet)}</span> <span className="text-muted-foreground">({b.todayTransactions})</span></span>
                      <span className="tabular-nums text-sm"><span className="text-muted-foreground">7 días </span>{formatCurrency(b.weekNet)}</span>
                      <span className="text-sm text-muted-foreground">{b.openRegisters} {b.openRegisters === 1 ? "caja abierta" : "cajas abiertas"}</span>
                      {b.lowStockCount > 0 && <span className="text-sm text-warning flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />{b.lowStockCount} por reponer</span>}
                      <ArrowRight className="h-4 w-4 text-muted-foreground ml-auto" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <div className="grid lg:grid-cols-3 gap-4 [&>*]:min-w-0">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2"><CardTitle className="text-base">Ventas netas por día</CardTitle></CardHeader>
            <CardContent className="pt-6">
              <WeekBars days={d.last7Days} />
              <p className="text-xs text-muted-foreground mt-3">IVA incluido, descontando notas de crédito. Toca una barra para ver el monto.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2 flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base flex items-center gap-2"><Wallet className="h-4 w-4" aria-hidden="true" />Cajas abiertas</CardTitle>
            </CardHeader>
            <CardContent>
              {d.openSessions.length === 0 ? <p className="text-sm text-muted-foreground">No hay cajas abiertas.</p> : (
                <ul className="space-y-3">
                  {d.openSessions.map((s) => (
                    <li key={s.id} className="flex justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">{scope === "all" ? `${s.branchName} · ` : ""}{s.registerName} · {s.userName}</p>
                        <p className="text-xs text-muted-foreground">Desde {formatDateTime(s.openedAt)}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">{s.salesCount} {s.salesCount === 1 ? 'venta' : 'ventas'} · {formatCurrency(s.salesNet)}</p>
                      </div>
                      <div className="text-right shrink-0"><p className="font-semibold tabular-nums">{formatCurrency(s.expectedCash)}</p><p className="text-xs text-muted-foreground">efectivo en caja</p></div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid lg:grid-cols-2 gap-4 [&>*]:min-w-0">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Más vendidos · 7 días</CardTitle></CardHeader>
            <CardContent>
              {d.topProducts.length === 0 ? <p className="text-sm text-muted-foreground">Aún no hay ventas esta semana.</p> : (
                <ol className="space-y-2.5">
                  {d.topProducts.map((p, i) => (
                    <li key={p.variantId} className="flex items-center gap-3 text-sm">
                      <span className="w-5 text-muted-foreground tabular-nums">{i + 1}.</span>
                      <span className="flex-1 min-w-0 truncate">{p.name}</span>
                      <span className="text-muted-foreground tabular-nums whitespace-nowrap">{qty.format(p.quantity)} u.</span>
                      <span className="font-medium tabular-nums whitespace-nowrap text-right">{formatCurrency(p.total)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2 flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base flex items-center gap-2">
                <AlertTriangle className={`h-4 w-4 ${d.lowStockCount ? "text-warning" : ""}`} aria-hidden="true" />
                Por reponer{d.lowStockCount > 0 && <span className="tabular-nums">({d.lowStockCount})</span>}
              </CardTitle>
              {scope === "branch" && <Button asChild variant="ghost" size="sm"><Link to="/admin/stock?filtro=reponer">Ver todo<ArrowRight className="h-4 w-4 ml-1" aria-hidden="true" /></Link></Button>}
            </CardHeader>
            <CardContent>
              {d.lowStockCount === 0 ? (
                <p className="text-sm text-muted-foreground">Nada por reponer. Define mínimos en <Link className="underline" to="/admin/stock">Stock</Link> para recibir avisos.</p>
              ) : (
                <ul className="space-y-2.5">
                  {d.lowStock.map((s) => (
                    <li key={s.variantId} className="flex items-center gap-3 text-sm">
                      <span className="flex-1 min-w-0 truncate">{s.name}{scope === "all" && <span className="text-muted-foreground"> · {s.branchName}</span>}</span>
                      <span className={`tabular-nums whitespace-nowrap font-medium ${s.quantity <= 0 ? "text-destructive" : ""}`}>{qty.format(s.quantity)}</span>
                      <span className="text-muted-foreground tabular-nums whitespace-nowrap">mín. {qty.format(s.minQuantity)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </>}
    </div>
  );
}
