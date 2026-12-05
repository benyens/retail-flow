import { useEffect, useMemo, useRef, useState } from "react";
import { apiClient, isOfflineError } from "@/api";
import { usePendingSales } from "@/offline/outbox";
import { Link } from "react-router-dom";
import { useApp } from "@/state/AppContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency, formatDateTime } from "@/utils/format";
import { toast } from "sonner";

import type {
  Branch,
  SalesDocument,
  Customer,
  DocumentType,
  DocumentStatus,
} from "@/types";
import { CreditNoteDialog } from "../components/CreditNoteDialog";

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

interface SaleRow {
  doc: SalesDocument;
  customer?: Customer;
}

interface SalesHistoryPageProps {
    mode?: 'sales' | 'returns';
}

export default function SalesHistoryPage({ mode = "sales" }: SalesHistoryPageProps) {
  const { selectedCashRegister, selectedBranch, branches: knownBranches, auth } = useApp();
  const canManageSales = auth.user?.role === "ADMIN" || auth.user?.role === "MANAGER";

  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);

  const [sales, setSales] = useState<SaleRow[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);

  const [searchFolio, setSearchFolio] = useState("");
  const [searchRut, setSearchRut] = useState("");

  const [loading, setLoading] = useState(false);
  // Ventas hechas sin conexión en este equipo que todavía no llegan al sistema.
  const pendingHere = usePendingSales().filter((s) => s.branchId === selectedBranchId);
  const knownBranchesRef = useRef(knownBranches);
  knownBranchesRef.current = knownBranches;

  const [creditNoteSaleId, setCreditNoteSaleId] = useState<string | null>(null);

  // Estado para ANULACIÓN
  const [voidSale, setVoidSale] = useState<SalesDocument | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidLoading, setVoidLoading] = useState(false);

  const loadData = async (branchId: string) => {
    try {
      setLoading(true);
      const [docs, cs] = await Promise.all([
        apiClient.getSales(branchId),
        apiClient.getCustomers(),
      ]);
      setCustomers(cs);

      const customerMap = new Map<string, Customer>();
      cs.forEach((c) => customerMap.set(c.id, c));

      setSales(
        docs.map((d) => ({
          doc: d,
          customer: d.customerId ? customerMap.get(d.customerId) : undefined,
        }))
      );
    } catch (e) {
      // Sin conexión ya lo dice el aviso de arriba; aquí se ven igual las ventas del equipo.
      if (!isOfflineError(e)) {
        console.error(e);
        toast.error("No se pudieron cargar las ventas");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    (async () => {
      // Sin conexión, las sucursales que la app ya tiene guardadas.
      const bs = await apiClient.getBranches().catch(() => knownBranchesRef.current);
      setBranches(bs);
      const initialId =
        selectedCashRegister?.branchId ?? selectedBranch?.id ?? (bs.length ? bs[0].id : null);
      setSelectedBranchId(initialId);
      if (initialId) {
        await loadData(initialId);
      }
    })();
  }, [selectedCashRegister?.branchId, selectedBranch?.id]);

  const isReturnOrVoid = (doc: SalesDocument) =>
    doc.docType === "CREDIT_NOTE" || doc.status === "VOID_INTERNAL";

  const filteredSales = useMemo(() => {
    let rows = sales;

    // 1) Filtrado base según modo
    if (mode === "returns") {
        // Solo devoluciones / anulaciones
        rows = rows.filter((r) => isReturnOrVoid(r.doc));
    } else {
        // Historial normal: excluir anulados y notas de crédito
        rows = rows.filter((r) => !isReturnOrVoid(r.doc));
    }

    // 2) Filtros por folio y RUT
    if (searchFolio.trim()) {
        const folioQ = searchFolio.trim().toLowerCase();
        rows = rows.filter((r) =>
        (r.doc.folio ?? "").toLowerCase().includes(folioQ)
        );
    }

    if (searchRut.trim()) {
        const rutQ = searchRut.trim().toLowerCase();
        rows = rows.filter((r) =>
        (r.customer?.rut ?? "").toLowerCase().includes(rutQ)
        );
    }

    // 3) Orden por fecha desc
    return [...rows].sort((a, b) =>
        a.doc.createdAt < b.doc.createdAt ? 1 : -1
    );
    }, [sales, searchFolio, searchRut, mode]);


  const handleBranchChange = async (id: string) => {
    setSelectedBranchId(id);
    await loadData(id);
  };

  const handleOpenVoid = (doc: SalesDocument) => {
    if (doc.status !== "ISSUED") {
      toast.error("Solo se pueden anular documentos emitidos");
      return;
    }
    setVoidSale(doc);
    setVoidReason("");
  };

  const handleConfirmVoid = async () => {
    if (!voidSale) return;
    if (!voidReason.trim()) {
      toast.error("Debe ingresar un motivo de anulación");
      return;
    }

    try {
      setVoidLoading(true);
      await apiClient.voidSaleInternal(voidSale.id, voidReason.trim());
      toast.success("Documento anulado");
      const branchId = selectedBranchId;
      setVoidSale(null);
      setVoidReason("");
      if (branchId) await loadData(branchId);
    } catch (e) {
      console.error(e);
      toast.error("Error al anular el documento");
    } finally {
      setVoidLoading(false);
    }
  };

  const handleCreditNoteCreated = async () => {
    setCreditNoteSaleId(null);
    if (selectedBranchId) await loadData(selectedBranchId);
  };

  const typeLabel = (t: DocumentType) =>
    t === "BOLETA" ? "Boleta" : t === "FACTURA" ? "Factura" : "NC";

  const statusLabel = (s: DocumentStatus) => {
    switch (s) {
      case "PENDING_ISSUE":
        return "Pendiente";
      case "ISSUED":
        return "Emitido";
      case "REJECTED":
        return "Rechazado";
      case "VOID_INTERNAL":
        return "Anulado interno";
      default:
        return s;
    }
  };

  return (
    <div className="p-4 space-y-4">
      <Card>
        <CardHeader className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <CardTitle>
                {mode === "sales" ? "Historial de ventas" : "Historial de devoluciones"}
            </CardTitle>
             <p className="text-xs text-muted-foreground">
                {mode === "returns"
                    ? "Muestra notas de crédito y documentos anulados."
                    : "Muestra los documentos de venta emitidos."}
                </p>
          </div>

          <div className="flex flex-wrap gap-2 items-center text-xs">
            <span>Sucursal:</span>
            <select
              className="border rounded px-2 py-1 text-sm md:text-xs h-9 md:h-auto bg-background"
              aria-label="Sucursal"
              value={selectedBranchId ?? ""}
              onChange={(e) => handleBranchChange(e.target.value)}
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            <Input
              value={searchFolio}
              onChange={(e) => setSearchFolio(e.target.value)}
              placeholder="Buscar por folio…"
              aria-label="Buscar por folio"
              className="h-9 md:h-7 text-sm md:text-[11px] w-full sm:w-40"
            />
            <Input
              value={searchRut}
              onChange={(e) => setSearchRut(e.target.value)}
              placeholder="Buscar por RUT cliente…"
              aria-label="Buscar por RUT del cliente"
              className="h-9 md:h-7 text-sm md:text-[11px] w-full sm:w-48"
            />
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          {mode === "sales" && pendingHere.length > 0 && (
            <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm space-y-2">
              <p className="font-medium">Hechas sin conexión en este equipo, por registrar ({pendingHere.length})</p>
              <ul className="space-y-1">
                {pendingHere.map((s) => (
                  <li key={s.clientId} className="flex flex-wrap items-center gap-2">
                    <span className="tabular-nums">{formatDateTime(s.soldAt)}</span>
                    <span className="text-muted-foreground">{s.userName} · {s.registerName}</span>
                    {s.status === "error" && <span className="font-medium text-destructive">Rechazada: {s.lastError}</span>}
                    <span className="ml-auto font-medium tabular-nums">{formatCurrency(s.total)}</span>
                    <Button asChild variant="outline" size="sm" className="h-8">
                      <Link to={`/comprobante/sin-conexion/${s.clientId}`}>Comprobante</Link>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {loading ? (
            <p className="text-sm text-muted-foreground">Cargando ventas…</p>
          ) : filteredSales.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay ventas registradas para los filtros seleccionados.
            </p>
          ) : (
            <>
            {/* Celular: tarjetas */}
            <ul className="md:hidden space-y-2">
              {filteredSales.map(({ doc, customer }) => (
                <li key={doc.id} className="rounded-lg border p-3 space-y-2">
                  <div className="flex justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">{typeLabel(doc.docType)} {doc.folio ? `N° ${doc.folio}` : ""}</p>
                      <p className="text-xs text-muted-foreground">{formatDateTime(doc.createdAt)}</p>
                      {customer && <p className="text-xs text-muted-foreground truncate">{customer.name} · {customer.rut}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-semibold tabular-nums">{formatCurrency(doc.total)}</p>
                      <p className="text-xs text-muted-foreground">{statusLabel(doc.status)}{doc.offlineAt ? " · sin conexión" : ""}</p>
                    </div>
                  </div>
                  {doc.offlineIssues && <p className="text-xs"><span className="font-semibold">Revisar:</span> {doc.offlineIssues.join("; ")}</p>}
                  <div className="flex flex-wrap gap-2 justify-end">
                    <Button asChild variant="outline" size="sm" className="h-9"><Link to={`/comprobante/${doc.id}`}>Comprobante</Link></Button>
                    {canManageSales && doc.status === "ISSUED" && doc.docType !== "CREDIT_NOTE" && <>
                      <Button variant="outline" size="sm" className="h-9" onClick={() => setCreditNoteSaleId(doc.id)}>Nota de crédito</Button>
                      <Button variant="outline" size="sm" className="h-9" onClick={() => handleOpenVoid(doc)}>Anular</Button>
                    </>}
                  </div>
                </li>
              ))}
            </ul>

            {/* Escritorio: tabla */}
            <div className="hidden md:block overflow-auto max-h-[70vh]">
              <table className="w-full text-xs">
                <thead className="bg-muted sticky top-0">
                  <tr>
                    <th className="px-2 py-1 text-left">Fecha</th>
                    <th className="px-2 py-1 text-left">Doc</th>
                    <th className="px-2 py-1 text-left">Folio</th>
                    <th className="px-2 py-1 text-left">Cliente</th>
                    <th className="px-2 py-1 text-left">RUT</th>
                    <th className="px-2 py-1 text-right">Total</th>
                    <th className="px-2 py-1 text-left">Estado</th>
                    <th className="px-2 py-1 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSales.map(({ doc, customer }) => (
                    <tr key={doc.id} className="border-t">
                      <td className="px-2 py-1 text-left text-[11px]">
                        {formatDateTime(doc.createdAt)}
                      </td>
                      <td className="px-2 py-1">{typeLabel(doc.docType)}</td>
                      <td className="px-2 py-1">{doc.folio ?? "-"}</td>
                      <td className="px-2 py-1">
                        {customer ? customer.name : "-"}
                      </td>
                      <td className="px-2 py-1">
                        {customer ? customer.rut : "-"}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {formatCurrency(doc.total)}
                      </td>
                      <td className="px-2 py-1">
                        {statusLabel(doc.status)}{doc.offlineAt ? " · sin conexión" : ""}
                        {doc.offlineIssues && <p className="max-w-xs"><span className="font-semibold">Revisar:</span> {doc.offlineIssues.join("; ")}</p>}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <div className="inline-flex gap-1">
                          <Button asChild variant="outline" size="sm" className="h-7 px-2 text-[10px]">
                            <Link to={`/comprobante/${doc.id}`} aria-label={`Comprobante de ${typeLabel(doc.docType)} ${doc.folio ?? ""}`}>Comprobante</Link>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[10px]"
                            onClick={() => setCreditNoteSaleId(doc.id)}
                            disabled={
                              doc.status !== "ISSUED" ||
                              doc.docType === "CREDIT_NOTE" || !canManageSales
                            }
                          >
                            Nota cr.
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[10px]"
                            onClick={() => handleOpenVoid(doc)}
                            disabled={!canManageSales || doc.status !== "ISSUED" || doc.docType === "CREDIT_NOTE"}
                          >
                            Anular
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Nota de crédito */}
      <CreditNoteDialog
        open={!!creditNoteSaleId}
        saleId={creditNoteSaleId}
        onClose={() => setCreditNoteSaleId(null)}
        onCreated={handleCreditNoteCreated}
      />

      {/* Diálogo de anulación */}
      <Dialog
        open={!!voidSale}
        onOpenChange={(open) => {
          if (!open) {
            setVoidSale(null);
            setVoidReason("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Anular documento</DialogTitle>
          </DialogHeader>

          {voidSale && (
            <div className="space-y-4 text-sm">
              <p className="text-muted-foreground">
                Se anulará el documento{" "}
                <span className="font-medium">
                  {typeLabel(voidSale.docType)}{" "}
                  {voidSale.folio ? `#${voidSale.folio}` : ""}
                </span>{" "}
                por un total de{" "}
                <span className="font-medium">
                  {formatCurrency(voidSale.total)}
                </span>
                .
              </p>

              <div className="space-y-1">
                <Label>Motivo de anulación</Label>
                <textarea
                  className="w-full border rounded px-2 py-1 text-sm min-h-[70px]"
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="Ej: Error en el monto, producto equivocado, cliente se arrepiente, etc."
                />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setVoidSale(null);
                setVoidReason("");
              }}
            >
              Cancelar
            </Button>
            <Button onClick={handleConfirmVoid} disabled={voidLoading || !voidSale}>
              {voidLoading ? "Anulando..." : "Confirmar anulación"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
