import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Calculator, Printer } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { OpenCashSession } from "@/types";
import { formatCurrency, formatDateTime, getCashMovementConceptLabel } from "@/utils/format";
import { cardDifferenceLabel, countRows, differenceLabel } from "@/utils/cash";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, exportCsv, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const diffTone = (diff: number) => (Math.round(diff) === 0 ? "text-emerald-600" : diff > 0 ? "text-orange-600" : "text-destructive");
const daysAgo = (n: number) => new Date(Date.parse(`${localDay()}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Historial de cierres de caja: cuánto se esperaba, cuánto se contó y la diferencia. */
export default function CashClosingsPage() {
  const { selectedBranch, branches } = useApp();
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => localDay());
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [detail, setDetail] = useState<OpenCashSession | null>(null);
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;
  const validRange = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const closings = useQuery({
    queryKey: ["cash-closings", branchId ?? "all", from, to],
    queryFn: () => apiClient.getClosedCashSessions({ branchId, from, to }),
    enabled: validRange && (scope === "all" || !!selectedBranch), placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => (closings.data ?? []).filter((c) => !onlyDiff || Math.round(c.difference ?? 0) !== 0 || Math.round(c.cardDifference ?? 0) !== 0), [closings.data, onlyDiff]);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const all = closings.data ?? [];
  const missing = all.filter((c) => (c.difference ?? 0) < 0);
  const extra = all.filter((c) => (c.difference ?? 0) > 0);
  const sum = (list: OpenCashSession[]) => list.reduce((s, c) => s + (c.difference ?? 0), 0);

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Calculator className="h-6 w-6" aria-hidden="true" />Cierres de caja</h1>
        <p className="text-muted-foreground">{scope === "all" ? "Todos tus locales" : selectedBranch.name} · lo esperado contra lo contado en cada cierre</p>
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
        <label className="flex items-center gap-2 text-sm h-10"><input type="checkbox" className="h-4 w-4" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />Solo con diferencia</label>
        <Button variant="outline" disabled={!rows.length} onClick={() => exportCsv(`cierres_${from}_${to}.csv`, [
          ["Cierre", "Local", "Caja", "Abrió", "Fondo", "Ventas", "Esperado", "Contado", "Diferencia", "Tarjetas sistema", "Máquina tarjetas", "Diferencia tarjetas", "Nota"],
          ...rows.map((c) => [c.closedAt ?? "", c.branchName, c.registerName, c.userName, c.initialFund, c.salesNet, c.expectedCash, c.declaredCash ?? "", c.difference ?? "",
            c.cardExpected ?? "", c.cardDeclared ?? "", c.cardDifference ?? "", c.closingNotes ?? ""]),
        ])}>Exportar CSV</Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card><CardContent className="pt-5">
          <p className="text-sm text-muted-foreground">Cierres</p>
          <p className="text-2xl font-semibold tabular-nums mt-1">{all.length}</p>
          <p className="text-xs text-muted-foreground mt-1">{all.length - missing.length - extra.length} cuadraron</p>
        </CardContent></Card>
        <Card className={cn(missing.length > 0 && "border-destructive/50")}><CardContent className="pt-5">
          <p className="text-sm text-muted-foreground">Faltantes ({missing.length})</p>
          <p className={cn("text-2xl font-semibold tabular-nums mt-1", missing.length > 0 && "text-destructive")}>{formatCurrency(-sum(missing))}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-5">
          <p className="text-sm text-muted-foreground">Sobrantes ({extra.length})</p>
          <p className={cn("text-2xl font-semibold tabular-nums mt-1", extra.length > 0 && "text-orange-600")}>{formatCurrency(sum(extra))}</p>
        </CardContent></Card>
      </div>

      {!validRange && <p role="alert" className="text-destructive text-sm">Revisa las fechas: «Desde» tiene que ser antes de «Hasta».</p>}
      {closings.isError && <p role="alert" className="text-destructive">{closings.error.message}</p>}
      {closings.isPending && validRange && <p role="status" className="text-muted-foreground">Cargando…</p>}

      <div className="md:border md:rounded-lg md:overflow-x-auto">
        <table className="table-cards w-full text-sm">
          <thead className="bg-muted"><tr>{["Cierre", "Caja", "Ventas", "Esperado", "Contado", "Diferencia", ""].map((h, i) => <th key={i} className={cn("p-3", i >= 2 && i <= 5 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="border-t">
                <td data-label="Cierre" className="p-3 whitespace-nowrap">{c.closedAt ? formatDateTime(c.closedAt) : "—"}</td>
                <td data-label="Caja" className="p-3">
                  <div className="min-w-0">
                    <span className="font-medium">{c.registerName}</span>
                    <span className="block text-xs text-muted-foreground">{scope === "all" ? `${c.branchName} · ` : ""}{c.userName}</span>
                  </div>
                </td>
                <td data-label="Ventas" className="p-3 text-right tabular-nums">
                  <div><span>{formatCurrency(c.salesNet)}</span><span className="block text-xs text-muted-foreground">{c.salesCount} {c.salesCount === 1 ? "venta" : "ventas"}</span></div>
                </td>
                <td data-label="Esperado" className="p-3 text-right tabular-nums">{formatCurrency(c.expectedCash)}</td>
                <td data-label="Contado" className="p-3 text-right tabular-nums">
                  <div><span>{formatCurrency(c.declaredCash ?? 0)}</span>{c.closingCount && <span className="block text-xs text-muted-foreground">con conteo</span>}</div>
                </td>
                <td data-label="Diferencia" className="p-3 text-right tabular-nums">
                  <div>
                    <span className={cn("font-medium", diffTone(c.difference ?? 0))}>{differenceLabel(c.difference ?? 0, formatCurrency)}</span>
                    {c.cardDifference != null && (
                      <span className={cn("block text-xs", Math.round(c.cardDifference) === 0 ? "text-muted-foreground" : diffTone(c.cardDifference))}>
                        Tarjetas: {Math.round(c.cardDifference) === 0 ? "cuadran" : `${c.cardDifference > 0 ? "+" : "−"}${formatCurrency(Math.abs(c.cardDifference))}`}
                      </span>
                    )}
                  </div>
                </td>
                <td data-label="" className="p-3 text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => setDetail(c)}>Ver</Button>
                    <Button asChild size="sm" variant="ghost"><Link to={`/cierre/${c.id}`} aria-label={`Imprimir cierre de ${c.registerName}`}><Printer className="h-4 w-4" aria-hidden="true" /></Link></Button>
                  </div>
                </td>
              </tr>
            ))}
            {!closings.isPending && !rows.length && (
              <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">{onlyDiff ? "Todos los cierres del período cuadraron." : "No hay cierres de caja en estas fechas."}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <DetailDialog closing={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

function DetailDialog({ closing, onClose }: { closing: OpenCashSession | null; onClose: () => void }) {
  const summary = useQuery({ queryKey: ["cash-summary", closing?.id], queryFn: () => apiClient.getSessionSummary(closing!.id), enabled: !!closing });
  const s = summary.data;
  const line = (label: string, value: number, cls = "") => (
    <div className={cn("flex justify-between gap-3 py-1.5", cls)}><dt>{label}</dt><dd className="tabular-nums">{formatCurrency(value)}</dd></div>
  );
  const countTable = (title: string, count?: Record<string, number>) => {
    const rows = countRows(count);
    return (
      <div>
        <p className="text-xs font-medium text-muted-foreground mb-1">{title}</p>
        {rows.length ? (
          <ul className="text-sm space-y-0.5">
            {rows.map((r) => <li key={r.value} className="flex justify-between tabular-nums"><span>{formatCurrency(r.value)} × {r.quantity}</span><span>{formatCurrency(r.subtotal)}</span></li>)}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Se escribió el total.</p>}
      </div>
    );
  };
  return (
    <Dialog open={!!closing} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{closing ? `${closing.registerName} · ${closing.branchName}` : ""}</DialogTitle>
          <DialogDescription>{closing ? `${closing.userName} · ${formatDateTime(closing.openedAt)} → ${closing.closedAt ? formatDateTime(closing.closedAt) : ""}` : ""}</DialogDescription>
        </DialogHeader>
        {summary.isPending && <p role="status" className="text-sm text-muted-foreground">Cargando…</p>}
        {summary.isError && <p role="alert" className="text-sm text-destructive">{summary.error.message}</p>}
        {s && closing && (
          <div className="space-y-4 text-sm">
            <dl className="divide-y">
              {line("Fondo inicial", s.session.initialFund)}
              {line("Ventas en efectivo", s.totalCashSales)}
              {line("Ventas con tarjeta", s.totalCardSales)}
              {line("Ventas por transferencia", s.totalTransferSales)}
              {!!s.totalOtherSales && line("Otros medios", s.totalOtherSales)}
              {!!s.totalAccountSales && line("Fiado", s.totalAccountSales)}
              {line("Total ventas", s.totalSales, "font-semibold")}
            </dl>
            {s.movements.length > 0 && (
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-1">Movimientos de caja</p>
                <ul className="space-y-0.5">
                  {s.movements.map((m) => (
                    <li key={m.id} className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">{getCashMovementConceptLabel(m.concept)}{m.reason ? ` · ${m.reason}` : ""}</span>
                      <span className={cn("tabular-nums whitespace-nowrap", m.type === "OUT" && "text-destructive")}>{m.type === "OUT" ? "−" : "+"}{formatCurrency(m.amount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <dl className="divide-y rounded-md border px-3">
              {line("Efectivo esperado", s.expectedCash)}
              {line("Efectivo contado", s.session.declaredCash ?? 0)}
              <div className={cn("flex justify-between gap-3 py-1.5 font-semibold", diffTone(s.session.difference ?? 0))}>
                <dt>Diferencia</dt><dd className="tabular-nums">{differenceLabel(s.session.difference ?? 0, formatCurrency)}</dd>
              </div>
            </dl>
            {s.session.cardExpected != null && (
              <dl className="divide-y rounded-md border px-3">
                {line(`Tarjetas según el sistema (${s.session.cardCount ?? 0} ${s.session.cardCount === 1 ? "pago" : "pagos"})`, s.session.cardExpected)}
                {s.session.cardDeclared != null
                  ? <>
                      {line("Máquina de tarjetas", s.session.cardDeclared)}
                      <div className={cn("flex justify-between gap-3 py-1.5 font-semibold", diffTone(s.session.cardDifference ?? 0))}>
                        <dt>Tarjetas</dt><dd className="tabular-nums text-right">{cardDifferenceLabel(s.session.cardDifference ?? 0, formatCurrency)}</dd>
                      </div>
                    </>
                  : <p className="py-1.5 text-muted-foreground">No se anotó el total de la máquina.</p>}
              </dl>
            )}
            {s.session.closingNotes && <p><span className="text-muted-foreground">Comentario:</span> {s.session.closingNotes}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              {countTable("Conteo al cerrar", s.session.closingCount)}
              {countTable("Conteo al abrir", s.session.openingCount)}
            </div>
            <Button asChild variant="outline" className="w-full"><Link to={`/cierre/${closing.id}`}><Printer className="h-4 w-4 mr-2" aria-hidden="true" />Imprimir</Link></Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
