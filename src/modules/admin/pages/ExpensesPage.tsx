import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Wallet } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { Expense, ExpenseCategory, ExpenseMethod } from "@/types";
import { formatCurrency, getPaymentMethodLabel } from "@/utils/format";
import {
  EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS, EXPENSE_METHODS, expenseCategoryLabel, monthLabel, monthRange, parsePesos, sameDayIn, shiftMonth,
} from "@/utils/expenses";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, exportCsv, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-CL");
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const tone = (n: number) => (n < 0 ? "text-destructive" : n > 0 ? "text-success" : "");
const pct = (part: number, whole: number) => `${((part / whole) * 100).toLocaleString("es-CL", { maximumFractionDigits: 1 })}%`;

/** Gastos del local y resultado del mes: ganancia bruta (venta neta − costo) − gastos. */
export default function ExpensesPage() {
  const { selectedBranch, branches } = useApp();
  const qc = useQueryClient();
  const thisMonth = localDay().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const [category, setCategory] = useState<"" | ExpenseCategory>("");
  const [adding, setAdding] = useState(false);
  const [copying, setCopying] = useState(false);
  const [removing, setRemoving] = useState<Expense | null>(null);
  const multi = branches.length > 1;
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;
  const [from, to] = monthRange(month);
  const enabled = scope === "all" || !!selectedBranch;
  // El mes que viene (para dejar anotado un arriendo) y dos años hacia atrás.
  const months = useMemo(() => Array.from({ length: 25 }, (_, i) => shiftMonth(thisMonth, 1 - i)), [thisMonth]);

  const results = useQuery({
    queryKey: ["monthly-results", branchId ?? "all", month],
    queryFn: () => apiClient.getMonthlyResults({ branchId, month }),
    enabled, placeholderData: keepPreviousData,
  });
  const expenses = useQuery({
    queryKey: ["expenses", branchId ?? "all", month],
    queryFn: () => apiClient.getExpenses({ branchId, from, to }),
    enabled, placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => (expenses.data ?? []).filter((e) => !category || e.category === category), [expenses.data, category]);
  useEffect(() => setCategory(""), [month, branchId]);

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const r = results.data?.month === month ? results.data : undefined;
  const totalExpenses = r ? r.expenses + r.cashExpenses + r.losses : 0;
  const running = month >= thisMonth;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["expenses"] }), qc.invalidateQueries({ queryKey: ["monthly-results"] })]);
  const scopeName = scope === "all" ? "Todos tus locales" : selectedBranch.name;
  const maxResult = Math.max(1, ...(results.data?.months ?? []).map((m) => Math.abs(m.result)));

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Wallet className="h-6 w-6" aria-hidden="true" />Gastos y resultado</h1>
        <p className="text-muted-foreground">{scopeName} · lo que queda después de pagar los gastos del local</p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <Filter label="Mes">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Mes anterior" disabled={month <= months[months.length - 1]!} onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
            <select className={cn(selectClass, "w-52")} value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Mes">
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
            <Button variant="outline" size="icon" aria-label="Mes siguiente" disabled={month >= months[0]!} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </Filter>
        {multi && (
          <Filter label="Locales">
            <select className={cn(selectClass, "w-48")} value={scope} onChange={(e) => setScope(e.target.value as "branch" | "all")}>
              <option value="branch">{selectedBranch.name}</option>
              <option value="all">Todos mis locales</option>
            </select>
          </Filter>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setAdding(true)}>Agregar gasto</Button>
          <Button variant="outline" onClick={() => setCopying(true)}>Copiar del mes anterior</Button>
        </div>
      </div>

      {results.isError && <p role="alert" className="text-destructive">{results.error.message} <Button variant="outline" size="sm" onClick={() => results.refetch()}>Reintentar</Button></p>}
      {!r && results.isFetching && <p role="status" className="text-muted-foreground">Calculando…</p>}

      {r && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Ganancia bruta</p>
              <p className={cn("text-2xl font-semibold tabular-nums mt-1", tone(r.grossProfit))}>{formatCurrency(r.grossProfit)}</p>
              <p className="text-xs text-muted-foreground mt-1">Venta neta {formatCurrency(r.netRevenue)} − costo {formatCurrency(r.cost)}</p>
            </CardContent></Card>
            <Card><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">{r.losses ? "Gastos y mermas" : "Gastos"}</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{formatCurrency(totalExpenses)}</p>
              <p className="text-xs text-muted-foreground mt-1">{formatCurrency(r.expenses)} registrados + {formatCurrency(r.cashExpenses)} desde la caja{r.losses ? ` + ${formatCurrency(r.losses)} en mermas` : ""}</p>
            </CardContent></Card>
            <Card className={cn(r.result < 0 && "border-destructive/50")}><CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Resultado {running ? "(mes en curso)" : "del mes"}</p>
              <p className={cn("text-2xl font-semibold tabular-nums mt-1", tone(r.result))} data-testid="month-result">{formatCurrency(r.result)}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {r.result < 0 ? "Los gastos superan la ganancia" : r.netRevenue > 0 ? `${pct(r.result, r.netRevenue)} de la venta neta` : "Sin ventas este mes"}
              </p>
            </CardContent></Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Cómo se calcula</CardTitle></CardHeader>
              <CardContent className="text-sm">
                <dl className="divide-y">
                  {([
                    ["Venta neta (sin IVA, menos devoluciones)", r.netRevenue, ""],
                    ["− Costo de lo vendido", -r.cost, ""],
                    ["= Ganancia bruta", r.grossProfit, "font-semibold"],
                    ["− Gastos registrados aquí", -r.expenses, ""],
                    ["− Gastos pagados con la caja", -r.cashExpenses, ""],
                    ["− Mermas (a costo)", -r.losses, ""],
                    ["= Resultado", r.result, cn("font-semibold", tone(r.result))],
                  ] as const).map(([label, value, cls]) => (
                    <div key={label} className={cn("flex justify-between gap-3 py-2", cls)}>
                      <dt>{label}</dt><dd className="tabular-nums whitespace-nowrap">{formatCurrency(value)}</dd>
                    </div>
                  ))}
                </dl>
                <div className="text-xs text-muted-foreground space-y-1 mt-3">
                  <p>Lo que sale de la caja como «Gasto menor» o «Aguinaldo» ya se suma solo: no lo registres de nuevo. Los adelantos a trabajadores no se suman (son parte del sueldo).</p>
                  <p>La ganancia es sin IVA; los gastos se cuentan por lo que pagaste y las mermas (vencidos, dañados, robos, consumo interno) a su costo.</p>
                  {r.netRevenueWithoutCost > 0 && (
                    <p className="text-amber-700 dark:text-amber-400">
                      {formatCurrency(r.netRevenueWithoutCost)} de venta neta son de productos sin costo registrado y no entran en la ganancia. Se arregla registrando sus facturas de compra.
                    </p>
                  )}
                  <p className="flex flex-wrap gap-x-4">
                    <Link to="/admin/ganancia" className="underline underline-offset-2">Ver la ganancia por producto</Link>
                    <Link to="/admin/mermas" className="underline underline-offset-2">Ver las mermas</Link>
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Gastos por categoría</CardTitle></CardHeader>
              <CardContent className="text-sm">
                {totalExpenses === 0 ? (
                  <p className="text-muted-foreground py-2">Sin gastos en {monthLabel(month).toLowerCase()}.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {[...r.byCategory.map((c) => ({ key: c.category, label: expenseCategoryLabel(c.category), amount: c.amount, muted: false })),
                      ...(r.cashExpenses > 0 ? [{ key: "cash", label: "Pagado con la caja (gastos menores y aguinaldos)", amount: r.cashExpenses, muted: true }] : [])]
                      .map((c) => (
                        <li key={c.key}>
                          <div className="flex justify-between gap-3">
                            <span className={cn(c.muted && "text-muted-foreground")}>{c.label}</span>
                            <span className="tabular-nums whitespace-nowrap">{formatCurrency(c.amount)} <span className="text-muted-foreground">· {pct(c.amount, totalExpenses)}</span></span>
                          </div>
                          <div className="h-1.5 rounded bg-muted mt-1" aria-hidden="true">
                            <div className={cn("h-full rounded", c.muted ? "bg-muted-foreground/40" : "bg-primary/70")} style={{ width: `${Math.max(2, (c.amount / totalExpenses) * 100)}%` }} />
                          </div>
                        </li>
                      ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      <section className="space-y-3" aria-labelledby="expenses-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="expenses-title" className="text-lg font-semibold">Gastos de {monthLabel(month).toLowerCase()}</h2>
          <div className="flex flex-wrap items-end gap-2">
            <Filter label="Categoría">
              <select className={cn(selectClass, "w-56")} value={category} onChange={(e) => setCategory(e.target.value as "" | ExpenseCategory)}>
                <option value="">Todas</option>
                {EXPENSE_CATEGORY_KEYS.filter((c) => (expenses.data ?? []).some((e) => e.category === c)).map((c) => <option key={c} value={c}>{EXPENSE_CATEGORIES[c].label}</option>)}
              </select>
            </Filter>
            <Button variant="outline" disabled={!rows.length} onClick={() => exportCsv(`gastos_${month}.csv`, [
              ["Fecha", "Local", "Categoría", "Descripción", "Medio", "Monto", "Nota", "Registró"],
              ...rows.map((e) => [e.date, e.branchName, expenseCategoryLabel(e.category), e.description, getPaymentMethodLabel(e.method), e.amount, e.notes ?? "", e.createdByName]),
            ])}>Exportar CSV</Button>
          </div>
        </div>
        {expenses.isError && <p role="alert" className="text-destructive">{expenses.error.message}</p>}
        <div className="md:border md:rounded-lg md:overflow-x-auto">
          <table className="table-cards w-full text-sm">
            <thead className="bg-muted"><tr>{["Fecha", "Categoría", "Detalle", "Medio", "Monto", ""].map((h, i) => <th key={i} className={cn("p-3", i === 4 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="border-t">
                  <td data-label="Fecha" className="p-3 whitespace-nowrap">{fmtDay(e.date)}</td>
                  <td data-label="Categoría" className="p-3">{expenseCategoryLabel(e.category)}</td>
                  <td data-label="Detalle" className="p-3">
                    <div className="min-w-0">
                      <span className="font-medium break-words">{e.description}</span>
                      {e.notes && <span className="block text-xs text-muted-foreground break-words">{e.notes}</span>}
                      <span className="block text-xs text-muted-foreground">{scope === "all" ? `${e.branchName} · ` : ""}{e.createdByName}</span>
                    </div>
                  </td>
                  <td data-label="Medio" className="p-3">{getPaymentMethodLabel(e.method)}</td>
                  <td data-label="Monto" className="p-3 text-right tabular-nums font-medium">{formatCurrency(e.amount)}</td>
                  <td data-label="" className="p-3 text-right">
                    <Button size="sm" variant="outline" onClick={() => setRemoving(e)} aria-label={`Eliminar gasto ${e.description}`}>Eliminar</Button>
                  </td>
                </tr>
              ))}
              {!expenses.isPending && !rows.length && (
                <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">
                  {category ? "No hay gastos de esta categoría." : `No hay gastos registrados en ${monthLabel(month).toLowerCase()}. Agrega el arriendo, la luz o los sueldos, o cópialos del mes anterior.`}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {results.data && results.data.months.length > 0 && (
        <section className="space-y-3" aria-labelledby="months-title">
          <h2 id="months-title" className="text-lg font-semibold">Últimos 6 meses</h2>
          <div className="md:border md:rounded-lg md:overflow-x-auto">
            <table className="table-cards w-full text-sm">
              <thead className="bg-muted"><tr>{["Mes", "Venta neta", "Ganancia bruta", "Gastos y mermas", "Resultado"].map((h, i) => <th key={h} className={cn("p-3", i ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
              <tbody>
                {[...results.data.months].reverse().map((m) => (
                  <tr key={m.month} className={cn("border-t", m.month === month && "bg-muted/50")}>
                    <td data-label="Mes" className="p-3">
                      <button type="button" className="underline-offset-2 hover:underline text-left" onClick={() => setMonth(m.month)} aria-current={m.month === month ? "true" : undefined}>
                        {monthLabel(m.month)}
                      </button>
                    </td>
                    <td data-label="Venta neta" className="p-3 text-right tabular-nums">{formatCurrency(m.netRevenue)}</td>
                    <td data-label="Ganancia bruta" className="p-3 text-right tabular-nums">{formatCurrency(m.grossProfit)}</td>
                    <td data-label="Gastos y mermas" className="p-3 text-right tabular-nums">{formatCurrency(m.expenses + m.cashExpenses + m.losses)}</td>
                    <td data-label="Resultado" className="p-3 text-right">
                      <div className="min-w-0 sm:min-w-28">
                        <span className={cn("tabular-nums font-medium", tone(m.result))}>{formatCurrency(m.result)}</span>
                        <span className="block h-1.5 rounded bg-muted mt-1 ml-auto w-24" aria-hidden="true">
                          <span className={cn("block h-full rounded ml-auto", m.result < 0 ? "bg-destructive/70" : "bg-success/70")} style={{ width: `${(Math.abs(m.result) / maxResult) * 100}%` }} />
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <ExpenseDialog open={adding} month={month} branchId={selectedBranch.id} onClose={() => setAdding(false)} onDone={async () => { setAdding(false); await refresh(); }} />
      {copying && <CopyDialog month={month} branchId={branchId} current={expenses.data ?? []} onClose={() => setCopying(false)} onDone={async () => { setCopying(false); await refresh(); }} />}
      <DeleteDialog expense={removing} onClose={() => setRemoving(null)} onDone={async () => { setRemoving(null); await refresh(); }} />
    </div>
  );
}

function ExpenseDialog({ open, month, branchId, onClose, onDone }: { open: boolean; month: string; branchId: string; onClose: () => void; onDone: () => void }) {
  const { branches } = useApp();
  const [branch, setBranch] = useState(branchId);
  const [category, setCategory] = useState<ExpenseCategory>("RENT");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(localDay());
  const [method, setMethod] = useState<ExpenseMethod>("TRANSFER");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const today = localDay();
    setBranch(branchId); setCategory("RENT"); setDescription(""); setAmount(""); setMethod("TRANSFER"); setNotes("");
    setDate(month === today.slice(0, 7) ? today : `${month}-01`);
  }, [open, month, branchId]);
  const value = parsePesos(amount);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) return toast.error("Describe el gasto");
    if (!Number.isFinite(value) || value <= 0) return toast.error("Ingresa un monto mayor a 0, en pesos");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return toast.error("Elige la fecha del gasto");
    setBusy(true);
    try {
      await apiClient.createExpense({ branchId: branch, category, description: description.trim(), amount: value, date, method, notes: notes.trim() || undefined });
      toast.success(`Gasto de ${formatCurrency(value)} registrado`);
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo registrar el gasto"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Agregar gasto</DialogTitle>
            <DialogDescription>Gastos pagados por fuera de la caja: arriendo, cuentas, sueldos, patentes…</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            {branches.length > 1 && (
              <div className="space-y-1 col-span-2">
                <Label htmlFor="ex-branch">Local</Label>
                <select id="ex-branch" className={selectClass} value={branch} onChange={(e) => setBranch(e.target.value)}>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            )}
            <div className="space-y-1 col-span-2">
              <Label htmlFor="ex-category">Categoría</Label>
              <select id="ex-category" className={selectClass} value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
                {EXPENSE_CATEGORY_KEYS.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORIES[c].label}</option>)}
              </select>
            </div>
            <div className="space-y-1 col-span-2">
              <Label htmlFor="ex-description">Descripción</Label>
              <Input id="ex-description" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={EXPENSE_CATEGORIES[category].example} autoComplete="off" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ex-amount">Monto</Label>
              <Input id="ex-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular-nums" placeholder="350.000" aria-describedby="ex-amount-hint" />
              <p id="ex-amount-hint" className="text-xs text-muted-foreground min-h-4" aria-live="polite">{amount && (Number.isFinite(value) ? formatCurrency(value) : "Monto no válido")}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ex-date">Fecha</Label>
              <Input id="ex-date" type="date" className="min-w-0" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ex-method">Medio de pago</Label>
              <select id="ex-method" className={selectClass} value={method} onChange={(e) => setMethod(e.target.value as ExpenseMethod)}>
                {EXPENSE_METHODS.map((m) => <option key={m} value={m}>{getPaymentMethodLabel(m)}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ex-notes">Nota</Label>
              <Input id="ex-notes" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="N° boleta, mes…" />
            </div>
          </div>
          {method === "CASH" && <p className="text-xs text-muted-foreground">Si el efectivo sale de una caja del POS, regístralo allá como «Gasto menor» (baja el efectivo esperado y se suma solo aquí).</p>}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar gasto"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type CopyItem = { expense: Expense; checked: boolean; amount: string; duplicate: boolean };

/** Repite los gastos del mes anterior (arriendo, sueldos…) con el mismo día en el mes elegido. */
function CopyDialog({ month, branchId, current, onClose, onDone }: { month: string; branchId?: string; current: Expense[]; onClose: () => void; onDone: () => void }) {
  const prev = shiftMonth(month, -1);
  const [from, to] = monthRange(prev);
  const source = useQuery({ queryKey: ["expenses", branchId ?? "all", prev], queryFn: () => apiClient.getExpenses({ branchId, from, to }) });
  const [items, setItems] = useState<CopyItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (items || !source.data) return;
    const key = (e: Expense) => `${e.branchId}|${e.category}|${e.description.trim().toLowerCase()}`;
    const existing = new Set(current.map(key));
    setItems([...source.data].reverse().map((e) => ({ expense: e, checked: !existing.has(key(e)), amount: e.amount.toLocaleString("es-CL"), duplicate: existing.has(key(e)) })));
  }, [source.data, items, current]);
  const chosen = (items ?? []).filter((i) => i.checked);
  const invalid = chosen.some((i) => !(parsePesos(i.amount) > 0));
  const total = chosen.reduce((s, i) => s + (parsePesos(i.amount) || 0), 0);
  const update = (id: string, patch: Partial<CopyItem>) => setItems((list) => list?.map((i) => (i.expense.id === id ? { ...i, ...patch } : i)) ?? null);

  const submit = async () => {
    if (invalid) return toast.error("Revisa los montos marcados");
    setBusy(true);
    let done = 0;
    try {
      for (const { expense: e, amount } of chosen) {
        await apiClient.createExpense({
          branchId: e.branchId, category: e.category, description: e.description, amount: parsePesos(amount),
          date: sameDayIn(e.date, month), method: e.method, notes: e.notes,
        });
        done++;
      }
      toast.success(done === 1 ? "Se copió 1 gasto" : `Se copiaron ${done} gastos`);
      onDone();
    } catch (err) {
      toast.error(`${done ? `Se copiaron ${done}; ` : ""}${errorMessage(err, "no se pudo copiar")}`);
      if (done) onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Copiar gastos de {monthLabel(prev).toLowerCase()}</DialogTitle>
          <DialogDescription>Quedan con el mismo día en {monthLabel(month).toLowerCase()}. Ajusta los montos que cambiaron (la luz, el agua…).</DialogDescription>
        </DialogHeader>
        {source.isPending && <p role="status" className="text-sm text-muted-foreground">Cargando…</p>}
        {source.isError && <p role="alert" className="text-sm text-destructive">{source.error.message}</p>}
        {items && !items.length && <p className="text-sm text-muted-foreground">No hay gastos registrados en {monthLabel(prev).toLowerCase()}.</p>}
        {items && items.length > 0 && (
          <ul className="divide-y border rounded-md max-h-[50vh] overflow-y-auto">
            {items.map((i) => (
              <li key={i.expense.id} className="flex items-center gap-3 p-2.5">
                <Checkbox id={`cp-${i.expense.id}`} checked={i.checked} onCheckedChange={(v) => update(i.expense.id, { checked: v === true })} />
                <label htmlFor={`cp-${i.expense.id}`} className="min-w-0 flex-1 text-sm">
                  <span className="block font-medium truncate">{i.expense.description}</span>
                  <span className="block text-xs text-muted-foreground truncate">
                    {expenseCategoryLabel(i.expense.category)}{branchId ? "" : ` · ${i.expense.branchName}`} · día {Number(i.expense.date.slice(8))}
                  </span>
                  {i.duplicate && <span className="block text-xs text-amber-700 dark:text-amber-400">Ya está en {monthLabel(month).toLowerCase()}</span>}
                </label>
                <Input aria-label={`Monto de ${i.expense.description}`} inputMode="numeric" className="w-28 tabular-nums text-right" value={i.amount}
                  onChange={(e) => update(i.expense.id, { amount: e.target.value, checked: true })} />
              </li>
            ))}
          </ul>
        )}
        <DialogFooter className="gap-2 sm:gap-0 sm:items-center">
          {chosen.length > 0 && <p className="text-sm text-muted-foreground sm:mr-auto">{chosen.length} {chosen.length === 1 ? "gasto" : "gastos"} · {formatCurrency(total)}</p>}
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button type="button" onClick={submit} disabled={busy || !chosen.length}>{busy ? "Copiando…" : "Copiar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ expense, onClose, onDone }: { expense: Expense | null; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!expense) return;
    setBusy(true);
    try {
      await apiClient.deleteExpense(expense.id);
      toast.success("Gasto eliminado");
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo eliminar el gasto"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!expense} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>¿Eliminar este gasto?</DialogTitle>
          <DialogDescription>{expense ? `${expense.description} · ${formatCurrency(expense.amount)} · ${fmtDay(expense.date)}` : ""}. Queda registrado en la auditoría.</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button variant="destructive" onClick={remove} disabled={busy}>{busy ? "Eliminando…" : "Eliminar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
