import { useRef } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/utils/format";
import { CLP_BILLS, CLP_COINS, type CountDraft, countTotal, draftToCount } from "@/utils/cash";
import { cn } from "@/lib/utils";

/**
 * Contador de billetes y monedas: cantidad por denominación con botones − / + (pantallas
 * táctiles) y Enter para pasar a la siguiente (teclado). Muestra el total contado.
 */
export default function CashCounter({ value, onChange, className }: { value: CountDraft; onChange: (next: CountDraft) => void; className?: string }) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const all = [...CLP_BILLS, ...CLP_COINS];
  const total = countTotal(draftToCount(value));
  const set = (d: number, text: string) => onChange({ ...value, [String(d)]: text.replace(/\D/g, "").slice(0, 5) });
  const step = (d: number, by: number) => {
    const n = Math.max(0, (Math.floor(Number(value[String(d)] ?? "")) || 0) + by);
    onChange({ ...value, [String(d)]: n ? String(n) : "" });
  };

  const row = (d: number) => {
    const i = all.indexOf(d as (typeof all)[number]);
    const n = Math.floor(Number(value[String(d)] ?? "")) || 0;
    const kind = d >= 1000 ? "billetes" : "monedas";
    return (
      <li key={d} className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-right font-medium tabular-nums">{formatCurrency(d)}</span>
        <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" onClick={() => step(d, -1)} disabled={!n} aria-label={`Un ${kind === "billetes" ? "billete" : "moneda"} menos de ${formatCurrency(d)}`}>
          <Minus className="h-4 w-4" />
        </Button>
        <Input
          ref={(el) => { inputs.current[i] = el; }}
          inputMode="numeric" className="h-9 w-16 text-center tabular-nums px-1" placeholder="0"
          aria-label={`Cantidad de ${kind} de ${formatCurrency(d)}`}
          value={value[String(d)] ?? ""}
          onChange={(e) => set(d, e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); inputs.current[i + 1]?.focus(); } }}
        />
        <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" onClick={() => step(d, 1)} aria-label={`Un ${kind === "billetes" ? "billete" : "moneda"} más de ${formatCurrency(d)}`}>
          <Plus className="h-4 w-4" />
        </Button>
        <span className={cn("ml-auto tabular-nums text-sm", n ? "" : "text-muted-foreground")}>{formatCurrency(n * d)}</span>
      </li>
    );
  };

  return (
    <div className={cn("space-y-3", className)}>
      <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
        <section aria-label="Billetes">
          <p className="text-xs font-medium text-muted-foreground mb-2">Billetes</p>
          <ul className="space-y-2">{CLP_BILLS.map(row)}</ul>
        </section>
        <section aria-label="Monedas">
          <p className="text-xs font-medium text-muted-foreground mb-2">Monedas</p>
          <ul className="space-y-2">{CLP_COINS.map(row)}</ul>
        </section>
      </div>
      <p className="flex items-center justify-between rounded-md bg-muted px-3 py-2 font-semibold" aria-live="polite">
        <span>Total contado</span><span className="tabular-nums text-lg" data-testid="count-total">{formatCurrency(total)}</span>
      </p>
    </div>
  );
}
