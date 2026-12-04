import { useId, useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { matchGroupOptions, type GroupOption } from "@/utils/variantGroups";

/** Cuántas opciones se dibujan a la vez; el resto se encuentra escribiendo. */
const MAX_SHOWN = 50;

interface Props {
  options: GroupOption[];
  value: string;
  onChange: (id: string) => void;
  /** id del texto que nombra el campo. */
  labelledBy: string;
  /** Grupos que van primero sin búsqueda (los del mismo producto). */
  pinned?: string[];
}

/**
 * Elige el "producto base mayorista" (grupo) de una variante. Es un buscador y no un Select: un
 * catálogo grande tiene más de mil grupos y el Select los dibujaba todos, aun cerrado, en cada tecla.
 */
export function VariantGroupPicker({ options, value, onChange, labelledBy, pinned = [] }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const valueId = useId();

  const selected = useMemo(() => options.find((o) => o.id === value) ?? null, [options, value]);
  const matches = useMemo(() => {
    if (!open) return [];
    if (query.trim()) return matchGroupOptions(options, query);
    const first = new Set([value, ...pinned].filter(Boolean));
    const byId = new Map(options.map((o) => [o.id, o]));
    const top = [...first].map((id) => byId.get(id)).filter((o): o is GroupOption => !!o);
    return [...top, ...options.filter((o) => !first.has(o.id))];
  }, [open, query, options, value, pinned]);

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };

  return (
    <Popover open={open} onOpenChange={close}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-labelledby={`${labelledBy} ${valueId}`}
          className="h-8 w-full min-w-0 justify-between px-2 text-xs font-normal"
        >
          <span id={valueId} className={cn("truncate", !selected && "text-muted-foreground")}>
            {selected ? selected.label : "Seleccionar grupo"}
          </span>
          <ChevronsUpDown className="ml-1 h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <Command shouldFilter={false} label="Buscar producto base mayorista">
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Producto, variante o SKU…"
          />
          <CommandList>
            <CommandEmpty>Ningún grupo coincide.</CommandEmpty>
            <CommandGroup>
              {matches.slice(0, MAX_SHOWN).map((o) => (
                <CommandItem
                  key={o.id}
                  value={o.id}
                  onSelect={() => {
                    onChange(o.id);
                    close(false);
                  }}
                >
                  <Check
                    className={cn("mr-2 h-3 w-3 shrink-0", o.id === value ? "opacity-100" : "opacity-0")}
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{o.label}</span>
                    {o.detail && (
                      <span className="block truncate text-xs text-muted-foreground">{o.detail}</span>
                    )}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
            {matches.length > MAX_SHOWN && (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {(matches.length - MAX_SHOWN).toLocaleString("es-CL")} más: escribe para acotar.
              </p>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
