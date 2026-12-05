import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, ChevronLeft, ChevronRight, Copy, MessageCircle, Printer } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { DaySummary } from "@/types";
import { formatCurrency, getCashMovementConceptLabel, getPaymentMethodLabel } from "@/utils/format";
import { PAYMENT_ORDER, cashDiff, daySummaryText, longDate, shiftDay } from "@/utils/daySummary";
import { expenseCategoryLabel } from "@/utils/expenses";
import { lossReasonLabel } from "@/utils/stockLosses";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { localDay } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const time = (iso: string) => new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const qty = (n: number) => n.toLocaleString("es-CL", { maximumFractionDigits: 3 });
const tone = (diff: number) => (Math.round(diff) === 0 ? "text-emerald-700 dark:text-emerald-400" : diff < 0 ? "text-destructive" : "text-amber-700 dark:text-amber-400");

function Section({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardContent className="p-4 space-y-3">
        <h2 className="font-semibold">{title}</h2>
        {children}
      </CardContent>
    </Card>
  );
}

/** Resumen de un día de un local: para revisar al cierre, imprimir o mandar por WhatsApp. */
export default function DaySummaryPage() {
  const { selectedBranch } = useApp();
  const today = localDay();
  const [params, setParams] = useSearchParams();
  const [date, setDateState] = useState(() => (/^\d{4}-\d{2}-\d{2}$/.test(params.get("fecha") ?? "") ? params.get("fecha")! : today));
  const setDate = (d: string) => { setDateState(d); setParams(d === today ? {} : { fecha: d }, { replace: true }); };
  const branchId = selectedBranch?.id;
  const summary = useQuery({ queryKey: ["day-summary", branchId, date], queryFn: () => apiClient.getDaySummary(branchId!, date), enabled: !!branchId && !!date });
  const s = summary.data;

  const copy = async () => {
    if (!s) return;
    try { await navigator.clipboard.writeText(daySummaryText(s)); toast.success("Resumen copiado"); }
    catch { toast.error("No se pudo copiar"); }
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><CalendarCheck className="h-6 w-6" aria-hidden="true" />Resumen del día</h1>
          <p className="text-muted-foreground">{selectedBranch?.name ?? "Elige un local"} · {longDate(date)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Día anterior" onClick={() => setDate(shiftDay(date, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <Input type="date" className="w-40" value={date} max={today} aria-label="Día" onChange={(e) => e.target.value && setDate(e.target.value)} />
          <Button variant="outline" size="icon" aria-label="Día siguiente" disabled={date >= today} onClick={() => setDate(shiftDay(date, 1))}><ChevronRight className="h-4 w-4" /></Button>
          {date !== today && <Button variant="ghost" size="sm" onClick={() => setDate(today)}>Hoy</Button>}
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm" disabled={!s}>
          <Link to={`/resumen-dia/imprimir?local=${encodeURIComponent(branchId ?? "")}&fecha=${date}`}><Printer className="h-4 w-4" aria-hidden="true" />Imprimir</Link>
        </Button>
        <Button asChild variant="outline" size="sm" disabled={!s}>
          <a href={s ? `https://wa.me/?text=${encodeURIComponent(daySummaryText(s))}` : undefined} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" aria-hidden="true" />WhatsApp</a>
        </Button>
        <Button variant="outline" size="sm" onClick={copy} disabled={!s}><Copy className="h-4 w-4" aria-hidden="true" />Copiar</Button>
      </div>

      {summary.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      {summary.isError && <p role="alert" className="text-destructive">No se pudo cargar el resumen. {summary.error instanceof Error ? summary.error.message : ""}</p>}
      {s && <SummaryBody s={s} />}
    </div>
  );
}

function SummaryBody({ s }: { s: DaySummary }) {
  const paid = PAYMENT_ORDER.filter((m) => s.payments[m]);
  const paidTotal = paid.reduce((t, m) => t + Math.max(0, s.payments[m]), 0);
  return (
    <>
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Card><CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Venta neta</p>
          <p className="text-2xl font-bold tabular-nums">{formatCurrency(s.sales.net)}</p>
          <p className="text-xs text-muted-foreground">{s.sales.tickets} {s.sales.tickets === 1 ? "boleta o factura" : "boletas y facturas"} · ticket {formatCurrency(s.sales.average)}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Ganancia bruta estimada</p>
          <p className="text-2xl font-bold tabular-nums">{formatCurrency(s.profit.profit)}</p>
          <p className="text-xs text-muted-foreground">
            {s.profit.marginPct != null ? `margen ${s.profit.marginPct}% sin IVA` : "sin costos registrados"}
            {s.profit.netRevenueWithoutCost ? ` · ${formatCurrency(s.profit.netRevenueWithoutCost)} vendido sin costo` : ""}
          </p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Devoluciones y anuladas</p>
          <p className="text-2xl font-bold tabular-nums">{formatCurrency(s.sales.refunds + s.sales.voidedTotal)}</p>
          <p className="text-xs text-muted-foreground">{formatCurrency(s.sales.refunds)} devuelto · {s.sales.voidedCount} anulada{s.sales.voidedCount === 1 ? "" : "s"}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Descuentos</p>
          <p className="text-2xl font-bold tabular-nums">{formatCurrency(s.sales.discounts)}</p>
          <p className="text-xs text-muted-foreground">{formatCurrency(s.sales.manualDiscounts)} a mano · {formatCurrency(s.sales.promoDiscounts)} promociones</p>
        </CardContent></Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Medios de pago">
          {paid.length ? (
            <ul className="space-y-2 text-sm">
              {paid.map((m) => (
                <li key={m}>
                  <div className="flex justify-between gap-2"><span>{getPaymentMethodLabel(m)}</span><span className="tabular-nums font-medium">{formatCurrency(s.payments[m])}</span></div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true">
                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${paidTotal ? Math.max(2, Math.round((Math.max(0, s.payments[m]) / paidTotal) * 100)) : 0}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Sin ventas este día.</p>}
          <p className="text-xs text-muted-foreground">Neto sin IVA {formatCurrency(s.sales.netWithoutTax)} · IVA {formatCurrency(s.sales.tax)}</p>
        </Section>

        <Section title="Cajas">
          {s.sessions.length ? (
            <ul className="divide-y text-sm">
              {s.sessions.map((c) => (
                <li key={c.id} className="py-2 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">{c.registerName} · {c.userName}</span>
                    <span className="text-muted-foreground">{time(c.openedAt)}–{c.closedAt ? time(c.closedAt) : "abierta"}</span>
                  </div>
                  {c.status === "CLOSED" && c.difference != null ? (
                    <p className="text-xs">
                      Efectivo: esperado {formatCurrency(c.expectedCash)}, contado {formatCurrency(c.declaredCash ?? 0)} · <span className={cn("font-medium", tone(c.difference))}>{cashDiff(c.difference)}</span>
                      {c.cardDifference != null && <> · Tarjetas: <span className={cn("font-medium", tone(c.cardDifference))}>{Math.round(c.cardDifference) === 0 ? "cuadran" : `${c.cardDifference > 0 ? "+" : "−"}${formatCurrency(Math.abs(c.cardDifference))}`}</span></>}
                    </p>
                  ) : <p className="text-xs text-muted-foreground">Efectivo esperado ahora: {formatCurrency(c.expectedCash)}</p>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">No se abrieron cajas.</p>}
        </Section>

        <Section title="Más vendidos">
          {s.products.length ? (
            <ol className="space-y-1 text-sm">
              {s.products.map((p, i) => (
                <li key={`${p.label}-${i}`} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words"><span className="text-muted-foreground tabular-nums">{i + 1}.</span> {p.label} <span className="text-muted-foreground">× {qty(p.units)}</span></span>
                  <span className="tabular-nums shrink-0">{formatCurrency(p.netRevenue)}</span>
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-muted-foreground">Sin ventas.</p>}
          {!!s.products.length && <p className="text-xs text-muted-foreground">Montos netos, sin IVA.</p>}
        </Section>

        <Section title="Por categoría">
          {s.categories.length ? (
            <ul className="space-y-1 text-sm">
              {s.categories.map((c) => (
                <li key={c.label} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words">{c.label}</span>
                  <span className="tabular-nums shrink-0">{formatCurrency(c.netRevenue)}{c.marginPct != null && <span className="text-muted-foreground"> · {c.marginPct}%</span>}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Sin ventas.</p>}
        </Section>

        <Section title="Cajeros">
          {s.cashiers.length ? (
            <ul className="space-y-1 text-sm">
              {s.cashiers.map((c) => (
                <li key={c.userId} className="flex justify-between gap-3"><span>{c.name}</span><span className="tabular-nums">{c.tickets} · {formatCurrency(c.total)}</span></li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Sin ventas.</p>}
        </Section>

        <Section title="Movimientos de caja y gastos">
          {s.movements.items.length ? (
            <ul className="space-y-1 text-sm">
              {s.movements.items.map((m, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words"><span className="text-muted-foreground">{time(m.createdAt)} {m.registerName}</span> · {getCashMovementConceptLabel(m.concept)}{m.reason ? `: ${m.reason}` : ""}</span>
                  <span className={cn("tabular-nums shrink-0", m.type === "OUT" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400")}>{m.type === "OUT" ? "−" : "+"}{formatCurrency(m.amount)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Sin movimientos de caja.</p>}
          {s.expenses.items.length > 0 && (
            <ul className="space-y-1 border-t pt-2 text-sm">
              {s.expenses.items.map((e, i) => (
                <li key={i} className="flex justify-between gap-3"><span className="min-w-0 break-words">{expenseCategoryLabel(e.category)}: {e.description}</span><span className="tabular-nums shrink-0">{formatCurrency(e.amount)}</span></li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Entradas {formatCurrency(s.movements.in)} · salidas {formatCurrency(s.movements.out)}{s.expenses.total ? ` · gastos anotados ${formatCurrency(s.expenses.total)}` : ""}
          </p>
        </Section>

        {!!s.losses?.count && (
          <Section title="Mermas">
            <ul className="space-y-1 text-sm">
              {s.losses.items.map((l, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words">{l.productName} <span className="text-muted-foreground">× {qty(l.quantity)} · {lossReasonLabel(l.reason)}</span></span>
                  <span className="tabular-nums shrink-0">{l.value != null ? formatCurrency(l.value) : <span className="text-muted-foreground">sin costo</span>}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              {s.losses.count} {s.losses.count === 1 ? "baja" : "bajas"} · {formatCurrency(s.losses.value)} a costo{s.losses.count > s.losses.items.length ? ` (se muestran las ${s.losses.items.length} de más valor)` : ""}
              {" · "}<Link to={`/admin/mermas`} className="underline underline-offset-2">Ver mermas</Link>
            </p>
          </Section>
        )}

        {!!s.offline?.count && (
          <Section title="Ventas sin conexión">
            <p className="text-sm">
              {s.offline.count} {s.offline.count === 1 ? "venta hecha" : "ventas hechas"} sin internet por {formatCurrency(s.offline.total)}, registradas al volver la conexión.
            </p>
            {s.offline.toReview.length > 0 && (
              <ul className="space-y-2 text-sm">
                {s.offline.toReview.map((d) => (
                  <li key={d.id} className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2">
                    <Link to={`/comprobante/${d.id}`} className="font-medium underline underline-offset-2">{d.folio ? `N° ${d.folio}` : "Venta"} · {formatCurrency(d.total)}</Link>
                    <p className="break-words">Revisar: {d.issues.join("; ")}</p>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>

      <p className="text-sm text-muted-foreground">
        Fiado: vendido {formatCurrency(s.account.charged)}, abonado {formatCurrency(s.account.paid)} · Facturas de compra ingresadas: {s.purchases.count}{s.purchases.count ? ` (${formatCurrency(s.purchases.total)})` : ""}
      </p>
    </>
  );
}
