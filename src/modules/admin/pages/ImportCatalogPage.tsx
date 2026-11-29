import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { CatalogImportAction, CatalogImportRow, CatalogImportRowResult } from "@/types";
import { branchPriceListId } from "@/utils/prices";
import { IMPORT_FIELDS, TEMPLATE_ROWS, buildRows, cellText, detectColumns, findHeaderRow, type ColumnMap, type ImportField } from "@/utils/catalogImport";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Pager, exportCsv, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const BATCH = 200;
const PAGE = 100;
const MAX_ROWS = 20_000;
const ACTIONS: Record<CatalogImportAction, { label: string; className: string }> = {
  create: { label: "Nuevo", className: "text-success" },
  update: { label: "Se actualiza", className: "text-primary" },
  unchanged: { label: "Sin cambios", className: "text-muted-foreground" },
  error: { label: "Error", className: "text-destructive" },
};
type Sheet = { name: string; rows: unknown[][]; headerRow: number; rowOffset: number };
type Phase = "idle" | "reviewing" | "reviewed" | "importing" | "done";

/** Lee la primera hoja. Los CSV se leen como texto (UTF-8 o Windows-1252) y sin convertir números. */
async function readSheet(file: File): Promise<Sheet> {
  const XLSX = await import("xlsx");
  const buffer = await file.arrayBuffer();
  let workbook;
  if (/\.(csv|txt)$/i.test(file.name)) {
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch { text = new TextDecoder("windows-1252").decode(buffer); }
    // raw: "1.290" queda como texto y se interpreta en formato chileno (no como 1,29).
    workbook = XLSX.read(text.replace(/^\uFEFF/, ""), { type: "string", raw: true });
  } else {
    workbook = XLSX.read(buffer, { type: "array" });
  }
  const sheet = workbook.Sheets[workbook.SheetNames[0]!];
  if (!sheet || !sheet["!ref"]) throw new Error("El archivo no tiene datos");
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "", blankrows: true });
  const rowOffset = XLSX.utils.decode_range(sheet["!ref"]).s.r;
  return { name: file.name, rows, headerRow: findHeaderRow(rows), rowOffset };
}

