import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, DatabaseBackup, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Filter, localDay } from "@/components/ui/data-tools";
import { BACKUP_SHEETS, backupFileName, downloadBackupWorkbook } from "@/utils/backup";
import { cn } from "@/lib/utils";

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const previousMonth = (day: string): [string, string] => {
  const [y, m] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1, 0));
  return [`${last.getUTCFullYear()}-${pad(last.getUTCMonth() + 1)}-01`, last.toISOString().slice(0, 10)];
};
const PRESETS: { label: string; range: (today: string) => [string, string] }[] = [
  { label: "Este mes", range: (t) => [`${t.slice(0, 7)}-01`, t] },
  { label: "Mes anterior", range: previousMonth },
  { label: "Últimos 3 meses", range: (t) => [shift(t, -89), t] },
  { label: "Este año", range: (t) => [`${t.slice(0, 4)}-01-01`, t] },
  { label: "Últimos 12 meses", range: (t) => [shift(t, -365), t] },
];
const dmy = (day: string) => day.split("-").reverse().join("-");
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "No se pudo descargar el respaldo");

/** Respaldo de los datos en un Excel (una hoja por tema), para guardarlo fuera del sistema. */
export default function BackupPage() {
  const { branches } = useApp();
  const today = localDay();
  const [from, setFrom] = useState(() => `${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [done, setDone] = useState<{ file: string; sheets: { name: string; rows: number }[] } | null>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  const wellFormed = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to);
  const days = wellFormed ? Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1 : 0;
  const problem = !wellFormed ? "Elige ambas fechas"
    : from > to ? "La fecha inicial debe ser anterior a la final"
    : days > 367 ? "Máximo un año por archivo: descarga los años por separado"
    : null;

  const download = useMutation({
    mutationFn: async () => {
      const data = await apiClient.getBackup({ from, to });
      const sheets = await downloadBackupWorkbook(data);
      return { file: backupFileName(data), sheets };
    },
    onSuccess: (result) => {
      setDone(result);
      toast.success("Respaldo descargado");
      requestAnimationFrame(() => doneRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const full = BACKUP_SHEETS.filter((s) => s.full);
  const ranged = BACKUP_SHEETS.filter((s) => !s.full);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><DatabaseBackup className="h-6 w-6" aria-hidden /> Respaldo en Excel</h1>
        <p className="text-muted-foreground">Una copia de tus datos para guardarla fuera del sistema o revisarla en Excel.</p>
      </div>

      <Card>
        <CardContent className="p-4 sm:p-6 space-y-4">
          <h2 className="font-semibold">Período de los movimientos</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Períodos rápidos">
            {PRESETS.map((p) => {
              const [f, t] = p.range(today);
              const active = f === from && t === to;
              return (
                <Button key={p.label} type="button" size="sm" variant={active ? "default" : "outline"} aria-pressed={active}
                  onClick={() => { setFrom(f); setTo(t); setDone(null); }}>
                  {p.label}
                </Button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-3 max-w-md">
            <Filter label="Desde"><Input type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setDone(null); }} /></Filter>
            <Filter label="Hasta"><Input type="date" value={to} min={from || undefined} max={today} onChange={(e) => { setTo(e.target.value); setDone(null); }} /></Filter>
          </div>
          {problem
            ? <p className="text-sm text-destructive" role="alert">{problem}</p>
            : <p className="text-sm text-muted-foreground">{dmy(from)} al {dmy(to)} · {days === 1 ? "1 día" : `${days} días`}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 sm:p-6 space-y-4">
          <h2 className="font-semibold">Qué trae el archivo</h2>
          <div className="grid gap-6 sm:grid-cols-2">
            <section>
              <h3 className="text-sm font-medium text-muted-foreground mb-2">Siempre completo</h3>
              <ul className="space-y-2 text-sm">
                {full.map((s) => <li key={s.name}><span className="font-medium">{s.name}</span>: {s.description.charAt(0).toLowerCase() + s.description.slice(1)}</li>)}
              </ul>
            </section>
            <section>
              <h3 className="text-sm font-medium text-muted-foreground mb-2">Solo del período</h3>
              <ul className="space-y-2 text-sm">
                {ranged.map((s) => <li key={s.name}><span className="font-medium">{s.name}</span>: {s.description.charAt(0).toLowerCase() + s.description.slice(1)}</li>)}
              </ul>
            </section>
          </div>
          <p className="text-xs text-muted-foreground">
            Incluye {branches.length === 1 ? "tu local" : `tus ${branches.length} locales`}. Fechas y montos quedan como fechas y números de Excel, así que se pueden filtrar, ordenar y sumar.
          </p>
        </CardContent>
      </Card>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <Button size="lg" className="w-full sm:w-auto" disabled={!!problem || download.isPending} onClick={() => download.mutate()}>
          {download.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
          {download.isPending ? "Preparando el respaldo…" : "Descargar Excel"}
        </Button>
        <p className="text-xs text-muted-foreground">Trae RUT y teléfonos de clientes: guárdalo en un lugar seguro. Cada descarga queda en la auditoría.</p>
      </div>

      {done && (
        <Card ref={doneRef} className="border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20" role="status">
          <CardContent className="p-4 sm:p-6 space-y-3">
            <p className="font-medium flex items-center gap-2 break-all"><CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden /> {done.file}</p>
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-1 text-sm">
              {done.sheets.map((s) => (
                <li key={s.name} className={cn("flex justify-between gap-2", s.rows === 0 && "text-muted-foreground")}>
                  <span>{s.name}</span><span className="tabular-nums">{s.rows.toLocaleString("es-CL")}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Si no lo ves, revisa la carpeta Descargas del navegador.</p>
          </CardContent>
        </Card>
      )}

      <p className="text-sm text-muted-foreground">
        Sugerencia: al cerrar cada mes descarga el <strong>mes anterior</strong> y guárdalo en un pendrive o en Google Drive.
      </p>
    </div>
  );
}
