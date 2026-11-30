import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Copy, FileText, MessageCircle, Printer, ShoppingCart, Trash2 } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { CartLine, QuoteInput, VariantWithProduct } from "@/types";
import { formatCurrency } from "@/utils/format";
import { branchPriceListId } from "@/utils/prices";
import { recalculateCart } from "@/utils/wholesale";
import { parsePesos } from "@/utils/expenses";
import { addDays, fmtDay, quoteStatus, quoteText, sendQuoteToPos, whatsappUrl } from "@/utils/quotes";
import ProductPicker, { productLabel } from "@/components/ProductPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { localDay } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

type DraftLine = { variant: VariantWithProduct; quantity: string; discount: string };
const qtyFmt = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
const parseQty = (v: string) => Number(v.replace(",", "."));
const customerOption = (c: { name: string; rut: string }) => `${c.name} · ${c.rut}`;

/** Crear, editar, imprimir, mandar y cargar en la caja una cotización. */
export default function QuoteEditorPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const fromId = params.get("desde");
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { selectedBranch, branches, auth } = useApp();
  const sourceId = id ?? fromId ?? undefined;
  const quote = useQuery({ queryKey: ["quote", sourceId], queryFn: () => apiClient.getQuote(sourceId!), enabled: !!sourceId });
  const q = id ? quote.data : undefined;
  const branchId = id ? quote.data?.branchId : selectedBranch?.id;
  const editable = !id || q?.status === "OPEN";

  const variants = useQuery({ queryKey: ["variants-assortment", branchId], queryFn: () => apiClient.getVariants(branchId!, { assortment: true }), enabled: !!branchId });
  const prices = useQuery({ queryKey: ["variant-prices"], queryFn: () => apiClient.getVariantPrices() });
  const lists = useQuery({ queryKey: ["price-lists"], queryFn: () => apiClient.getPriceLists() });
  const tiers = useQuery({ queryKey: ["wholesale-tiers"], queryFn: () => apiClient.getWholesaleTiers() });
  const stock = useQuery({ queryKey: ["stock", branchId], queryFn: () => apiClient.getStock(branchId!), enabled: !!branchId });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => apiClient.getCustomers() });
  const settings = useQuery({ queryKey: ["pos-settings"], queryFn: () => apiClient.getPosSettings() });

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [customerText, setCustomerText] = useState("");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [contact, setContact] = useState("");
  const [validUntil, setValidUntil] = useState(() => addDays(localDay(), 15));
  const [notes, setNotes] = useState("");
  const [loadedFrom, setLoadedFrom] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);

  const branch = branches.find((b) => b.id === branchId);
  const listId = lists.data ? branchPriceListId(branch, lists.data) : undefined;
  const priceMap = useMemo(() => new Map((prices.data ?? []).filter((p) => p.priceListId === listId).map((p) => [p.variantId, p.price])), [prices.data, listId]);
  const sellable = useMemo(() => (variants.data ?? []).filter((v) => priceMap.has(v.id)), [variants.data, priceMap]);
  const stockMap = useMemo(() => new Map((stock.data ?? []).map((s) => [s.variantId, s.quantity])), [stock.data]);
  const cashierCap = auth.user?.role === "CASHIER" ? settings.data?.maxCashierDiscountPct ?? 0 : null;

  // Al abrir una cotización (o duplicarla) se llena el formulario una vez.
  useEffect(() => {
    const src = quote.data;
    if (!src || !variants.data || loadedFrom === src.id) return;
    const gone: string[] = [];
    const draft: DraftLine[] = [];
    for (const l of src.lines) {
      const v = variants.data.find((x) => x.id === l.variantId);
      if (v) draft.push({ variant: v, quantity: String(l.quantity), discount: l.discountAmount ? l.discountAmount.toLocaleString("es-CL") : "" });
      else gone.push(l.description);
    }
    setLines(draft);
    setMissing(gone);
    setCustomerId(src.customerId ?? null);
    setCustomerText(src.customerId && src.customerRut ? customerOption({ name: src.customerName, rut: src.customerRut }) : src.customerName);
    setContact(src.customerContact ?? "");
    setNotes(src.notes ?? "");
    setValidUntil(id ? src.validUntil : addDays(localDay(), 15));
    setSavedSnapshot(null);
    setLoadedFrom(src.id);
  }, [quote.data, variants.data, loadedFrom, id]);

  const computed = useMemo(() => {
    const cartLines: CartLine[] = lines.map((l, i) => {
      const quantity = parseQty(l.quantity) || 0;
      const basePrice = priceMap.get(l.variant.id) ?? 0;
      return { id: String(i), variantId: l.variant.id, variantGroupId: l.variant.variantGroupId, variant: l.variant, quantity, basePrice, unitPrice: basePrice, priceSource: "NORMAL", subtotal: basePrice * quantity };
    });
    const cart = recalculateCart(cartLines, tiers.data ?? []);
    return cart.lines.map((cl, i) => {
      const gross = Math.round(cl.unitPrice * cl.quantity);
      const discount = lines[i]!.discount.trim() ? parsePesos(lines[i]!.discount) : 0;
      const capLimit = cashierCap == null ? Infinity : Math.ceil((gross * cashierCap) / 100);
      const error = !(cl.quantity > 0) ? "Cantidad no válida"
        : !Number.isFinite(discount) || discount < 0 ? "Descuento no válido"
        : discount > gross ? "El descuento es mayor que el precio"
        : discount > capLimit ? `Tu tope es ${cashierCap}% (${formatCurrency(capLimit)})` : "";
      return { unitPrice: cl.unitPrice, wholesale: cl.priceSource === "WHOLESALE", gross, discount: Number.isFinite(discount) ? discount : 0, subtotal: gross - (Number.isFinite(discount) ? discount : 0), error };
    });
  }, [lines, priceMap, tiers.data, cashierCap]);

  const total = computed.reduce((s, c) => s + c.subtotal, 0);
  const discountTotal = computed.reduce((s, c) => s + c.discount, 0);
  const net = Math.round(total / 1.19);
  const input: QuoteInput | null = branchId ? {
    branchId, customerId, customerName: customerId ? undefined : customerText.trim() || undefined, customerContact: contact.trim() || undefined,
    validUntil, notes: notes.trim() || undefined,
    lines: lines.map((l, i) => ({ variantId: l.variant.id, quantity: parseQty(l.quantity), discountAmount: computed[i]?.discount ?? 0 })),
  } : null;
  const snapshot = JSON.stringify(input);
  // Recién cargada, la foto guardada es lo que se ve.
  useEffect(() => { if (id && loadedFrom === id && savedSnapshot === null) setSavedSnapshot(snapshot); }, [id, loadedFrom, savedSnapshot, snapshot]);
  const dirty = !id || (savedSnapshot !== null && snapshot !== savedSnapshot);

  if (!branchId) return <p className="p-8 text-muted-foreground">{id && quote.isPending ? "Cargando cotización…" : "Selecciona una sucursal."}</p>;
  if (quote.isError) return <p role="alert" className="p-8 text-destructive">{quote.error.message}</p>;

  const addVariant = (v: VariantWithProduct, n = 1) => setLines((prev) => {
    const at = prev.findIndex((l) => l.variant.id === v.id);
    if (at >= 0) return prev.map((l, i) => (i === at ? { ...l, quantity: String((parseQty(l.quantity) || 0) + n) } : l));
    return [...prev, { variant: v, quantity: String(n), discount: "" }];
  });
  const setLine = (i: number, patch: Partial<DraftLine>) => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const onCustomer = (text: string) => {
    setCustomerText(text);
    const match = (customers.data ?? []).find((c) => customerOption(c) === text);
    setCustomerId(match?.id ?? null);
    if (match && !contact.trim()) setContact(match.phone ?? match.email ?? "");
  };

  const save = async () => {
    if (!input) return;
    if (!lines.length) return toast.error("Agrega al menos un producto");
    const bad = computed.findIndex((c) => c.error);
    if (bad >= 0) return toast.error(`${productLabel(lines[bad]!.variant)}: ${computed[bad]!.error}`);
    if (validUntil < localDay()) return toast.error("La fecha de validez ya pasó");
    setBusy(true);
    try {
      const res = id ? await apiClient.updateQuote(id, input) : await apiClient.createQuote(input);
      await qc.invalidateQueries({ queryKey: ["quotes"] });
      if (id) {
        await qc.invalidateQueries({ queryKey: ["quote", id] });
        setSavedSnapshot(snapshot);
        toast.success("Cambios guardados");
      } else {
        toast.success(`Cotización N° ${res.number} guardada`);
        navigate(`/cotizaciones/${res.id}`, { replace: true });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo guardar la cotización");
    } finally {
      setBusy(false);
    }
  };

  const toPos = () => {
    if (!q) return;
    if (!sendQuoteToPos(q)) return toast.error("No se pudo pasar la cotización a la caja en este navegador");
    navigate("/pos");
  };
  const cancel = async () => {
    if (!id) return;
    setBusy(true);
    try {
      await apiClient.cancelQuote(id);
      await Promise.all([qc.invalidateQueries({ queryKey: ["quote", id] }), qc.invalidateQueries({ queryKey: ["quotes"] })]);
      toast.success("Cotización anulada");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo anular");
    } finally {
      setBusy(false);
      setCancelling(false);
    }
  };
  const share = async () => {
    if (!q) return;
    const text = quoteText(q);
    try {
      if (navigator.share) { await navigator.share({ title: `Cotización N° ${q.number}`, text }); return; }
      await navigator.clipboard.writeText(text);
      toast.success("Cotización copiada. Pégala en un correo o mensaje.");
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") toast.error("No se pudo compartir");
    }
  };

  const st = q ? quoteStatus(q) : null;
  const loadingData = variants.isPending || prices.isPending || lists.isPending || (!!sourceId && quote.isPending);

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header className="space-y-1">
        <Link to="/cotizaciones" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Cotizaciones</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold flex items-center gap-2"><FileText className="h-6 w-6" aria-hidden="true" />{q ? `Cotización N° ${q.number}` : "Nueva cotización"}</h1>
          {st && <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", st.tone)}>{st.label}</span>}
        </div>
        <p className="text-muted-foreground">{branch?.name ?? q?.branchName}{q ? ` · ${q.createdByName}` : ""}{fromId && !id ? " · copia de otra cotización" : ""}</p>
      </header>

      {q && (
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" disabled={dirty}><Link to={`/cotizacion/${q.id}/imprimir`} aria-disabled={dirty} onClick={(e) => dirty && e.preventDefault()}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir o PDF</Link></Button>
          <Button asChild variant="outline"><a href={whatsappUrl(quoteText(q), q.customerContact ?? q.customerPhone)} target="_blank" rel="noopener noreferrer" onClick={(e) => dirty && e.preventDefault()} aria-disabled={dirty}><MessageCircle className="h-4 w-4 mr-1" aria-hidden="true" />WhatsApp</a></Button>
          <Button variant="outline" onClick={share} disabled={dirty}><Copy className="h-4 w-4 mr-1" aria-hidden="true" />Copiar texto</Button>
          {q.status === "OPEN" && <Button onClick={toPos} disabled={dirty}><ShoppingCart className="h-4 w-4 mr-1" aria-hidden="true" />Cargar en la caja</Button>}
          <Button asChild variant="ghost"><Link to={`/cotizaciones/nueva?desde=${q.id}`}>Duplicar</Link></Button>
          {q.status === "OPEN" && <Button variant="ghost" className="text-destructive" onClick={() => setCancelling(true)}>Anular</Button>}
        </div>
      )}
      {q && dirty && <p className="text-sm text-amber-700 dark:text-amber-400">Hay cambios sin guardar: guárdalos para imprimir, mandar o cargar en la caja.</p>}
      {q?.status === "SOLD" && <p className="text-sm">Vendida el {q.soldAt ? new Date(q.soldAt).toLocaleString("es-CL") : ""}. {q.salesDocumentId && <Link className="underline" to={`/comprobante/${q.salesDocumentId}`}>Ver comprobante</Link>}</p>}
      {q?.expired && q.status === "OPEN" && <p className="text-sm text-amber-700 dark:text-amber-400">Venció el {fmtDay(q.validUntil)}. Si la cargas en la caja se cobran los precios de hoy.</p>}
      {missing.length > 0 && <p role="alert" className="text-sm text-destructive">Ya no se venden en este local: {missing.join(", ")}.</p>}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader className="pb-3"><CardTitle className="text-base">Cliente y validez</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="qt-customer">Cliente</Label>
              <Input id="qt-customer" list="qt-customers" value={customerText} onChange={(e) => onCustomer(e.target.value)} disabled={!editable} placeholder="Nombre o elige un cliente registrado" autoComplete="off" />
              <datalist id="qt-customers">{(customers.data ?? []).map((c) => <option key={c.id} value={customerOption(c)} />)}</datalist>
              <p className="text-xs text-muted-foreground">{customerId ? "Cliente registrado" : "Puedes escribir solo el nombre"}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="qt-contact">Teléfono o correo</Label>
              <Input id="qt-contact" value={contact} onChange={(e) => setContact(e.target.value)} disabled={!editable} placeholder="+56 9 1234 5678" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="qt-valid">Válida hasta</Label>
              <Input id="qt-valid" type="date" className="min-w-0" min={localDay()} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} disabled={!editable} />
              {editable && (
                <div className="flex gap-1.5 pt-1">
                  {[7, 15, 30].map((d) => <Button key={d} type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setValidUntil(addDays(localDay(), d))}>{d} días</Button>)}
                </div>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="qt-notes">Notas para el cliente</Label>
              <textarea id="qt-notes" rows={3} maxLength={1000} className="w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-60" value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!editable} placeholder="Garantía, plazo de entrega, instalación…" />
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-3"><CardTitle className="text-base">Productos</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {editable && (loadingData ? <p role="status" className="text-sm text-muted-foreground">Cargando productos…</p> : (
              <ProductPicker variants={sellable} stock={stockMap} onPick={(v, n) => addVariant(v, n)} placeholder="Escanea o busca un producto para agregar" />
            ))}
            <div className="md:border md:rounded-lg md:overflow-x-auto">
              <table className="table-cards w-full text-sm">
                <thead className="bg-muted"><tr>{["Producto", "Cantidad", "Precio", "Descuento", "Total", ""].map((h, i) => <th key={i} className={cn("p-2.5", i >= 1 && i <= 4 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
                <tbody>
                  {lines.map((l, i) => {
                    const c = computed[i]!;
                    const inStock = stockMap.get(l.variant.id) ?? 0;
                    return (
                      <tr key={l.variant.id} className="border-t align-top">
                        <td data-label="Producto" className="p-2.5 text-left">
                          <div className="min-w-0">
                            <span className="font-medium break-words">{productLabel(l.variant)}</span>
                            <span className="block text-xs text-muted-foreground">{l.variant.sku} · stock {qtyFmt.format(inStock)}{(parseQty(l.quantity) || 0) > inStock ? " (no alcanza)" : ""}</span>
                            {c.error && <span className="block text-xs text-destructive">{c.error}</span>}
                          </div>
                        </td>
                        <td data-label="Cantidad" className="p-2.5 text-right">
                          <Input aria-label={`Cantidad de ${productLabel(l.variant)}`} inputMode="decimal" className="h-9 w-20 ml-auto text-right tabular-nums" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} disabled={!editable} />
                        </td>
                        <td data-label="Precio" className="p-2.5 text-right tabular-nums">
                          <div><span>{formatCurrency(c.unitPrice)}</span>{c.wholesale && <span className="block text-xs text-emerald-700 dark:text-emerald-400">mayorista</span>}</div>
                        </td>
                        <td data-label="Descuento" className="p-2.5 text-right">
                          <Input aria-label={`Descuento de ${productLabel(l.variant)}`} inputMode="numeric" className="h-9 w-24 ml-auto text-right tabular-nums" placeholder="$0" value={l.discount} onChange={(e) => setLine(i, { discount: e.target.value })} disabled={!editable} />
                        </td>
                        <td data-label="Total" className="p-2.5 text-right tabular-nums font-medium">{formatCurrency(c.subtotal)}</td>
                        <td data-label="" className="p-2.5 text-right">
                          {editable && <Button size="icon" variant="ghost" aria-label={`Quitar ${productLabel(l.variant)}`} onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>}
                        </td>
                      </tr>
                    );
                  })}
                  {!lines.length && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{editable ? "Busca o escanea productos para agregarlos." : "Sin productos."}</td></tr>}
                </tbody>
              </table>
            </div>
            <dl className="ml-auto max-w-xs space-y-1 text-sm">
              {discountTotal > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Descuentos</dt><dd className="tabular-nums">−{formatCurrency(discountTotal)}</dd></div>}
              <div className="flex justify-between"><dt className="text-muted-foreground">Neto</dt><dd className="tabular-nums">{formatCurrency(net)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">IVA 19%</dt><dd className="tabular-nums">{formatCurrency(total - net)}</dd></div>
              <div className="flex justify-between text-lg font-semibold"><dt>Total</dt><dd className="tabular-nums" data-testid="quote-total">{formatCurrency(total)}</dd></div>
            </dl>
            {editable && (
              <div className="flex justify-end">
                <Button onClick={save} disabled={busy || !lines.length || (!!id && !dirty)}>{busy ? "Guardando…" : id ? "Guardar cambios" : "Guardar cotización"}</Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={cancelling} onOpenChange={(o) => !o && !busy && setCancelling(false)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>¿Anular la cotización N° {q?.number}?</DialogTitle>
            <DialogDescription>Queda en el listado como anulada y ya no se puede cargar en la caja.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setCancelling(false)} disabled={busy}>Volver</Button>
            <Button variant="destructive" onClick={cancel} disabled={busy}>{busy ? "Anulando…" : "Anular"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
