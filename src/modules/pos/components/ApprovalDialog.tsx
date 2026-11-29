import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { apiClient } from "@/api";
import type { DiscountApproval } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { selectClass } from "@/components/ui/data-tools";
import { formatCurrency } from "@/utils/format";

/**
 * Un encargado o admin del local autoriza, en la misma caja, un descuento que supera el
 * tope del cajero. Su contraseña no abre sesión ni se guarda: solo crea una autorización
 * de un uso para esta venta (vence en 15 minutos).
 */
export default function ApprovalDialog({ open, onOpenChange, branchId, summary, excess, capPct, reason, onApproved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string;
  /** Qué se está descontando, en palabras. */
  summary: string;
  /** Pesos por sobre el tope que hay que autorizar. */
  excess: number;
  capPct: number;
  reason: string;
  onApproved: (approval: DiscountApproval) => void;
}) {
  const approvers = useQuery({
    queryKey: ["discount-approvers", branchId],
    queryFn: () => apiClient.getDiscountApprovers(branchId),
    enabled: open && !!branchId,
    staleTime: 60_000,
  });
  const [approverId, setApproverId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // La contraseña no queda en memoria al cerrar; si hay un solo encargado, viene elegido.
  useEffect(() => {
    if (!open) { setPassword(""); setError(null); return; }
    const list = approvers.data ?? [];
    if (list.length === 1) setApproverId(list[0]!.id);
    else if (!list.some((a) => a.id === approverId)) setApproverId("");
  }, [open, approvers.data, approverId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approverId) return setError("Elige quién autoriza.");
    if (!password) return setError("Falta la contraseña.");
    setBusy(true);
    setError(null);
    try {
      const approval = await apiClient.requestDiscountApproval({ branchId, approverId, password, maxExcess: excess, reason });
      setPassword("");
      onApproved(approval);
    } catch (err) {
      setPassword("");
      setError(err instanceof Error ? err.message : "No se pudo autorizar");
    } finally {
      setBusy(false);
    }
  };

  const list = approvers.data ?? [];
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4" autoComplete="off">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" aria-hidden="true" />Autorización de encargado</DialogTitle>
            <DialogDescription>
              {summary}. Supera el tope de cajero ({capPct}% por producto) en <strong className="tabular-nums">{formatCurrency(excess)}</strong>.
            </DialogDescription>
          </DialogHeader>
          {reason && <p className="text-sm rounded-md bg-muted/50 px-3 py-2"><span className="text-muted-foreground">Motivo:</span> {reason}</p>}
          <div className="space-y-1">
            <Label htmlFor="approver">Autoriza</Label>
            <select id="approver" className={selectClass} value={approverId} onChange={(e) => setApproverId(e.target.value)} disabled={approvers.isPending || !list.length}>
              <option value="">{approvers.isPending ? "Cargando…" : list.length ? "Elige encargado o administrador…" : "No hay encargados en este local"}</option>
              {list.map((a) => <option key={a.id} value={a.id}>{a.name}{a.role === "ADMIN" ? " (administrador)" : " (encargado)"}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="approver-password">Contraseña de quien autoriza</Label>
            <Input id="approver-password" name="approver-password" type="password" autoComplete="off" data-lpignore="true" data-1p-ignore
              value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="text-xs text-muted-foreground">No inicia sesión: solo autoriza esta venta. Vence en 15 minutos.</p>
          </div>
          {approvers.isError && <p role="alert" className="text-sm text-destructive">{approvers.error.message}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy || !list.length}>{busy ? "Autorizando…" : "Autorizar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