/** Carga masiva de productos desde Excel o CSV: revisa primero y después guarda por lotes. */
export default function ImportCatalogPage() {
  const { selectedBranch, branches } = useApp();
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: ["price-lists"], queryFn: () => apiClient.getPriceLists() });
  const inputRef = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [map, setMap] = useState<ColumnMap | null>(null);
  const [priceListId, setPriceListId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [updateExisting, setUpdateExisting] = useState(true);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<CatalogImportRowResult[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [filter, setFilter] = useState<CatalogImportAction | "all">("all");
  const [page, setPage] = useState(0);

  const listId = priceListId || branchPriceListId(selectedBranch, lists.data ?? []) || "";
  const stockBranch = branchId || selectedBranch?.id || "";
  const parsed = useMemo(() => (sheet && map ? buildRows(sheet.rows, sheet.headerRow, map, sheet.rowOffset) : []), [sheet, map]);
  const headers = sheet?.rows[sheet.headerRow] ?? [];
  const busy = phase === "reviewing" || phase === "importing";

  const reset = () => {
    setPhase("idle"); setResults([]); setFailure(null); setFilter("all"); setPage(0);
  };
  const onFile = async (file?: File) => {
    if (!file) return;
    reset();
    try {
      const read = await readSheet(file);
      if (read.rows.length - read.headerRow - 1 > MAX_ROWS) return toast.error(`El archivo tiene más de ${MAX_ROWS.toLocaleString("es-CL")} filas. Divídelo en partes.`);
      setSheet(read);
      setMap(detectColumns(read.rows[read.headerRow] ?? []));
    } catch (e) {
      toast.error(e instanceof Error ? `No se pudo leer el archivo: ${e.message}` : "No se pudo leer el archivo");
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };
  const downloadTemplate = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet(TEMPLATE_ROWS);
    ws["!cols"] = TEMPLATE_ROWS[0]!.map((h) => ({ wch: Math.max(14, String(h).length + 2) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Productos");
    XLSX.writeFile(wb, "plantilla-productos.xlsx");
  };

  /** Envía las filas válidas por lotes; las que ya fallaron en el navegador se informan aparte. */
  const run = async (dryRun: boolean) => {
    if (!map) return;
    const local: CatalogImportRowResult[] = parsed.filter((r) => r.problems.length).map((r) => ({
      row: r.data.row, sku: r.data.sku ?? "", name: r.data.name ?? "", action: "error", messages: r.problems,
    }));
    const send: CatalogImportRow[] = parsed.filter((r) => !r.problems.length).map((r) => r.data);
    setPhase(dryRun ? "reviewing" : "importing");
    setFailure(null);
    setProgress({ done: 0, total: send.length });
    const collected: CatalogImportRowResult[] = [];
    try {
      for (let i = 0; i < send.length; i += BATCH) {
        const res = await apiClient.importCatalog({
          dryRun, updateExisting, priceListId: listId || undefined, branchId: stockBranch || undefined, rows: send.slice(i, i + BATCH),
        });
        collected.push(...res.rows);
        setProgress({ done: Math.min(i + BATCH, send.length), total: send.length });
      }
      setResults([...local, ...collected].sort((a, b) => a.row - b.row));
      setPhase(dryRun ? "reviewed" : "done");
      setFilter("all"); setPage(0);
      if (!dryRun) {
        await qc.invalidateQueries();
        toast.success("Importación terminada");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error desconocido";
      const where = `${collected.length} de ${send.length} filas procesadas`;
      setFailure(dryRun ? `No se pudo revisar (${where}): ${msg}` : `Se detuvo la importación (${where}; lo anterior quedó guardado): ${msg}`);
      setResults([...local, ...collected].sort((a, b) => a.row - b.row));
      setPhase(dryRun ? "idle" : "done");
    }
  };

  const count = (a: CatalogImportAction) => results.filter((r) => r.action === a).length;
  const shown = filter === "all" ? results : results.filter((r) => r.action === filter);
  const mapped = map ? IMPORT_FIELDS.filter((f) => map[f.key] >= 0) : [];
  const identifies = map && (map.sku >= 0 || map.barcode >= 0 || map.name >= 0);
  const needsList = map && map.price >= 0;
  const needsBranch = map && (map.stock >= 0 || map.minStock >= 0);

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-6 max-w-5xl">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><FileSpreadsheet className="h-6 w-6" aria-hidden="true" />Importar productos</h1>
        <p className="text-muted-foreground">Desde Excel o CSV. Crea los productos nuevos y actualiza los que ya existen (por SKU o código de barras).</p>
      </header>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">1. Archivo</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => inputRef.current?.click()} disabled={busy}><Upload className="h-4 w-4 mr-1" aria-hidden="true" />Elegir archivo</Button>
            <Button variant="outline" onClick={downloadTemplate}><Download className="h-4 w-4 mr-1" aria-hidden="true" />Descargar plantilla</Button>
            <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv,.txt" className="sr-only" aria-label="Archivo de productos"
              onChange={(e) => onFile(e.target.files?.[0])} />
          </div>
          <p className="text-sm text-muted-foreground">
            Sirve el Excel que exporta tu sistema actual: se usa la primera hoja y se reconocen solos encabezados como
            "Código", "Descripción", "Precio", "Stock". Precios con IVA y costos netos; "1.990" se lee como mil novecientos noventa.
          </p>
          {sheet && (
            <p className="text-sm"><strong>{sheet.name}</strong> · {parsed.length.toLocaleString("es-CL")} filas con datos · encabezados en la fila {sheet.rowOffset + sheet.headerRow + 1}</p>
          )}
        </CardContent>
      </Card>

      {sheet && map && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">2. Columnas y opciones</CardTitle></CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {IMPORT_FIELDS.map((f) => (
                <div key={f.key} className="space-y-1 min-w-0">
                  <Label htmlFor={`col-${f.key}`}>{f.label}</Label>
                  <select id={`col-${f.key}`} className={cn(selectClass, map[f.key] < 0 && "text-muted-foreground")} value={map[f.key]} disabled={busy}
                    onChange={(e) => { setMap({ ...map, [f.key as ImportField]: Number(e.target.value) }); reset(); }}>
                    <option value={-1}>— No importar —</option>
                    {headers.map((h, i) => <option key={i} value={i}>{cellText(h) || `Columna ${i + 1}`}</option>)}
                  </select>
                </div>
              ))}
            </div>
            {!identifies && <p role="alert" className="text-sm text-destructive">Elige al menos la columna del nombre, del SKU o del código de barras.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="imp-list">Lista de precios {needsList ? "" : "(no hay columna de precio)"}</Label>
                <select id="imp-list" className={selectClass} value={listId} disabled={busy || !needsList} onChange={(e) => { setPriceListId(e.target.value); reset(); }}>
                  {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}{l.type === "MAYORISTA" ? " (mayorista)" : ""}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="imp-branch">Local del stock {needsBranch ? "" : "(no hay columna de stock)"}</Label>
                <select id="imp-branch" className={selectClass} value={stockBranch} disabled={busy || !needsBranch} onChange={(e) => { setBranchId(e.target.value); reset(); }}>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={updateExisting} disabled={busy} onCheckedChange={(v) => { setUpdateExisting(v === true); reset(); }} className="mt-0.5" />
              <span>Actualizar los productos que ya existen (nombre, precio, costo, stock…). Si lo desmarcas, solo se agregan los nuevos.</span>
            </label>
            {needsBranch && <p className="text-sm text-muted-foreground">El stock del archivo <strong>reemplaza</strong> el del local (queda como un ajuste en Movimientos).</p>}
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => run(true)} disabled={busy || !identifies || !parsed.length}>
                {phase === "reviewing" ? `Revisando ${progress.done.toLocaleString("es-CL")} de ${progress.total.toLocaleString("es-CL")}…` : "Revisar"}
              </Button>
              <span className="text-xs text-muted-foreground">Revisar no guarda nada. Columnas en uso: {mapped.map((f) => f.label).join(", ") || "ninguna"}.</span>
            </div>
          </CardContent>
        </Card>
      )}

      {failure && <p role="alert" className="text-destructive">{failure}</p>}

      {(phase === "reviewed" || phase === "importing" || phase === "done") && results.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              {phase === "done" ? <><CheckCircle2 className="h-5 w-5 text-success" aria-hidden="true" />Resultado</> : "3. Revisión"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(["create", "update", "unchanged", "error"] as const).map((a) => (
                <button key={a} type="button" onClick={() => { setFilter(filter === a ? "all" : a); setPage(0); }} aria-pressed={filter === a}
                  className={cn("rounded-lg border p-3 text-left hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", filter === a && "border-primary bg-primary/5")}>
                  <p className="text-xs text-muted-foreground">{phase === "done" ? { create: "Creados", update: "Actualizados", unchanged: "Sin cambios", error: "Con error" }[a] : { create: "Nuevos", update: "Se actualizan", unchanged: "Sin cambios", error: "Con error" }[a]}</p>
                  <p className={cn("text-2xl font-semibold tabular-nums", ACTIONS[a].className)}>{count(a).toLocaleString("es-CL")}</p>
                </button>
              ))}
            </div>

            {phase === "reviewed" && (
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={() => run(false)} disabled={busy || !(count("create") + count("update"))}>
                  Importar {(count("create") + count("update")).toLocaleString("es-CL")} productos
                </Button>
                {count("error") > 0 && <span className="text-sm text-muted-foreground">Las filas con error no se importan; corrígelas en el archivo y vuelve a subirlo.</span>}
              </div>
            )}
            {phase === "importing" && (
              <div role="status" className="space-y-1">
                <p className="text-sm">Guardando {progress.done.toLocaleString("es-CL")} de {progress.total.toLocaleString("es-CL")}…</p>
                <div className="h-2 rounded bg-muted overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
              </div>
            )}
            {phase === "done" && (
              <div className="flex flex-wrap gap-2">
                <Button asChild><Link to="/admin/catalogo">Ver catálogo</Link></Button>
                <Button variant="outline" onClick={() => { setSheet(null); setMap(null); reset(); }}>Importar otro archivo</Button>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">{filter === "all" ? "Todas las filas" : ACTIONS[filter].label} · {shown.length.toLocaleString("es-CL")}</p>
              {count("error") > 0 && (
                <Button variant="outline" size="sm" onClick={() => exportCsv("errores-importacion.csv", [["Fila", "SKU", "Nombre", "Error"], ...results.filter((r) => r.action === "error").map((r) => [r.row, r.sku, r.name, r.messages.join(" · ")])])}>
                  Descargar errores
                </Button>
              )}
            </div>
            <div className="md:border md:rounded-lg md:overflow-x-auto">
              <table className="table-cards w-full text-sm">
                <thead className="bg-muted"><tr>{["Fila", "SKU", "Producto", "Resultado", "Detalle"].map((h) => <th key={h} className="p-2 text-left">{h}</th>)}</tr></thead>
                <tbody>
                  {shown.slice(page * PAGE, (page + 1) * PAGE).map((r) => (
                    <tr key={`${r.row}-${r.sku}`} className="border-t align-top">
                      <td data-label="Fila" className="p-2 tabular-nums">{r.row}</td>
                      <td data-label="SKU" className="p-2 font-mono text-xs break-all">{r.sku || "—"}</td>
                      <td data-label="Producto" className="p-2">{r.name || "—"}</td>
                      <td data-label="Resultado" className={cn("p-2 font-medium whitespace-nowrap", ACTIONS[r.action].className)}>{ACTIONS[r.action].label}</td>
                      <td data-label="Detalle" className="p-2 text-muted-foreground"><span>{r.messages.join(" · ")}</span></td>
                    </tr>
                  ))}
                  {!shown.length && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No hay filas en este grupo.</td></tr>}
                </tbody>
              </table>
            </div>
            {shown.length > PAGE && <Pager page={page} count={shown.length} size={PAGE} onChange={setPage} />}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
