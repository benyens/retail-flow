import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Plus, Printer, Search, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { VariantWithProduct, WarrantyClaim, WarrantyClaimStatus, WarrantyResolution, WarrantySaleLine } from "@/types";
import { formatDateTime } from "@/utils/format";
import { CLAIM_STATUS, NEXT_STEPS, RESOLUTION_LABEL, dmy, normalizeSerial, readyMessage, warrantyText, whatsappLink } from "@/utils/warranty";
import ProductPicker, { productLabel } from "@/components/ProductPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

const DOC: Record<string, string> = { BOLETA: "Boleta", FACTURA: "Factura", CREDIT_NOTE: "Nota de crédito" };
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const DAY = 86_400_000;

function StatusBadge({ status }: { status: WarrantyClaimStatus }) {
  const s = CLAIM_STATUS[status];
  return <span className={cn("inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", s.tone)}>{s.label}</span>;
}

function WarrantyBadge({ line }: { line: { inWarranty: boolean; warrantyUntil?: string; daysLeft?: number; warrantyMonths?: number } }) {
  const tone = !line.warrantyUntil ? "bg-muted text-muted-foreground"
    : line.inWarranty ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
    : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200";
  return <span className={cn("inline-block rounded-md px-2 py-1 text-xs font-medium", tone)}>{warrantyText(line)}</span>;
}

