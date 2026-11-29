import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatCurrency } from "@/utils/format";
import { ruleAmount, type DiscountRule } from "@/utils/discounts";
import { cn } from "@/lib/utils";

/**
 * Descuento en pesos o porcentaje sobre un producto o sobre el total. Pide motivo (queda
 * en la venta y en Auditoría). `validate` permite al POS rechazar reglas que superan el
 * tope del cajero antes de aplicarlas.
 */
export default function DiscountDialog({
  open, onOpenChange, title, base, current, reason, capPct, onApply, onRemove, validate, onRequestApproval,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Monto sobre el que se calcula (IVA incluido). */
  base: number;
  current: DiscountRule | null;
  reason: string;
  /** Tope (%) para el cajero; null = sin tope. */
  capPct: number | null;
  onApply: (rule: DiscountRule, reason: string) => void;
  onRemove: () => void;
  validate?: (rule: DiscountRule) => string | null;
  /** Si `validate` rechaza por el tope, ofrece pedir autorización a un encargado. */
  onRequestApproval?: (rule: DiscountRule, reason: string) => void;
}) {
  const [type, setType] = useState<DiscountRule["type"]>("percent");
  const [value, setValue] = useState("");
  const [why, setWhy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [overCap, setOverCap] = useState(false);

  useEffect(() => {
    if (!open) return;
    setType(current?.type ?? "percent");
    setValue(current ? String(current.value) : "");
    setWhy(reason);
    setError(null);
    setOverCap(false);
  }, [open, current, reason]);
  // Si cambia el monto, el aviso del tope ya no corresponde.
  useEffect(() => setOverCap(false), [type, value]);

  const num = Number(value.replace(",", "."));
  const valid = value.trim() !== "" && Number.isFinite(num) && num > 0 && (type === "amount" || num <= 100);
  const rule: DiscountRule = { type, value: num };
  const amount = valid ? ruleAmount(rule, base) : 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return setError(type === "percent" ? "Ingresa un porcentaje entre 0 y 100." : "Ingresa un monto mayor a 0.");
    if (!why.trim()) return setError("Indica el motivo del descuento.");
    const problem = validate?.(rule);
    if (problem) { setOverCap(!!onRequestApproval); return setError(problem); }
    onApply(rule, why.trim());
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              Sobre {formatCurrency(base)}.{capPct != null && <> Como cajero puedes descontar hasta <strong>{capPct}%</strong> por producto; más que eso lo autoriza un encargado.</>}
            </DialogDescription>
          </DialogHeader>
          <div role="radiogroup" aria-label="Tipo de descuento" className="inline-flex rounded-lg border p-0.5 bg-muted/40">
            {([["percent", "Porcentaje (%)"], ["amount", "Monto ($)"]] as const).map(([t, label]) => (
              <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
                className={cn("px-3 h-9 rounded-md text-sm font-medium", type === t ? "bg-background shadow-sm" : "text-muted-foreground")}>
                {label}
              </button>
            ))}
          </div>
          <div className="space-y-1">
            <Label htmlFor="disc-value">{type === "percent" ? "Porcentaje" : "Monto en pesos"}</Label>
            <Input id="disc-value" inputMode="decimal" autoFocus autoComplete="off" value={value}
              onChange={(e) => setValue(e.target.value)} placeholder={type === "percent" ? "10" : "1000"} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="disc-reason">Motivo</Label>
            <Input id="disc-reason" maxLength={200} value={why} onChange={(e) => setWhy(e.target.value)}
              placeholder="Cliente frecuente, producto con detalle…" />
          </div>
          <div className="rounded-md bg-muted/50 px-3 py-2 text-sm tabular-nums">
            Descuento <strong>−{formatCurrency(amount)}</strong> · queda en <strong>{formatCurrency(base - amount)}</strong>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {overCap && onRequestApproval && (
            <Button type="button" variant="secondary" className="w-full" onClick={() => {
              if (!why.trim()) return setError("Indica el motivo del descuento.");
              onRequestApproval(rule, why.trim());
            }}>
              Pedir autorización a un encargado
            </Button>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            {current && <Button type="button" variant="ghost" className="sm:mr-auto" onClick={onRemove}>Quitar descuento</Button>}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit">Aplicar</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
