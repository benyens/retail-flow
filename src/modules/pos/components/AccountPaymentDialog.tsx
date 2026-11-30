import { useEffect, useState } from "react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import type { Customer, PaymentMethod } from "@/types";
import { formatCurrency } from "@/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { selectClass } from "@/components/ui/data-tools";

type Method = Exclude<PaymentMethod, "ACCOUNT">;
const METHODS: { id: Method; label: string }[] = [
  { id: "CASH", label: "Efectivo" },
  { id: "TRANSFER", label: "Transferencia" },
  { id: "CARD", label: "Tarjeta" },
  { id: "CHECK", label: "Cheque" },
  { id: "OTHER", label: "Otro" },
];

/**
 * Abono a la deuda de fiado. En efectivo exige la caja abierta de quien lo recibe (la plata
 * entra a esa caja como movimiento); sin caja solo se aceptan medios que no son efectivo.
 */
export default function AccountPaymentDialog({ customer, branchId, sessionId, onOpenChange, onDone }: {
  customer: Customer | null;
  branchId: string;
  /** Caja abierta propia; sin ella no se ofrece efectivo. */
  sessionId?: string;
  onOpenChange: (open: boolean) => void;
  onDone: (balanceAfter: number) => void;
}) {
  const debt = customer?.balance ?? 0;
  const methods = sessionId ? METHODS : METHODS.filter((m) => m.id !== "CASH");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>(methods[0]!.id);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!customer) return;
    setAmount(String(Math.max(0, Math.round(customer.balance ?? 0))));
    setMethod(sessionId ? "CASH" : "TRANSFER");
    setNotes("");
    setError(null);
  }, [customer, sessionId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer) return;
    const value = Math.round(Number(amount.replace(/\./g, "").replace(",", ".")));
    if (!Number.isFinite(value) || value <= 0) return setError("Ingresa un monto mayor a 0");
    if (value > debt) return setError(`El abono no puede superar la deuda (${formatCurrency(debt)})`);
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.registerAccountPayment(customer.id, {
        branchId, amount: value, method, sessionId: sessionId || undefined, notes: notes.trim() || undefined,
      });
      toast.success(`Abono de ${formatCurrency(value)} registrado. ${res.balanceAfter > 0 ? `Queda debiendo ${formatCurrency(res.balanceAfter)}.` : "Quedó al día."}`);
      onDone(res.balanceAfter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar el abono");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!customer} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Abono de fiado</DialogTitle>
            <DialogDescription>
              {customer?.name} debe <strong className="tabular-nums">{formatCurrency(debt)}</strong>.
              {!sessionId && " Sin caja abierta solo se registran abonos que no son en efectivo."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="abono-monto">Monto</Label>
              <Input id="abono-monto" inputMode="numeric" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular-nums" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="abono-medio">Medio</Label>
              <select id="abono-medio" className={selectClass} value={method} onChange={(e) => setMethod(e.target.value as Method)}>
                {methods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="abono-nota">Nota (opcional)</Label>
            <Input id="abono-nota" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="N° de transferencia, quién pagó…" />
          </div>
          {method === "CASH" && <p className="text-xs text-muted-foreground">El efectivo entra a tu caja y aparece en Movimientos como "Abono de fiado".</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy || debt <= 0}>{busy ? "Registrando…" : "Registrar abono"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
