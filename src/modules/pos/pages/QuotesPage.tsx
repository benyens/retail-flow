import { useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FileText, Plus } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { QuoteListStatus } from "@/types";
import { formatCurrency, formatDateTime } from "@/utils/format";
import { fmtDay, quoteStatus } from "@/utils/quotes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Filter, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const SHOW: Record<QuoteListStatus, string> = { open: "Vigentes", expired: "Vencidas", sold: "Vendidas", cancelled: "Anuladas", all: "Todas" };

/** Listado de cotizaciones del local: vigentes, vencidas, vendidas y anuladas. */
export default function QuotesPage() {
  const { selectedBranch, branches } = useApp();
  const [status, setStatus] = useState<QuoteListStatus>("open");
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<"branch" | "all">("branch");
  const branchId = scope === "branch" ? selectedBranch?.id : undefined;
  const term = search.trim();
  const quotes = useQuery({
    queryKey: ["quotes", branchId ?? "all", status, term],
    queryFn: () => apiClient.getQuotes({ branchId, status, search: term || undefined }),
    enabled: scope === "all" || !!selectedBranch, placeholderData: keepPreviousData,
  });
  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const rows = quotes.data ?? [];

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><FileText className="h-6 w-6" aria-hidden="true" />Cotizaciones</h1>
          <p className="text-muted-foreground">{scope === "all" ? "Todos tus locales" : selectedBranch.name} · presupuestos para clientes, para imprimir, mandar por WhatsApp y vender en la caja</p>
        </div>
        <Button asChild><Link to="/cotizaciones/nueva"><Plus className="h-4 w-4 mr-1" aria-hidden="true" />Nueva cotización</Link></Button>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <Filter label="Estado">
          <select className={cn(selectClass, "w-40")} value={status} onChange={(e) => setStatus(e.target.value as QuoteListStatus)}>
            {(Object.keys(SHOW) as QuoteListStatus[]).map((s) => <option key={s} value={s}>{SHOW[s]}</option>)}
          </select>
        </Filter>
        {branches.length > 1 && (
          <Filter label="Locales">
            <select className={cn(selectClass, "w-48")} value={scope} onChange={(e) => setScope(e.target.value as "branch" | "all")}>
              <option value="branch">{selectedBranch.name}</option>
              <option value="all">Todos mis locales</option>
            </select>
          </Filter>
        )}
        <Filter label="Buscar"><Input type="search" className="w-64" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="N°, cliente o RUT" /></Filter>
      </div>

      {quotes.isError && <p role="alert" className="text-destructive">{quotes.error.message}</p>}
      {quotes.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      <div className="md:border md:rounded-lg md:overflow-x-auto">
        <table className="table-cards w-full text-sm">
          <thead className="bg-muted"><tr>{["N°", "Cliente", "Total", "Válida hasta", "Estado", ""].map((h, i) => <th key={i} className={cn("p-3", i === 2 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((q) => {
              const st = quoteStatus(q);
              return (
                <tr key={q.id} className="border-t">
                  <td data-label="N°" className="p-3">
                    <div><span className="font-semibold tabular-nums">{q.number}</span><span className="block text-xs text-muted-foreground">{formatDateTime(q.createdAt)}</span></div>
                  </td>
                  <td data-label="Cliente" className="p-3">
                    <div className="min-w-0">
                      <span className="font-medium break-words">{q.customerName || "Sin nombre"}</span>
                      <span className="block text-xs text-muted-foreground">{[scope === "all" ? q.branchName : "", q.customerContact, `${q.linesCount} ${q.linesCount === 1 ? "producto" : "productos"}`, q.createdByName].filter(Boolean).join(" · ")}</span>
                    </div>
                  </td>
                  <td data-label="Total" className="p-3 text-right tabular-nums font-medium">{formatCurrency(q.total)}</td>
                  <td data-label="Válida hasta" className="p-3 whitespace-nowrap">{fmtDay(q.validUntil)}</td>
                  <td data-label="Estado" className="p-3"><span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-medium", st.tone)}>{st.label}</span></td>
                  <td data-label="" className="p-3 text-right"><Button asChild size="sm" variant="outline"><Link to={`/cotizaciones/${q.id}`}>Abrir</Link></Button></td>
                </tr>
              );
            })}
            {!quotes.isPending && !rows.length && (
              <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">{term ? "Nada coincide con la búsqueda." : status === "open" ? "No hay cotizaciones vigentes. Crea una con «Nueva cotización»." : "No hay cotizaciones para mostrar."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
