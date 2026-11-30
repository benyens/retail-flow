import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { normalizeSerial } from "@/utils/warranty";

interface Props {
  open: boolean;
  productName: string;
  quantity: number;
  required: boolean;
  initial: string[];
  /** Series de otras líneas de la misma venta (no se pueden repetir). */
  taken: string[];
  onSave: (serials: string[]) => void;
  onCancel: () => void;
}

/**
 * Un campo por unidad para escribir o escanear el número de serie (IMEI, S/N). Enter pasa al
 * siguiente, así una pistola lectora llena todo de corrido; en el último, Enter guarda.
 */
export function SerialsDialog({ open, productName, quantity, required, initial, taken, onSave, onCancel }: Props) {
  const units = Math.max(0, Math.floor(quantity));
  const [values, setValues] = useState<string[]>([]);
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    if (!open) return;
    const start = Array.from({ length: units }, (_, i) => initial[i] ?? "");
    setValues(start);
    const firstEmpty = start.findIndex((v) => !v.trim());
    setTimeout(() => refs.current[firstEmpty === -1 ? 0 : firstEmpty]?.focus(), 50);
  }, [open, units, initial]);

  const normalized = values.map(normalizeSerial);
  const takenSet = new Set(taken.map(normalizeSerial));
  const problemAt = (i: number) => {
    const v = normalized[i];
    if (!v) return null;
    if (takenSet.has(v)) return "Ya está en otra línea de esta venta";
    if (normalized.indexOf(v) !== i) return "Repetido";
    if (v.length > 64) return "Muy largo";
    return null;
  };
  const filled = normalized.filter(Boolean).length;
  const hasProblems = values.some((_, i) => problemAt(i));
  const canSave = !hasProblems && (!required || filled === units);
  const save = () => { if (canSave) onSave(normalized.filter(Boolean)); };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Números de serie</DialogTitle>
          <DialogDescription>
            {productName} · {units === 1 ? "1 unidad" : `${units} unidades`}. Escribe o escanea el N° de serie o IMEI de cada una; queda en el comprobante para la garantía.
          </DialogDescription>
        </DialogHeader>
        {!Number.isInteger(quantity) ? (
          <p className="text-sm text-destructive" role="alert">Este producto se vende por unidad: usa una cantidad entera para poder anotar las series.</p>
        ) : (
          <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
            {values.map((v, i) => {
              const problem = problemAt(i);
              return (
                <div key={i} className="space-y-1">
                  <label htmlFor={`serial-${i}`} className="text-xs font-medium text-muted-foreground">Unidad {i + 1}</label>
                  <Input
                    id={`serial-${i}`}
                    ref={(el) => { refs.current[i] = el; }}
                    value={v}
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono uppercase"
                    aria-invalid={!!problem}
                    onChange={(e) => setValues((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      const next = values.findIndex((x, j) => j > i && !x.trim());
                      if (next !== -1) refs.current[next]?.focus();
                      else if (i < units - 1) refs.current[i + 1]?.focus();
                      else save();
                    }}
                  />
                  {problem && <p className="text-xs text-destructive">{problem}</p>}
                </div>
              );
            })}
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <p className="mr-auto self-center text-xs text-muted-foreground" aria-live="polite">{filled} de {units}</p>
          <Button variant="outline" onClick={onCancel}>Volver</Button>
          <Button onClick={save} disabled={!canSave || !Number.isInteger(quantity)}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
