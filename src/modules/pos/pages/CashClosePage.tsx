import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CheckCircle2, Printer } from "lucide-react";
import { useApp } from "@/state/AppContext";
import { apiClient } from "@/api";
import { usePendingSales } from "@/offline/outbox";
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import CashCounter from "@/components/CashCounter";
import { formatCurrency, formatDateTime, getCashMovementConceptLabel } from "@/utils/format";
import { type CountDraft, cardDifferenceLabel, countTotal, differenceLabel, draftToCount } from "@/utils/cash";
import { parsePesos } from "@/utils/expenses";
import type { CashSession, CashSessionSummary } from "@/types";
import { cn } from "@/lib/utils";

const diffTone = (diff: number) => (Math.round(diff) === 0 ? "text-success" : diff > 0 ? "text-warning" : "text-destructive");

/**
 * Cierre de caja: resumen de la sesión, conteo de billetes y monedas (o el total escrito),
 * diferencia contra lo esperado y comprobante para imprimir. El monto contado parte vacío:
 * se cuenta primero, no se acepta lo que dice el sistema.
 */
export default function CashClosePage() {
  const { currentSession, selectedCashRegister, setCurrentSession } = useApp();
  const [summary, setSummary] = useState<CashSessionSummary | null>(null);
  const [mode, setMode] = useState<"count" | "total">("count");
  const [draft, setDraft] = useState<CountDraft>({});
  const [totalStr, setTotalStr] = useState("");
  const [notes, setNotes] = useState("");
  const [cardStr, setCardStr] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closed, setClosed] = useState<CashSession | null>(null);
  // Ventas hechas sin conexión en esta caja que aún no llegan: el cierre no las contaría.
  const pendingHere = usePendingSales().filter((s) => s.sessionId === currentSession?.id);

  const canUsePage = !!currentSession && !!selectedCashRegister;

  useEffect(() => {
    if (!canUsePage || !currentSession) return;
    let alive = true;
    setLoading(true);
    setDraft({}); setTotalStr(""); setNotes(""); setCardStr("");
    apiClient.getSessionSummary(currentSession.id)
      .then((s) => { if (alive) setSummary(s); })
      .catch(() => toast.error("No se pudo cargar el resumen de caja"))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [canUsePage, currentSession?.id, selectedCashRegister?.id]);

  if (closed) {
    const diff = closed.difference ?? 0;
    return (
      <div className="min-h-full flex items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-success mb-2" aria-hidden="true" />
            <CardTitle>Caja cerrada</CardTitle>
            <CardDescription>{formatDateTime(closed.closedAt ?? new Date().toISOString())}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <dl className="divide-y rounded-md border">
              <div className="flex justify-between px-3 py-2"><dt>Esperado en efectivo</dt><dd className="tabular-nums">{formatCurrency(closed.expectedCash)}</dd></div>
              <div className="flex justify-between px-3 py-2"><dt>Contado</dt><dd className="tabular-nums">{formatCurrency(closed.declaredCash ?? 0)}</dd></div>
              <div className={cn("flex justify-between px-3 py-2 font-semibold", diffTone(diff))}><dt>Diferencia</dt><dd className="tabular-nums">{differenceLabel(diff, formatCurrency)}</dd></div>
            </dl>
            {closed.cardDeclared != null && (
              <dl className="divide-y rounded-md border">
                <div className="flex justify-between px-3 py-2"><dt>Tarjetas según el sistema</dt><dd className="tabular-nums">{formatCurrency(closed.cardExpected ?? 0)}</dd></div>
                <div className="flex justify-between px-3 py-2"><dt>Máquina de tarjetas</dt><dd className="tabular-nums">{formatCurrency(closed.cardDeclared)}</dd></div>
                <div className={cn("flex justify-between gap-3 px-3 py-2 font-semibold", diffTone(closed.cardDifference ?? 0))}><dt>Tarjetas</dt><dd className="tabular-nums text-right">{cardDifferenceLabel(closed.cardDifference ?? 0, formatCurrency)}</dd></div>
              </dl>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button asChild className="flex-1"><Link to={`/cierre/${closed.id}`}><Printer className="h-4 w-4 mr-2" aria-hidden="true" />Imprimir cierre</Link></Button>
              <Button variant="outline" className="flex-1" onClick={() => setClosed(null)}>Listo</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!canUsePage) {
    return (
      <div className="p-4 md:p-8">
        <h1 className="text-2xl font-bold mb-2">Cierre de caja</h1>
        <p className="text-muted-foreground text-sm">Debe seleccionar una sucursal y tener una caja abierta para ver esta información.</p>
      </div>
    );
  }

  const counting = mode === "count";
  const count = draftToCount(draft);
  const typed = parsePesos(totalStr);
  const declared = counting ? countTotal(count) : Number.isFinite(typed) ? typed : 0;
  const entered = counting ? Object.keys(count).length > 0 : totalStr.trim() !== "";
  const totalInvalid = !counting && totalStr.trim() !== "" && !Number.isFinite(typed);
  const expected = summary?.expectedCash ?? 0;
  const diff = declared - expected;
  const cardTyped = parsePesos(cardStr);
  const cardEntered = cardStr.trim() !== "";
  const cardInvalid = cardEntered && (!Number.isFinite(cardTyped) || cardTyped < 0 || !Number.isInteger(cardTyped));
  // Lo que debería marcar la máquina: ventas con tarjeta más abonos de fiado con tarjeta.
  const cardAbonos = summary?.totalCardAbonos ?? 0;
  const cardSystem = (summary?.totalCardSales ?? 0) + cardAbonos;
  const cardVouchers = (summary?.totalCardCount ?? 0) + (summary?.cardAbonoCount ?? 0);
  const cardDiff = cardEntered && !cardInvalid ? cardTyped - cardSystem : 0;

  const handleClose = async () => {
    if (!currentSession) return;
    try {
      setClosing(true);
      const result = await apiClient.closeCashSession(currentSession.id, declared, notes.trim() || undefined, counting ? count : undefined, cardEntered && !cardInvalid ? cardTyped : undefined);
      setConfirming(false);
      setSummary(null);
      setCurrentSession(null);
      setClosed(result);
      toast.success("Caja cerrada correctamente");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error al cerrar la caja");
    } finally {
      setClosing(false);
    }
  };

  return (
    <div className="p-4 space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Cierre de caja</CardTitle>
          <CardDescription>{selectedCashRegister?.name} · abierta el {formatDateTime(currentSession.openedAt)}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5 text-sm">
          {pendingHere.length > 0 && (
            <p role="alert" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
              {pendingHere.length === 1 ? "Hay 1 venta hecha sin conexión" : `Hay ${pendingHere.length} ventas hechas sin conexión`} en esta caja que todavía no llega al sistema. Espera a que vuelva internet y se envíe antes de cerrar: si no, el cierre no la cuenta.
            </p>
          )}
          {loading || !summary ? (
            <p role="status" className="text-muted-foreground">Cargando resumen…</p>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <Stat label="Fondo inicial" value={summary.session.initialFund} big />
                <Stat label="Total ventas" value={summary.totalSales} big />
                <Stat label="Esperado en efectivo" value={summary.expectedCash} big />
              </div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                <Stat label="Ventas efectivo" value={summary.totalCashSales} />
                <Stat label="Ventas tarjeta" value={summary.totalCardSales} />
                <Stat label="Ventas transferencia" value={summary.totalTransferSales} />
                <Stat label="Otros medios" value={summary.totalOtherSales} />
                {!!summary.totalAccountSales && <Stat label="Fiado" value={summary.totalAccountSales} />}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Ingresos y egresos de caja</p>
                <div className="border rounded max-h-40 overflow-auto">
                  {summary.movements.length === 0 ? (
                    <p className="text-xs text-muted-foreground px-3 py-2">No hay movimientos registrados.</p>
                  ) : (
                    <table className="w-full text-xs">
                      <thead className="bg-muted sticky top-0">
                        <tr><th className="px-2 py-1 text-left">Hora</th><th className="px-2 py-1 text-left">Concepto</th><th className="px-2 py-1 text-right">Monto</th></tr>
                      </thead>
                      <tbody>
                        {summary.movements.map((m) => (
                          <tr key={m.id} className="border-t">
                            <td className="px-2 py-1 text-[11px] whitespace-nowrap">{formatDateTime(m.createdAt)}</td>
                            <td className="px-2 py-1">{getCashMovementConceptLabel(m.concept)}{m.reason ? ` · ${m.reason}` : ""}</td>
                            <td className={cn("px-2 py-1 text-right tabular-nums", m.type === "OUT" && "text-destructive")}>{m.type === "OUT" ? "−" : "+"}{formatCurrency(m.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              <section className="space-y-3" aria-labelledby="cash-count-title">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="cash-count-title" className="font-semibold">¿Cuánto efectivo hay en la caja?</h2>
                  <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Cómo ingresar el efectivo">
                    <Button type="button" size="sm" variant={counting ? "secondary" : "ghost"} aria-pressed={counting} onClick={() => setMode("count")}>Contar billetes</Button>
                    <Button type="button" size="sm" variant={!counting ? "secondary" : "ghost"} aria-pressed={!counting} onClick={() => setMode("total")}>Escribir el total</Button>
                  </div>
                </div>
                {counting ? (
                  <CashCounter value={draft} onChange={setDraft} className="max-w-3xl" />
                ) : (
                  <div className="max-w-xs space-y-1">
                    <Label htmlFor="declared-total">Efectivo contado</Label>
                    <Input id="declared-total" inputMode="numeric" className="h-10 text-lg tabular-nums" placeholder="0" value={totalStr} onChange={(e) => setTotalStr(e.target.value)} aria-invalid={totalInvalid} />
                    {totalInvalid && <p className="text-xs text-destructive">Monto no válido</p>}
                  </div>
                )}
              </section>

              <section className="space-y-3" aria-labelledby="card-close-title">
                <div>
                  <h2 id="card-close-title" className="font-semibold">Tarjetas</h2>
                  <p className="text-xs text-muted-foreground">Saca el cierre o el total del día en la máquina de tarjetas y escríbelo aquí. Si no usas máquina, déjalo vacío.</p>
                </div>
                <div className="grid gap-4 md:grid-cols-3 items-end">
                  <div className="rounded-md border p-3">
                    <p className="text-xs text-muted-foreground">Cobrado con tarjeta según el sistema</p>
                    <p className="text-lg font-semibold tabular-nums">{formatCurrency(cardSystem)}</p>
                    <p className="text-xs text-muted-foreground">{cardVouchers} {cardVouchers === 1 ? "pago" : "pagos"}{cardAbonos ? ` · incluye ${formatCurrency(cardAbonos)} de abonos de fiado` : ""}</p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="card-declared">Total de la máquina</Label>
                    <Input id="card-declared" inputMode="numeric" className="h-10 text-lg tabular-nums" placeholder="Opcional" value={cardStr}
                      onChange={(e) => setCardStr(e.target.value)} aria-invalid={cardInvalid} aria-describedby="card-close-diff" />
                    {cardInvalid && <p className="text-xs text-destructive">Monto no válido</p>}
                  </div>
                  <div className="rounded-md border p-3" id="card-close-diff">
                    <p className="text-xs text-muted-foreground">Diferencia (máquina − sistema)</p>
                    <p className={cn("text-lg font-semibold tabular-nums", cardEntered && !cardInvalid ? diffTone(cardDiff) : "text-muted-foreground")} data-testid="card-difference">
                      {cardEntered && !cardInvalid ? cardDifferenceLabel(cardDiff, formatCurrency) : "–"}
                    </p>
                  </div>
                </div>
                {cardEntered && !cardInvalid && Math.round(cardDiff) !== 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-400" role="status">
                    Revisa los vouchers: una venta cobrada con tarjeta pero registrada en efectivo (o al revés), un pago pasado dos veces o una devolución que no se anuló en la máquina. Anótalo en el comentario.
                  </p>
                )}
              </section>

              <div className="grid gap-4 md:grid-cols-3 items-end">
                <div className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground">Diferencia (contado − esperado)</p>
                  <p className={cn("text-lg font-semibold tabular-nums", entered ? diffTone(diff) : "text-muted-foreground")} data-testid="close-difference">
                    {entered ? differenceLabel(diff, formatCurrency) : "Cuenta el efectivo"}
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="close-notes">Comentario (opcional)</Label>
                  <Input id="close-notes" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={Math.round(diff) !== 0 && entered ? "Ej.: vuelto mal dado a un cliente" : cardEntered && Math.round(cardDiff) !== 0 ? "Ej.: venta con tarjeta marcada como efectivo" : ""} />
                </div>
                <Button onClick={() => setConfirming(true)} disabled={closing || totalInvalid || cardInvalid || pendingHere.length > 0} className="w-full md:w-auto md:justify-self-end h-10">Cerrar caja</Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={confirming} onOpenChange={(o) => !o && !closing && setConfirming(false)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>¿Cerrar la caja?</DialogTitle>
            <DialogDescription>Después no se puede vender en esta sesión. Queda en el historial de cierres.</DialogDescription>
          </DialogHeader>
          <dl className="divide-y rounded-md border text-sm">
            <div className="flex justify-between px-3 py-2"><dt>Esperado</dt><dd className="tabular-nums">{formatCurrency(expected)}</dd></div>
            <div className="flex justify-between px-3 py-2"><dt>Contado</dt><dd className="tabular-nums">{formatCurrency(declared)}</dd></div>
            <div className={cn("flex justify-between px-3 py-2 font-semibold", diffTone(diff))}><dt>Diferencia</dt><dd className="tabular-nums">{differenceLabel(diff, formatCurrency)}</dd></div>
            {cardEntered && !cardInvalid && (
              <div className={cn("flex justify-between gap-3 px-3 py-2 font-semibold", diffTone(cardDiff))}><dt>Tarjetas</dt><dd className="tabular-nums text-right">{cardDifferenceLabel(cardDiff, formatCurrency)}</dd></div>
            )}
          </dl>
          {!entered && expected > 0 && <p className="text-sm text-amber-700 dark:text-amber-400">No contaste el efectivo: se registrará $0.</p>}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={closing}>Volver</Button>
            <Button onClick={handleClose} disabled={closing || pendingHere.length > 0}>{closing ? "Cerrando…" : "Cerrar caja"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ label, value, big }: { label: string; value: number; big?: boolean }) {
  return (
    <div>
      <p className="text-muted-foreground text-xs mb-1">{label}</p>
      <p className={cn("font-semibold tabular-nums", big && "text-lg")}>{formatCurrency(value)}</p>
    </div>
  );
}
