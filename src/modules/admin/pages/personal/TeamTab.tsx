import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit2, Plus } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import type { Employee } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency } from "@/utils/format";
import { parsePesos } from "@/utils/expenses";
import { shortDate, errorText } from "@/utils/payroll";

type Form = { name: string; rut: string; position: string; isActive: boolean; hireDate: string; weeklyHours: string; baseSalary: string; allowances: string };
const emptyForm: Form = { name: "", rut: "", position: "", isActive: true, hireDate: "", weeklyHours: "42", baseSalary: "", allowances: "" };
const pesosText = (n?: number | null) => (n == null ? "" : n.toLocaleString("es-CL"));

/** Equipo del local. Sueldo y colación solo los ve y cambia un administrador. */
export function TeamTab({ branchId, isAdmin }: { branchId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const employees = useQuery({ queryKey: ["employees", branchId], queryFn: () => apiClient.getEmployees(branchId) });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [saving, setSaving] = useState(false);

  const openCreate = () => { setEditing(null); setForm(emptyForm); setOpen(true); };
  const openEdit = (e: Employee) => {
    setEditing(e);
    setForm({ name: e.name, rut: e.rut, position: e.position, isActive: e.isActive, hireDate: e.hireDate ?? "", weeklyHours: String(e.weeklyHours ?? 42),
      baseSalary: pesosText(e.baseSalary), allowances: pesosText(e.allowances) });
    setOpen(true);
  };

  async function save() {
    if (!form.name.trim() || !form.rut.trim() || !form.position.trim()) { toast.error("Nombre, RUT y cargo son obligatorios"); return; }
    const hours = Number(form.weeklyHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 60) { toast.error("Las horas semanales van de 1 a 60"); return; }
    const payload: Partial<Employee> = {
      name: form.name.trim(), rut: form.rut.trim(), position: form.position.trim(), isActive: form.isActive,
      hireDate: form.hireDate || null, weeklyHours: hours,
    };
    if (isAdmin) {
      payload.baseSalary = form.baseSalary.trim() ? parsePesos(form.baseSalary) : null;
      payload.allowances = form.allowances.trim() ? parsePesos(form.allowances) : null;
      if ([payload.baseSalary, payload.allowances].some((v) => v != null && (!Number.isFinite(v) || v < 0))) { toast.error("Revisa los montos"); return; }
    }
    setSaving(true);
    try {
      if (editing) await apiClient.updateEmployee(editing.id, payload);
      else await apiClient.createEmployee({ branchId, ...payload } as Omit<Employee, "id">);
      toast.success(editing ? "Empleado actualizado" : "Empleado agregado");
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["employees", branchId] });
      queryClient.invalidateQueries({ queryKey: ["payroll"] });
    } catch (err) {
      toast.error(errorText(err, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  }

  const list = employees.data ?? [];
  const cols = isAdmin ? 7 : 6;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {isAdmin ? "El sueldo base y la colación solo los ven los administradores." : "Los sueldos los ve y cambia un administrador."}
        </p>
        <Button onClick={openCreate}><Plus className="h-4 w-4 mr-1" aria-hidden="true" />Agregar empleado</Button>
      </div>
      <Card className="border-0 shadow-none md:border md:shadow-sm bg-transparent md:bg-card">
        <CardContent className="p-0">
          <Table className="table-cards">
            <TableHeader>
              <TableRow>
                <TableHead>Nombre</TableHead><TableHead>RUT</TableHead><TableHead>Cargo</TableHead><TableHead>Ingreso</TableHead>
                {isAdmin && <TableHead className="text-right">Sueldo base</TableHead>}
                <TableHead>Estado</TableHead><TableHead className="w-16"><span className="sr-only">Acciones</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {employees.isPending && <TableRow><TableCell colSpan={cols} className="text-center text-muted-foreground py-8">Cargando…</TableCell></TableRow>}
              {employees.isError && <TableRow><TableCell colSpan={cols} className="text-center text-destructive py-8">{errorText(employees.error, "No se pudo cargar")}</TableCell></TableRow>}
              {employees.isSuccess && list.length === 0 && <TableRow><TableCell colSpan={cols} className="text-center text-muted-foreground py-8">Todavía no hay empleados en este local.</TableCell></TableRow>}
              {list.map((e) => (
                <TableRow key={e.id}>
                  <TableCell data-label="Nombre" className="font-medium">{e.name}</TableCell>
                  <TableCell data-label="RUT" className="text-muted-foreground">{e.rut}</TableCell>
                  <TableCell data-label="Cargo">{e.position}</TableCell>
                  <TableCell data-label="Ingreso" data-empty={!e.hireDate || undefined}>{e.hireDate ? shortDate(e.hireDate) : <span className="text-muted-foreground">–</span>}</TableCell>
                  {isAdmin && (
                    <TableCell data-label="Sueldo base" className="text-right tabular-nums">
                      {e.baseSalary != null ? formatCurrency(e.baseSalary) : <span className="text-warning">Sin definir</span>}
                    </TableCell>
                  )}
                  <TableCell data-label="Estado"><Badge variant={e.isActive ? "default" : "secondary"}>{e.isActive ? "Activo" : "Inactivo"}</Badge></TableCell>
                  <TableCell data-label="">
                    <Button variant="ghost" size="sm" onClick={() => openEdit(e)} aria-label={`Editar a ${e.name}`}>
                      <Edit2 className="h-4 w-4" aria-hidden="true" /><span className="md:sr-only ml-1">Editar</span>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? `Editar a ${editing.name}` : "Agregar empleado"}</DialogTitle>
            <DialogDescription>Los anticipos en efectivo se registran en Movimientos de caja; los demás, en la pestaña Anticipos.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="emp-name">Nombre</Label><Input id="emp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="emp-rut">RUT</Label><Input id="emp-rut" value={form.rut} onChange={(e) => setForm({ ...form, rut: e.target.value })} placeholder="12.345.678-9" /></div>
            <div className="space-y-1"><Label htmlFor="emp-position">Cargo</Label><Input id="emp-position" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} placeholder="Cajera, bodeguero…" /></div>
            <div className="space-y-1"><Label htmlFor="emp-hire">Fecha de ingreso</Label><Input id="emp-hire" type="date" value={form.hireDate} onChange={(e) => setForm({ ...form, hireDate: e.target.value })} /></div>
            <div className="space-y-1">
              <Label htmlFor="emp-hours">Horas semanales</Label>
              <Input id="emp-hours" inputMode="numeric" value={form.weeklyHours} onChange={(e) => setForm({ ...form, weeklyHours: e.target.value.replace(/\D/g, "") })} aria-describedby="emp-hours-help" />
              <p id="emp-hours-help" className="text-xs text-muted-foreground">Dan el valor de los minutos de atraso. La jornada completa es de 42.</p>
            </div>
            {isAdmin && (
              <>
                <div className="space-y-1"><Label htmlFor="emp-salary">Sueldo base mensual</Label><Input id="emp-salary" inputMode="numeric" value={form.baseSalary} onChange={(e) => setForm({ ...form, baseSalary: e.target.value })} placeholder="Ej: 600.000" /></div>
                <div className="space-y-1"><Label htmlFor="emp-allow">Colación y movilización</Label><Input id="emp-allow" inputMode="numeric" value={form.allowances} onChange={(e) => setForm({ ...form, allowances: e.target.value })} placeholder="Opcional, al mes" /></div>
              </>
            )}
            <div className="flex items-center gap-2 sm:col-span-2"><Switch id="emp-active" checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} /><Label htmlFor="emp-active">Activo</Label></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
            <Button onClick={save} disabled={saving}>{saving ? "Guardando…" : "Guardar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
