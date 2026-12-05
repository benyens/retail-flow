import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { localDay } from "@/components/ui/data-tools";
import { TeamTab } from "./personal/TeamTab";
import { AttendanceTab } from "./personal/AttendanceTab";
import { AdvancesTab } from "./personal/AdvancesTab";
import { PayrollTab } from "./personal/PayrollTab";
import { MonthPicker } from "./personal/shared";

const TABS = ["equipo", "asistencia", "anticipos", "liquidaciones"] as const;
type Tab = (typeof TABS)[number];

/**
 * Personal del local: equipo, asistencia por excepción (faltas, licencias, permisos, vacaciones,
 * atrasos), anticipos y bonos, y la pre-liquidación del mes (solo administradores).
 */
export default function EmployeesPage() {
  const { selectedBranch, auth } = useApp();
  const isAdmin = auth.user?.role === "ADMIN";
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab") as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) && (requested !== "liquidaciones" || isAdmin) ? requested : "equipo";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get("mes") ?? "") ? params.get("mes")! : localDay().slice(0, 7);
  const set = (next: { tab?: Tab; mes?: string }) => {
    const p = new URLSearchParams(params);
    if (next.tab) p.set("tab", next.tab);
    if (next.mes) p.set("mes", next.mes);
    setParams(p, { replace: true });
  };
  const branchId = selectedBranch?.id ?? "";
  const employees = useQuery({ queryKey: ["employees", branchId], queryFn: () => apiClient.getEmployees(branchId), enabled: !!branchId });

  if (!selectedBranch) return <div className="p-8 text-muted-foreground">Elige un local para ver su personal.</div>;

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Users className="h-6 w-6" aria-hidden="true" />Personal</h1>
          <p className="text-muted-foreground">{selectedBranch.name}</p>
        </div>
        {tab !== "equipo" && <MonthPicker month={month} onChange={(mes) => set({ mes })} />}
      </header>
      <Tabs value={tab} onValueChange={(v) => set({ tab: v as Tab })}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="equipo">Equipo</TabsTrigger>
          <TabsTrigger value="asistencia">Asistencia</TabsTrigger>
          <TabsTrigger value="anticipos">Anticipos y bonos</TabsTrigger>
          {isAdmin && <TabsTrigger value="liquidaciones">Liquidaciones</TabsTrigger>}
        </TabsList>
        <TabsContent value="equipo" className="mt-4"><TeamTab branchId={branchId} isAdmin={isAdmin} /></TabsContent>
        <TabsContent value="asistencia" className="mt-4"><AttendanceTab branchId={branchId} month={month} employees={employees.data ?? []} /></TabsContent>
        <TabsContent value="anticipos" className="mt-4"><AdvancesTab branchId={branchId} month={month} employees={employees.data ?? []} /></TabsContent>
        {isAdmin && <TabsContent value="liquidaciones" className="mt-4"><PayrollTab branchId={branchId} month={month} /></TabsContent>}
      </Tabs>
    </div>
  );
}