/** Garantías: buscar lo vendido (serie, folio o RUT), recibir reclamos y seguirlos hasta entregarlos. */
export default function WarrantyPage() {
  const { selectedBranch } = useApp();
  const qc = useQueryClient();
  const branchId = selectedBranch?.id;
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [tab, setTab] = useState<"open" | "closed" | "all">("open");
  const [filter, setFilter] = useState("");
  const [newClaim, setNewClaim] = useState<{ line?: WarrantySaleLine } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const results = useQuery({
    queryKey: ["warranty-search", submitted],
    queryFn: () => apiClient.searchWarranties(submitted),
    enabled: submitted.length >= 2,
  });
  const claims = useQuery({
    queryKey: ["warranty-claims", branchId, tab],
    queryFn: () => apiClient.getWarrantyClaims({ branchId, status: tab }),
    enabled: !!branchId,
  });
  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: ["warranty-claims"] }), qc.invalidateQueries({ queryKey: ["warranty-search"] })]);
  };
  const f = filter.trim().toLowerCase();
  const shownClaims = (claims.data ?? []).filter((c) => !f || String(c.number) === f.replace(/^n[°º]?\s*|#/g, "")
    || [c.productName, c.customerName, c.serialNumber, c.customerPhone].some((v) => v?.toLowerCase().includes(f)));

  const search = () => {
    const q = query.trim();
    if (q.length < 2) return toast.error("Escribe al menos 2 caracteres");
    setSubmitted(q);
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-6">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><ShieldCheck className="h-6 w-6" aria-hidden="true" />Garantías</h1>
        <p className="text-muted-foreground">Busca una venta para ver su garantía y recibe los reclamos de los clientes{selectedBranch ? ` en ${selectedBranch.name}` : ""}.</p>
      </header>

      <section aria-labelledby="w-search" className="space-y-3">
        <h2 id="w-search" className="sr-only">Buscar una venta</h2>
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); search(); }}>
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="N° de serie o IMEI, folio de la boleta o RUT del cliente"
            aria-label="Buscar venta por número de serie, folio o RUT" className="sm:max-w-md" autoComplete="off" />
          <div className="flex gap-2">
            <Button type="submit"><Search className="h-4 w-4" aria-hidden="true" />Buscar</Button>
            <Button type="button" variant="outline" onClick={() => setNewClaim({})}><Plus className="h-4 w-4" aria-hidden="true" />Reclamo sin venta</Button>
          </div>
        </form>
        {results.isFetching && <p role="status" className="text-sm text-muted-foreground">Buscando…</p>}
        {results.isError && <p role="alert" className="text-sm text-destructive">{errorMessage(results.error, "No se pudo buscar")}</p>}
        {results.data && submitted && !results.isFetching && (
          results.data.length === 0 ? (
            <p className="text-sm text-muted-foreground" role="status">
              No se encontró «{submitted}» en las ventas de tus locales. Si la compra fue antes de usar el sistema, usa «Reclamo sin venta».
            </p>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {results.data.map((l) => (
                <Card key={l.salesLineId}>
                  <CardContent className="p-4 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold break-words">{l.productName}</p>
                        <p className="text-xs text-muted-foreground">
                          {DOC[l.docType] ?? l.docType}{l.folio ? ` N° ${l.folio}` : ""} · {formatDateTime(l.soldAt)} · {l.branchName}
                          {l.documentStatus === "VOID_INTERNAL" && <span className="font-medium text-destructive"> · Venta anulada</span>}
                        </p>
                        {l.customerName && <p className="text-xs">Cliente: {l.customerName}{l.customerRut ? ` · ${l.customerRut}` : ""}</p>}
                      </div>
                      <WarrantyBadge line={l} />
                    </div>
                    {l.serialNumbers.length > 0 && <p className="text-sm font-mono break-all">N° serie: {l.serialNumbers.join(", ")}</p>}
                    <p className="text-xs text-muted-foreground">
                      {l.quantity} {l.quantity === 1 ? "unidad" : "unidades"}{l.returnedQuantity ? ` · ${l.returnedQuantity} devuelta${l.returnedQuantity === 1 ? "" : "s"}` : ""}
                      {l.warrantyMonths ? ` · garantía de ${l.warrantyMonths} ${l.warrantyMonths === 1 ? "mes" : "meses"}` : ""}
                    </p>
                    {l.claims.length > 0 && (
                      <p className="text-xs flex flex-wrap gap-x-2 gap-y-1">
                        <span>Reclamos:</span>
                        {l.claims.map((c) => (
                          <button key={c.id} type="button" className="underline underline-offset-2 hover:text-primary" onClick={() => setDetailId(c.id)}>
                            N° {c.number} ({CLAIM_STATUS[c.status].label.toLowerCase()})
                          </button>
                        ))}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button size="sm" onClick={() => setNewClaim({ line: l })}>Recibir reclamo</Button>
                      <Button asChild size="sm" variant="outline"><Link to={`/comprobante/${l.salesDocumentId}`}>Ver comprobante</Link></Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )
        )}
      </section>

      <section aria-labelledby="w-claims" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="w-claims" className="text-lg font-semibold">Reclamos</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Estado de los reclamos">
              {([["open", "Abiertos"], ["closed", "Cerrados"], ["all", "Todos"]] as const).map(([value, label]) => (
                <Button key={value} size="sm" variant={tab === value ? "default" : "ghost"} aria-pressed={tab === value} onClick={() => setTab(value)}>{label}</Button>
              ))}
            </div>
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar: N°, cliente, producto, serie" aria-label="Filtrar reclamos" className="w-64" />
          </div>
        </div>
        {claims.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
        {claims.isError && <p role="alert" className="text-destructive">{errorMessage(claims.error, "No se pudieron cargar los reclamos")}</p>}
        {claims.data && (
          <div className="md:border md:rounded-lg md:overflow-x-auto">
            <table className="table-cards w-full text-sm">
              <thead className="bg-muted text-left">
                <tr>{["N°", "Recibido", "Producto", "Cliente", "Garantía", "Estado", ""].map((h, i) => <th key={i} className="p-3">{h}</th>)}</tr>
              </thead>
              <tbody>
                {shownClaims.map((c) => {
                  const open = c.status === "RECEIVED" || c.status === "IN_REPAIR" || c.status === "READY";
                  const days = Math.floor((Date.now() - Date.parse(c.createdAt)) / DAY);
                  return (
                    <tr key={c.id} className="border-t align-top">
                      <td data-label="N°" className="p-3 font-mono font-semibold">{c.number}</td>
                      <td data-label="Recibido" className="p-3">
                        <div><p className="whitespace-nowrap">{formatDateTime(c.createdAt)}</p>{open && <p className="text-xs text-muted-foreground">{days === 0 ? "hoy" : days === 1 ? "hace 1 día" : `hace ${days} días`}</p>}</div>
                      </td>
                      <td data-label="Producto" className="p-3">
                        <div className="min-w-0"><p className="break-words">{c.productName}</p>{c.serialNumber && <p className="text-xs font-mono text-muted-foreground break-all">{c.serialNumber}</p>}</div>
                      </td>
                      <td data-label="Cliente" className="p-3">
                        <div><p className="break-words">{c.customerName}</p>{c.customerPhone && <p className="text-xs text-muted-foreground">{c.customerPhone}</p>}</div>
                      </td>
                      <td data-label="Garantía" className="p-3">
                        {c.inWarranty ? <span className="text-emerald-700 dark:text-emerald-400">En garantía</span>
                          : c.warrantyUntil ? <span className="text-destructive">Fuera de garantía</span>
                          : <span className="text-muted-foreground">Sin datos</span>}
                      </td>
                      <td data-label="Estado" className="p-3"><StatusBadge status={c.status} /></td>
                      <td data-label="" className="p-3 text-right"><Button size="sm" variant="outline" onClick={() => setDetailId(c.id)}>Ver</Button></td>
                    </tr>
                  );
                })}
                {!shownClaims.length && (
                  <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">
                    {filter ? "Ningún reclamo calza con el filtro." : tab === "open" ? "No hay reclamos pendientes." : "No hay reclamos."}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {newClaim && branchId && (
        <NewClaimDialog line={newClaim.line} branchId={branchId} onClose={() => setNewClaim(null)}
          onCreated={async (claim) => { setNewClaim(null); await refresh(); setDetailId(claim.id); }} />
      )}
      {detailId && <ClaimDialog id={detailId} onClose={() => setDetailId(null)} onChanged={refresh} />}
    </div>
  );
}

function NewClaimDialog({ line, branchId, onClose, onCreated }: {
  line?: WarrantySaleLine; branchId: string; onClose: () => void; onCreated: (claim: WarrantyClaim) => void;
}) {
  const freeSerials = line ? line.serialNumbers : [];
  const [serial, setSerial] = useState(freeSerials[0] ?? "");
  const [variant, setVariant] = useState<VariantWithProduct | null>(null);
  const [productName, setProductName] = useState("");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [customerName, setCustomerName] = useState(line?.customerName ?? "");
  const [customerPhone, setCustomerPhone] = useState(line?.customerPhone ?? "");
  const [customerRut, setCustomerRut] = useState(line?.customerRut ?? "");
  const [problem, setProblem] = useState("");
  const [accessories, setAccessories] = useState("");
  const variants = useQuery({ queryKey: ["variants-assortment", branchId], queryFn: () => apiClient.getVariants(branchId, { assortment: true }), enabled: !line });
  const create = useMutation({
    mutationFn: () => apiClient.createWarrantyClaim({
      branchId,
      ...(line ? { salesLineId: line.salesLineId } : { variantId: variant?.id ?? null, productName: variant ? undefined : productName.trim(), purchaseDate: purchaseDate || undefined }),
      serialNumber: serial.trim() ? normalizeSerial(serial) : undefined,
      customerName: customerName.trim(), customerPhone: customerPhone.trim() || undefined, customerRut: customerRut.trim() || undefined,
      problem: problem.trim(), accessories: accessories.trim() || undefined,
    }),
    onSuccess: (claim) => { toast.success(`Reclamo N° ${claim.number} recibido`); onCreated(claim); },
    onError: (e) => toast.error(errorMessage(e, "No se pudo registrar el reclamo")),
  });
  const missing = !customerName.trim() ? "Falta el nombre del cliente"
    : problem.trim().length < 3 ? "Describe la falla"
    : !line && !variant && !productName.trim() ? "Indica el producto"
    : null;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Recibir reclamo de garantía</DialogTitle>
          <DialogDescription>{line ? "Los datos de la compra salen de la venta." : "Para una compra que no está en el sistema."}</DialogDescription>
        </DialogHeader>
        <form id="claim-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!missing) create.mutate(); }}>
          {line ? (
            <div className="rounded-md border bg-muted/40 p-3 text-sm space-y-1">
              <p className="font-medium break-words">{line.productName}</p>
              <p className="text-xs text-muted-foreground">{DOC[line.docType] ?? line.docType}{line.folio ? ` N° ${line.folio}` : ""} · {formatDateTime(line.soldAt)}</p>
              <WarrantyBadge line={line} />
            </div>
          ) : (
            <div className="space-y-2">
              <label className="text-sm font-medium">Producto</label>
              {variant ? (
                <div className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm">
                  <span className="break-words">{productLabel(variant)}{variant.product.warrantyMonths ? ` · garantía ${variant.product.warrantyMonths} meses` : ""}</span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setVariant(null)}>Cambiar</Button>
                </div>
              ) : (
                <>
                  <ProductPicker variants={variants.data ?? []} onPick={(v) => setVariant(v)} placeholder="Busca el producto del catálogo" />
                  <Input value={productName} onChange={(e) => setProductName(e.target.value)} placeholder="…o escribe qué producto es" aria-label="Producto (texto libre)" maxLength={160} />
                </>
              )}
              <div className="space-y-1">
                <label htmlFor="claim-purchase" className="text-sm font-medium">Fecha de compra (si la sabe)</label>
                <Input id="claim-purchase" type="date" value={purchaseDate} max={localDay()} onChange={(e) => setPurchaseDate(e.target.value)} />
              </div>
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="claim-serial" className="text-sm font-medium">N° de serie o IMEI</label>
            {freeSerials.length > 1 ? (
              <select id="claim-serial" className={cn(selectClass, "w-full font-mono")} value={serial} onChange={(e) => setSerial(e.target.value)}>
                {freeSerials.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            ) : freeSerials.length === 1 ? (
              <p id="claim-serial" className="font-mono text-sm">{freeSerials[0]}</p>
            ) : (
              <Input id="claim-serial" value={serial} onChange={(e) => setSerial(e.target.value)} className="font-mono uppercase" placeholder="Opcional" maxLength={64} autoComplete="off" />
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <label htmlFor="claim-customer" className="text-sm font-medium">Cliente</label>
              <Input id="claim-customer" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Nombre" maxLength={120} required />
            </div>
            <div className="space-y-1">
              <label htmlFor="claim-phone" className="text-sm font-medium">Teléfono</label>
              <Input id="claim-phone" type="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="+56 9 1234 5678" maxLength={30} />
            </div>
            <div className="space-y-1">
              <label htmlFor="claim-rut" className="text-sm font-medium">RUT</label>
              <Input id="claim-rut" value={customerRut} onChange={(e) => setCustomerRut(e.target.value)} placeholder="Opcional" maxLength={15} />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="claim-problem" className="text-sm font-medium">Falla que declara el cliente</label>
            <Textarea id="claim-problem" rows={3} value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="Ej.: no carga, se apaga solo, pantalla con rayas" maxLength={1000} required />
          </div>
          <div className="space-y-1">
            <label htmlFor="claim-acc" className="text-sm font-medium">Qué deja junto al producto</label>
            <Input id="claim-acc" value={accessories} onChange={(e) => setAccessories(e.target.value)} placeholder="Ej.: cargador, caja, funda" maxLength={300} />
          </div>
        </form>
        <DialogFooter className="gap-2 sm:gap-0">
          {missing && <p className="mr-auto self-center text-xs text-muted-foreground">{missing}</p>}
          <Button variant="outline" onClick={onClose}>Volver</Button>
          <Button type="submit" form="claim-form" disabled={!!missing || create.isPending}>{create.isPending ? "Guardando…" : "Recibir"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ClaimDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const qc = useQueryClient();
  const claim = useQuery({ queryKey: ["warranty-claim", id], queryFn: () => apiClient.getWarrantyClaim(id) });
  const [step, setStep] = useState<WarrantyClaimStatus | null>(null);
  const [note, setNote] = useState("");
  const [resolution, setResolution] = useState<WarrantyResolution | "">("");
  const [resolutionNotes, setResolutionNotes] = useState("");
  const c = claim.data;
  const change = useMutation({
    mutationFn: () => apiClient.updateWarrantyClaimStatus(id, {
      status: step!, note: note.trim() || undefined,
      ...(step === "READY" ? { resolution: resolution as WarrantyResolution, resolutionNotes: resolutionNotes.trim() || undefined } : {}),
    }),
    onSuccess: async (updated) => {
      qc.setQueryData(["warranty-claim", id], updated);
      toast.success(`Reclamo N° ${updated.number}: ${CLAIM_STATUS[updated.status].label.toLowerCase()}`);
      setStep(null); setNote(""); setResolution(""); setResolutionNotes("");
      await onChanged();
    },
    onError: (e) => toast.error(errorMessage(e, "No se pudo cambiar el estado")),
  });
  const wa = useMemo(() => (c && c.status === "READY" ? whatsappLink(c.customerPhone, readyMessage(c)) : null), [c]);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{c ? `Reclamo N° ${c.number}` : "Reclamo"}</DialogTitle>
          <DialogDescription>{c ? `${c.branchName} · recibido el ${formatDateTime(c.createdAt)} por ${c.createdByName}` : "Cargando…"}</DialogDescription>
        </DialogHeader>
        {claim.isError && <p role="alert" className="text-destructive">{errorMessage(claim.error, "No se pudo cargar")}</p>}
        {c && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={c.status} />
              {c.inWarranty ? <span className="text-emerald-700 dark:text-emerald-400 text-xs font-medium">En garantía al recibirlo</span>
                : c.warrantyUntil ? <span className="text-destructive text-xs font-medium">Fuera de garantía (venció el {dmy(c.warrantyUntil)})</span>
                : <span className="text-muted-foreground text-xs">Sin datos de garantía</span>}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">Producto</dt><dd className="break-words">{c.productName}</dd>
              {c.serialNumber && <><dt className="text-muted-foreground">N° serie</dt><dd className="font-mono break-all">{c.serialNumber}</dd></>}
              <dt className="text-muted-foreground">Cliente</dt><dd className="break-words">{c.customerName}{c.customerRut ? ` · ${c.customerRut}` : ""}</dd>
              {c.customerPhone && <><dt className="text-muted-foreground">Teléfono</dt><dd>{c.customerPhone}</dd></>}
              {c.purchaseDate && <><dt className="text-muted-foreground">Compra</dt><dd>{dmy(c.purchaseDate)}{c.folio ? ` · ${DOC[c.docType ?? ""] ?? "Venta"} N° ${c.folio}` : ""}</dd></>}
              {c.warrantyUntil && <><dt className="text-muted-foreground">Garantía hasta</dt><dd>{dmy(c.warrantyUntil)}</dd></>}
              <dt className="text-muted-foreground">Falla</dt><dd className="break-words whitespace-pre-wrap">{c.problem}</dd>
              {c.accessories && <><dt className="text-muted-foreground">Dejó</dt><dd className="break-words">{c.accessories}</dd></>}
              {c.resolution && <><dt className="text-muted-foreground">Resolución</dt><dd className="break-words">{RESOLUTION_LABEL[c.resolution]}{c.resolutionNotes ? ` · ${c.resolutionNotes}` : ""}</dd></>}
            </dl>

            {!!c.events?.length && (
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">Historial</p>
                <ol className="space-y-1 border-l pl-3">
                  {c.events.map((e) => (
                    <li key={e.id}>
                      <span className="font-medium">{CLAIM_STATUS[e.status].label}</span>
                      <span className="text-xs text-muted-foreground"> · {formatDateTime(e.createdAt)} · {e.createdByName}</span>
                      {e.note && <p className="text-xs break-words">{e.note}</p>}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {step ? (
              <form className="space-y-2 rounded-md border p-3" onSubmit={(e) => { e.preventDefault(); change.mutate(); }}>
                <p className="font-medium">{NEXT_STEPS[c.status].find((s) => s.status === step)?.label}</p>
                {step === "READY" && (
                  <>
                    <label htmlFor="claim-resolution" className="text-xs font-medium">¿Cómo se resolvió?</label>
                    <select id="claim-resolution" className={cn(selectClass, "w-full")} value={resolution} onChange={(e) => setResolution(e.target.value as WarrantyResolution)} required>
                      <option value="">Elige…</option>
                      {(Object.keys(RESOLUTION_LABEL) as WarrantyResolution[]).map((r) => <option key={r} value={r}>{RESOLUTION_LABEL[r]}</option>)}
                    </select>
                    <Input value={resolutionNotes} onChange={(e) => setResolutionNotes(e.target.value)} placeholder="Detalle (opcional): qué se reparó, N° de serie del equipo nuevo…" maxLength={500} aria-label="Detalle de la resolución" />
                  </>
                )}
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={step === "IN_REPAIR" ? "Ej.: enviado al servicio técnico del proveedor" : "Nota (opcional)"} maxLength={500} aria-label="Nota" />
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setStep(null)}>Volver</Button>
                  <Button type="submit" disabled={change.isPending || (step === "READY" && !resolution)} variant={step === "CANCELLED" ? "destructive" : "default"}>
                    {change.isPending ? "Guardando…" : "Confirmar"}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2">
                {NEXT_STEPS[c.status].map((s) => (
                  <Button key={s.status} size="sm" variant={s.status === "CANCELLED" ? "outline" : s === NEXT_STEPS[c.status][0] ? "default" : "outline"} onClick={() => setStep(s.status)}>{s.label}</Button>
                ))}
                {wa && <Button asChild size="sm" variant="outline"><a href={wa} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" aria-hidden="true" />Avisar por WhatsApp</a></Button>}
                <Button asChild size="sm" variant="ghost"><Link to={`/garantia/${c.id}/imprimir`}><Printer className="h-4 w-4" aria-hidden="true" />Imprimir orden</Link></Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
