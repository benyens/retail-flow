import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { apiClient } from "@/api";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/utils/format";
import { advanceMethodLabel, monthLabel, shortDate } from "@/utils/payroll";

const WIDTH_PREF = "receipt_width";

/** Vale de anticipo (o comprobante de bono) para que lo firme quien recibe la plata. 58/80 mm. */
export default function AdvanceReceiptPrintPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [width, setWidth] = useState<"58" | "80">(() => {
    try { return localStorage.getItem(WIDTH_PREF) === "58" ? "58" : "80"; } catch { return "80"; }
  });
  useEffect(() => { try { localStorage.setItem(WIDTH_PREF, width); } catch { /* sin almacenamiento */ } }, [width]);
  const query = useQuery({ queryKey: ["employee-advance", id], queryFn: () => apiClient.getEmployeeAdvanceReceipt(id!), enabled: !!id });
  const a = query.data;
  const isBonus = a?.type === "BONUS";

  useEffect(() => {
    if (a) document.title = `${isBonus ? "Bono" : "Vale de anticipo"} ${a.employeeName ?? ""}`;
    return () => { document.title = "Retail Flow · Punto de venta"; };
  }, [a, isBonus]);

  const row = (label: string, value: string) => <p className="flex justify-between gap-2"><span>{label}</span><span className="text-right break-words">{value}</span></p>;

  return (
    <div className="min-h-dvh bg-muted print:bg-white">
      <style>{`@media print { @page { size: ${width}mm auto; margin: 3mm; } }`}</style>
      <div className="print:hidden sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2">
        <Button variant="ghost" size="sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/admin/employees?tab=anticipos"))}>
          <ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />Volver
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <label className="text-sm text-muted-foreground" htmlFor="paper">Papel</label>
          <select id="paper" className="h-9 rounded-md border bg-background px-2 text-sm" value={width} onChange={(e) => setWidth(e.target.value as "58" | "80")}>
            <option value="80">80 mm</option><option value="58">58 mm</option>
          </select>
          <Button size="sm" onClick={() => window.print()} disabled={!a}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir</Button>
        </div>
      </div>
      {query.isPending && <p role="status" className="p-6 text-center text-muted-foreground">Cargando…</p>}
      {query.isError && <p role="alert" className="p-6 text-center text-destructive">{query.error.message}</p>}
      {a && (
        <article className="mx-auto my-4 print:my-0 bg-white text-black shadow print:shadow-none px-3 py-4 print:p-0 font-mono text-[12px] leading-snug"
          style={{ width: `${width}mm`, maxWidth: "100%" }} aria-label={isBonus ? "Comprobante de bono" : "Vale de anticipo"}>
          <header className="text-center space-y-0.5">
            <p className="font-bold text-[14px] uppercase">{isBonus ? "Comprobante de bono" : "Vale de anticipo"}</p>
            {a.voidedAt && <p className="font-bold">ANULADO</p>}
            <p className="break-words">{a.companyName}</p>
            {a.companyRut && <p>RUT {a.companyRut}</p>}
            <p className="break-words">{a.branchName}</p>
          </header>
          <hr className="my-2 border-dashed border-black" />
          {row("Fecha", shortDate(a.paidAt))}
          {row("Trabajador", a.employeeName ?? "")}
          {row("RUT", a.employeeRut)}
          {row("Medio", advanceMethodLabel(a.method))}
          <hr className="my-2 border-dashed border-black" />
          <p className="flex justify-between gap-2 font-bold text-[14px]"><span>Monto</span><span className="tabular-nums">{formatCurrency(a.amount)}</span></p>
          {a.reason && <p className="mt-1 break-words">Motivo: {a.reason}</p>}
          <hr className="my-2 border-dashed border-black" />
          <p className="break-words">
            {isBonus
              ? `Recibí conforme ${formatCurrency(a.amount)} como bono.`
              : `Recibí conforme ${formatCurrency(a.amount)} como anticipo de mi remuneración de ${monthLabel(a.paidAt.slice(0, 7))}, que se descontará en mi liquidación.`}
          </p>
          <div className="mt-10 space-y-8">
            <p className="border-t border-black pt-1 text-center">Firma trabajador/a</p>
            <p className="border-t border-black pt-1 text-center">Entrega{a.createdByName ? `: ${a.createdByName}` : ""}</p>
          </div>
        </article>
      )}
    </div>
  );
}
