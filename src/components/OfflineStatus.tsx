import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CloudOff, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/state/AppContext";
import { useOnline } from "@/offline/connectivity";
import { discardSale, moveSaleToSession, refreshOutbox, retrySale, syncPending, usePendingSales, useSyncing, type PendingSale } from "@/offline/outbox";
import { formatCurrency, formatDateTime } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * Aviso de conexión y envío de las ventas hechas sin conexión. Va en el layout principal:
 * mientras haya algo por enviar lo intenta al entrar, al volver internet y cada 30 s.
 */
export default function OfflineStatus() {
  const { auth } = useApp();
  const online = useOnline();
  const all = usePendingSales();
  const syncing = useSyncing();
  const [reviewOpen, setReviewOpen] = useState(false);
  const userId = auth.user?.id;
  const mine = all.filter((s) => s.userId === userId);
  const waiting = mine.filter((s) => s.status === "pending");
  const failed = mine.filter((s) => s.status === "error");
  const others = all.filter((s) => s.userId !== userId);

  // El aviso de "se registraron" no depende del efecto: el mismo envío lo vuelve a correr.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    void refreshOutbox();
    return () => { mounted.current = false; };
  }, []);

  const waitingCount = waiting.length;
  useEffect(() => {
    if (!online || !userId || waitingCount === 0) return;
    const tick = async () => {
      const result = await syncPending(userId);
      if (!mounted.current || !result) return;
      if (result.sent) toast.success(result.sent === 1 ? "Se registró la venta hecha sin conexión" : `Se registraron ${result.sent} ventas hechas sin conexión`);
      if (result.failed) toast.error(`${result.failed} ${plural(result.failed, "venta sin conexión no se pudo registrar", "ventas sin conexión no se pudieron registrar")}: revísalas`, { duration: 10000 });
    };
    void tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, [online, userId, waitingCount]);

  if (online && mine.length === 0 && others.length === 0) return null;

  return (
    <>
      <div className="print:hidden border-b text-sm">
        {!online && (
          <p role="status" className="flex items-start gap-2 bg-warning/10 px-4 py-2 text-foreground">
            <CloudOff className="h-4 w-4 mt-0.5 shrink-0 text-warning" aria-hidden="true" />
            <span>
              <strong>Sin conexión.</strong> Puedes seguir vendiendo: las ventas quedan en este equipo y se registran solas cuando vuelva internet. No cierres esta pestaña.
              {waiting.length > 0 && <> · {waiting.length} {plural(waiting.length, "venta por enviar", "ventas por enviar")}</>}
            </span>
          </p>
        )}
        {online && waiting.length > 0 && (
          <p role="status" className="flex items-center gap-2 bg-secondary px-4 py-2">
            <RefreshCw className={`h-4 w-4 shrink-0 ${syncing ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
            <span>{syncing ? "Enviando" : "Por enviar:"} {waiting.length} {plural(waiting.length, "venta hecha sin conexión", "ventas hechas sin conexión")}…</span>
            <Button variant="link" className="h-auto p-0 ml-auto" onClick={() => setReviewOpen(true)}>Ver</Button>
          </p>
        )}
        {failed.length > 0 && (
          <p role="alert" className="flex items-center gap-2 bg-destructive/10 px-4 py-2">
            <TriangleAlert className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            <span>{failed.length} {plural(failed.length, "venta sin conexión no se pudo registrar", "ventas sin conexión no se pudieron registrar")}.</span>
            <Button variant="outline" size="sm" className="ml-auto h-8" onClick={() => setReviewOpen(true)}>Revisar</Button>
          </p>
        )}
        {others.length > 0 && (
          <p className="px-4 py-2 text-muted-foreground">
            Hay {others.length} {plural(others.length, "venta sin conexión", "ventas sin conexión")} de {[...new Set(others.map((s) => s.userName))].join(", ")} en este equipo: se registran cuando esa persona entre aquí.
          </p>
        )}
      </div>
      {reviewOpen && <PendingSalesDialog sales={mine} online={online} onClose={() => setReviewOpen(false)} userId={userId} />}
    </>
  );
}

function PendingSalesDialog({ sales, online, userId, onClose }: { sales: PendingSale[]; online: boolean; userId?: string; onClose: () => void }) {
  const { currentSession, selectedCashRegister } = useApp();
  const [discarding, setDiscarding] = useState<PendingSale | null>(null);
  // Caja abierta propia en este equipo: a ella se puede pasar una venta cuya caja se cerró.
  const myOpen = currentSession?.status === "OPEN" && currentSession.userId === userId && selectedCashRegister ? { session: currentSession, register: selectedCashRegister } : null;
  const [busy, setBusy] = useState(false);

  async function sendNow() {
    setBusy(true);
    try {
      const result = await syncPending(userId);
      if (result?.sent) toast.success(`${result.sent} ${plural(result.sent, "venta registrada", "ventas registradas")}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Ventas hechas sin conexión</DialogTitle>
          <DialogDescription>
            Quedan en este equipo hasta registrarse en el sistema. Las rechazadas hay que revisarlas: por ejemplo, si la caja se cerró antes de enviarlas.
          </DialogDescription>
        </DialogHeader>
        {sales.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay ventas pendientes.</p>
        ) : (
          <ul className="divide-y text-sm">
            {sales.map((s) => (
              <li key={s.clientId} className="py-2 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums">{formatDateTime(s.soldAt)}</span>
                  <span className="text-muted-foreground">{s.registerName}</span>
                  <span className="font-medium tabular-nums ml-auto">{formatCurrency(s.total)}</span>
                  {s.status === "error" ? <Badge variant="destructive">Rechazada</Badge> : <Badge variant="secondary">Por enviar</Badge>}
                </div>
                {s.lastError && <p className="text-destructive break-words">{s.lastError}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" size="sm"><Link to={`/comprobante/sin-conexion/${s.clientId}`} onClick={onClose}>Comprobante</Link></Button>
                  {s.status === "error" && (
                    <Button variant="outline" size="sm" onClick={() => void retrySale(s.clientId)}>Reintentar</Button>
                  )}
                  {s.status === "error" && myOpen && myOpen.register.branchId === s.branchId && myOpen.session.id !== s.sessionId && (
                    <Button variant="outline" size="sm" onClick={() => void moveSaleToSession(s.clientId, myOpen.session.id, myOpen.register.name)}>
                      Pasar a {myOpen.register.name}
                    </Button>
                  )}
                  {s.status === "error" && (
                    <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDiscarding(s)}>Descartar</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cerrar</Button>
          <Button onClick={sendNow} disabled={!online || busy || !sales.some((s) => s.status === "pending")}>{busy ? "Enviando…" : "Enviar ahora"}</Button>
        </DialogFooter>
        <Dialog open={!!discarding} onOpenChange={(v) => !v && setDiscarding(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>¿Descartar esta venta?</DialogTitle>
              <DialogDescription>
                {discarding && `${formatDateTime(discarding.soldAt)}, ${formatCurrency(discarding.total)}. `}
                No quedará registrada: ni el stock ni la caja la van a incluir. Hazlo solo si ya se ingresó de otra forma.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDiscarding(null)}>Cancelar</Button>
              <Button variant="destructive" onClick={async () => { if (discarding) await discardSale(discarding.clientId); setDiscarding(null); }}>Descartar</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
