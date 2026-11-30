import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Minus, Plus, Printer, Tags, Trash2 } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { VariantWithProduct } from "@/types";
import { branchPriceListId } from "@/utils/prices";
import { formatCurrency } from "@/utils/format";
import { LABEL_LAYOUTS, LABEL_QUEUE_KEY, saveJob, type LabelLayout } from "@/utils/labels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Filter, localDay, selectClass } from "@/components/ui/data-tools";
import ProductPicker, { productLabel } from "@/components/ProductPicker";

type Item = { variantId: string; copies: number };
const MAX_COPIES = 500;

function readQueue(): Item[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(LABEL_QUEUE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((i) => typeof i?.variantId === "string" && Number.isFinite(i?.copies)) : [];
  } catch { return []; }
}

/** Arma una lista de etiquetas (buscando, por categoría o por precios cambiados) y la manda a imprimir. */
export default function LabelsPage() {
  const { selectedBranch } = useApp();
  const navigate = useNavigate();
  const branchId = selectedBranch?.id;
  const variants = useQuery({ queryKey: ["variants-assortment", branchId], queryFn: () => apiClient.getVariants(branchId!, { assortment: true }), enabled: !!branchId });
  const prices = useQuery({ queryKey: ["variant-prices"], queryFn: () => apiClient.getVariantPrices() });
  const lists = useQuery({ queryKey: ["price-lists"], queryFn: () => apiClient.getPriceLists() });
  const categories = useQuery({ queryKey: ["categories"], queryFn: () => apiClient.getProductCategories() });
  const [items, setItems] = useState<Item[]>(readQueue);
  const [layout, setLayout] = useState<LabelLayout>("a4-24");
  const [showBarcode, setShowBarcode] = useState(true);
  const [startAt, setStartAt] = useState("1");
  const [categoryId, setCategoryId] = useState("");
  const [since, setSince] = useState(() => localDay(new Date(Date.now() - 7 * 86_400_000)));

  useEffect(() => { try { localStorage.setItem(LABEL_QUEUE_KEY, JSON.stringify(items)); } catch { /* sin almacenamiento */ } }, [items]);

  const listId = branchPriceListId(selectedBranch, lists.data ?? []);
  const listName = lists.data?.find((l) => l.id === listId)?.name ?? "";
  const priceOf = useMemo(() => {
    const map = new Map<string, { price: number; changedAt?: string }>();
    for (const p of prices.data ?? []) if (p.priceListId === listId) map.set(p.variantId, { price: p.price, changedAt: p.changedAt });
    return map;
  }, [prices.data, listId]);
  const byId = useMemo(() => new Map((variants.data ?? []).map((v) => [v.id, v])), [variants.data]);
  const active = useMemo(() => (variants.data ?? []).filter((v) => v.isActive !== false && v.product?.isActive !== false), [variants.data]);

  const add = (list: VariantWithProduct[], copies = 1) => {
    if (!list.length) return toast.info("No hay productos que agregar con ese filtro");
    setItems((prev) => {
      const next = [...prev];
      for (const v of list) {
        const found = next.find((i) => i.variantId === v.id);
        if (found) found.copies = Math.min(MAX_COPIES, found.copies + copies);
        else next.push({ variantId: v.id, copies });
      }
      return next.map((i) => ({ ...i }));
    });
    if (list.length > 1) toast.success(`${list.length} productos agregados`);
  };
  const setCopies = (id: string, copies: number) =>
    setItems((prev) => prev.map((i) => (i.variantId === id ? { ...i, copies: Math.max(1, Math.min(MAX_COPIES, Math.round(copies) || 1)) } : i)));

  const rows = items.map((i) => ({ ...i, variant: byId.get(i.variantId), price: priceOf.get(i.variantId)?.price }));
  const printable = rows.filter((r) => r.variant && r.price != null);
  const total = printable.reduce((n, r) => n + r.copies, 0);
  const missing = rows.filter((r) => r.variant && r.price == null).length;
  const skipped = layout === "roll-50x30" ? 0 : Math.max(0, Math.min(LABEL_LAYOUTS[layout].perPage - 1, (Number(startAt) || 1) - 1));
  const pages = Math.ceil((total + skipped) / LABEL_LAYOUTS[layout].perPage);

  const print = () => {
    const labels = printable.flatMap((r) => {
      const v = r.variant!;
      const label = {
        name: v.product?.name ?? v.name, variant: v.name && v.name !== "Única" ? v.name : undefined, price: r.price!,
        code: showBarcode ? (v.barcode || v.sku) : undefined, unit: v.unit && v.unit !== "UN" ? v.unit : undefined,
      };
      return Array.from({ length: r.copies }, () => label);
    });
    const skip = layout === "roll-50x30" ? 0 : Math.max(0, Math.min(LABEL_LAYOUTS[layout].perPage - 1, (Number(startAt) || 1) - 1));
    if (!saveJob({ layout, showBarcode, labels, skip, createdAt: new Date().toISOString() })) return toast.error("El navegador no dejó guardar la lista para imprimir");
    navigate("/etiquetas/imprimir");
  };

  if (!selectedBranch) return <p className="p-8 text-muted-foreground">Selecciona una sucursal.</p>;
  const loading = variants.isPending || prices.isPending || lists.isPending;

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5 max-w-4xl">
      <header>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Tags className="h-6 w-6" aria-hidden="true" />Etiquetas de precio</h1>
        <p className="text-muted-foreground">{selectedBranch.name} · precios de la lista {listName || "…"}</p>
      </header>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Agregar productos</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <ProductPicker variants={active} onPick={(v, n) => add([v], Math.max(1, Math.round(n)))} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex gap-2 items-end">
              <Filter label="Toda una categoría">
                <select className={selectClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">Elige…</option>
                  {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Filter>
              <Button variant="outline" disabled={!categoryId} onClick={() => add(active.filter((v) => v.product?.category === categoryId && priceOf.has(v.id)))}>Agregar</Button>
            </div>
            <div className="flex gap-2 items-end">
              <Filter label="Precios cambiados desde">
                <Input type="date" value={since} max={localDay()} onChange={(e) => setSince(e.target.value)} />
              </Filter>
              <Button variant="outline" disabled={!since} onClick={() => {
                const from = new Date(`${since}T00:00:00`).getTime();
                add(active.filter((v) => { const p = priceOf.get(v.id); return p?.changedAt && Date.parse(p.changedAt) >= from; }));
              }}>Agregar</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3 flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Para imprimir ({rows.length})</CardTitle>
          {rows.length > 0 && <Button variant="ghost" size="sm" onClick={() => setItems([])}>Vaciar</Button>}
        </CardHeader>
        <CardContent className="space-y-4">
          {loading && <p role="status" className="text-sm text-muted-foreground">Cargando productos…</p>}
          {!loading && rows.length === 0 && <p className="text-sm text-muted-foreground">Busca o escanea productos, o agrega una categoría completa o los precios que cambiaron.</p>}
          {rows.length > 0 && (
            <ul className="divide-y rounded-md border">
              {rows.map((r) => (
                <li key={r.variantId} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{r.variant ? productLabel(r.variant) : "Producto no disponible en este local"}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {r.price != null ? formatCurrency(r.price) : <span className="text-destructive">Sin precio en {listName || "la lista"}: no se imprime</span>}
                      {r.variant && <> · <span className="font-mono">{r.variant.barcode || r.variant.sku}</span></>}
                    </p>
                  </div>
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="Una copia menos" onClick={() => setCopies(r.variantId, r.copies - 1)}><Minus className="h-4 w-4" aria-hidden="true" /></Button>
                  <Input aria-label="Copias" inputMode="numeric" className="w-16 h-9 text-center tabular-nums" value={r.copies} onChange={(e) => setCopies(r.variantId, Number(e.target.value))} />
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="Una copia más" onClick={() => setCopies(r.variantId, r.copies + 1)}><Plus className="h-4 w-4" aria-hidden="true" /></Button>
                  <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label="Quitar" onClick={() => setItems((p) => p.filter((i) => i.variantId !== r.variantId))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                </li>
              ))}
            </ul>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="lbl-layout">Tamaño</Label>
              <select id="lbl-layout" className={selectClass} value={layout} onChange={(e) => setLayout(e.target.value as LabelLayout)}>
                {(Object.keys(LABEL_LAYOUTS) as LabelLayout[]).map((k) => <option key={k} value={k}>{LABEL_LAYOUTS[k].name}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">{LABEL_LAYOUTS[layout].hint}</p>
            </div>
            {layout !== "roll-50x30" && (
              <div className="space-y-1">
                <Label htmlFor="lbl-start">Empezar en la etiqueta N°</Label>
                <Input id="lbl-start" inputMode="numeric" className="w-24" value={startAt} onChange={(e) => setStartAt(e.target.value.replace(/\D/g, "").slice(0, 2))} />
                <p className="text-xs text-muted-foreground">Para usar una hoja a medias: cuenta de izquierda a derecha, fila por fila.</p>
              </div>
            )}
            <label className="flex items-start gap-2 text-sm sm:pt-7">
              <Checkbox checked={showBarcode} onCheckedChange={(v) => setShowBarcode(v === true)} className="mt-0.5" />
              <span>Código de barras (el del producto o, si no tiene, su SKU; el POS lo lee igual)</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={print} disabled={!total}><Printer className="h-4 w-4 mr-1" aria-hidden="true" />Imprimir {total} etiquetas</Button>
            {total > 0 && layout !== "roll-50x30" && <span className="text-sm text-muted-foreground">{pages} {pages === 1 ? "hoja" : "hojas"} A4</span>}
            {missing > 0 && <span className="text-sm text-destructive">{missing} sin precio no se imprimen</span>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
