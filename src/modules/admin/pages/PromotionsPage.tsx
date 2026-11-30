import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { BadgePercent, X } from "lucide-react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import type { Promotion, PromotionInput, PromotionType, VariantWithProduct } from "@/types";
import { formatCurrency } from "@/utils/format";
import { describePromotion } from "@/utils/promotions";
import { addDays, fmtDay } from "@/utils/quotes";
import ProductPicker, { productLabel } from "@/components/ProductPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Filter, localDay, selectClass } from "@/components/ui/data-tools";
import { cn } from "@/lib/utils";

type Show = "current" | "ACTIVE" | "SCHEDULED" | "ENDED" | "PAUSED" | "all";
const SHOW: Record<Show, string> = { current: "Vigentes y programadas", ACTIVE: "Vigentes", SCHEDULED: "Programadas", ENDED: "Terminadas", PAUSED: "Pausadas", all: "Todas" };
const STATUS: Record<Promotion["status"], { label: string; tone: string }> = {
  ACTIVE: { label: "Vigente", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" },
  SCHEDULED: { label: "Programada", tone: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" },
  ENDED: { label: "Terminada", tone: "bg-muted text-muted-foreground" },
  PAUSED: { label: "Pausada", tone: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
};
const TYPES: Record<PromotionType, string> = {
  BUY_X_PAY_Y: "Lleve N, pague M (2x1, 3x2)",
  X_FOR_PRICE: "N unidades por un precio (3 por $1.000)",
  PERCENT_OFF: "% de descuento",
};
const errorMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
/** Promoción a medio armar que otra página manda en `location.state.promotionPreset` (p. ej. liquidar lo detenido). */
export interface PromotionPreset { name: string; type: PromotionType; percent?: number; variantIds: string[]; branchIds: string[]; days?: number }
const units = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });

/** Promociones automáticas de la caja (2x1, N por $X, % con fecha). */
export default function PromotionsPage() {
  const qc = useQueryClient();
  const [show, setShow] = useState<Show>("current");
  const [editing, setEditing] = useState<Promotion | "new" | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const [preset, setPreset] = useState<PromotionPreset | undefined>(() => (location.state as { promotionPreset?: PromotionPreset } | null)?.promotionPreset);
  useEffect(() => {
    if (!preset) return;
    setEditing("new");
    navigate(location.pathname, { replace: true, state: null }); // que recargar no la vuelva a abrir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [removing, setRemoving] = useState<Promotion | null>(null);
  const promos = useQuery({ queryKey: ["promotions"], queryFn: () => apiClient.getPromotions() });
  const rows = useMemo(() => (promos.data ?? []).filter((p) =>
    show === "all" || (show === "current" ? p.status === "ACTIVE" || p.status === "SCHEDULED" : p.status === show)), [promos.data, show]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["promotions"] });

  const toggle = async (p: Promotion) => {
    try {
      await apiClient.setPromotionActive(p.id, !p.isActive);
      toast.success(p.isActive ? "Promoción pausada" : "Promoción activada");
      await refresh();
    } catch (err) { toast.error(errorMessage(err, "No se pudo cambiar")); }
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><BadgePercent className="h-6 w-6" aria-hidden="true" />Promociones</h1>
          <p className="text-muted-foreground">Se aplican solas en la caja durante sus fechas. Cada producto entra en una sola promoción por venta.</p>
        </div>
        <Button onClick={() => setEditing("new")}>Nueva promoción</Button>
      </header>

      <Filter label="Mostrar">
        <select className={cn(selectClass, "w-56")} value={show} onChange={(e) => setShow(e.target.value as Show)}>
          {(Object.keys(SHOW) as Show[]).map((s) => <option key={s} value={s}>{SHOW[s]}</option>)}
        </select>
      </Filter>

      {promos.isError && <p role="alert" className="text-destructive">{promos.error.message}</p>}
      {promos.isPending && <p role="status" className="text-muted-foreground">Cargando…</p>}
      <div className="md:border md:rounded-lg md:overflow-x-auto">
        <table className="table-cards w-full text-sm">
          <thead className="bg-muted"><tr>{["Promoción", "Productos", "Fechas", "Vendido", "Estado", ""].map((h, i) => <th key={i} className={cn("p-3", i === 3 ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((p) => {
              const st = STATUS[p.status];
              const products = p.categoryId ? `Toda la categoría ${p.categoryName ?? ""}` : p.items.slice(0, 3).map((i) => i.name).join(", ") + (p.items.length > 3 ? ` y ${p.items.length - 3} más` : "");
              return (
                <tr key={p.id} className="border-t">
                  <td data-label="Promoción" className="p-3">
                    <div className="min-w-0">
                      <span className="font-medium break-words">{p.name}</span>
                      <span className="block text-xs font-semibold text-rose-700 dark:text-rose-300">{p.description}</span>
                    </div>
                  </td>
                  <td data-label="Productos" className="p-3">
                    <div className="min-w-0">
                      <span className="break-words">{products}</span>
                      <span className="block text-xs text-muted-foreground">{p.branchIds.length ? p.branchNames.join(", ") : "Todos los locales"}</span>
                    </div>
                  </td>
                  <td data-label="Fechas" className="p-3 whitespace-nowrap">{fmtDay(p.startsOn)} – {fmtDay(p.endsOn)}</td>
                  <td data-label="Vendido" className="p-3 text-right tabular-nums">
                    <div><span>{units.format(p.usage.units)} u.</span><span className="block text-xs text-muted-foreground">−{formatCurrency(p.usage.discount)}</span></div>
                  </td>
                  <td data-label="Estado" className="p-3"><span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-medium", st.tone)}>{st.label}</span></td>
                  <td data-label="" className="p-3 text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditing(p)}>Editar</Button>
                      <Button size="sm" variant="outline" onClick={() => toggle(p)}>{p.isActive ? "Pausar" : "Activar"}</Button>
                      {p.usage.lines === 0 && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setRemoving(p)}>Eliminar</Button>}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!promos.isPending && !rows.length && (
              <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">{show === "current" ? "No hay promociones vigentes ni programadas. Crea una con «Nueva promoción»." : "No hay promociones para mostrar."}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && <PromotionDialog promo={editing === "new" ? null : editing} preset={editing === "new" ? preset : undefined}
        onClose={() => { setEditing(null); setPreset(undefined); }} onDone={async () => { setEditing(null); setPreset(undefined); await refresh(); }} />}
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>¿Eliminar «{removing?.name}»?</DialogTitle>
            <DialogDescription>Nunca se usó en una venta, así que se puede borrar. Queda en la auditoría.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setRemoving(null)}>Volver</Button>
            <Button variant="destructive" onClick={async () => {
              if (!removing) return;
              try { await apiClient.deletePromotion(removing.id); toast.success("Promoción eliminada"); setRemoving(null); await refresh(); }
              catch (err) { toast.error(errorMessage(err, "No se pudo eliminar")); }
            }}>Eliminar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PromotionDialog({ promo, preset, onClose, onDone }: { promo: Promotion | null; preset?: PromotionPreset; onClose: () => void; onDone: () => void }) {
  const { auth, branches } = useApp();
  const isAdmin = auth.user?.role === "ADMIN";
  const variants = useQuery({ queryKey: ["variants-all"], queryFn: () => apiClient.getVariants() });
  const categories = useQuery({ queryKey: ["categories"], queryFn: () => apiClient.getProductCategories() });
  const [name, setName] = useState(promo?.name ?? preset?.name ?? "");
  const [type, setTypeState] = useState<PromotionType>(promo?.type ?? preset?.type ?? "BUY_X_PAY_Y");
  const [buyQty, setBuyQty] = useState(String(promo?.buyQty ?? 2));
  const [payQty, setPayQty] = useState(String(promo?.payQty ?? 1));
  const [bundlePrice, setBundlePrice] = useState(promo?.bundlePrice ? String(promo.bundlePrice) : "");
  const [percent, setPercent] = useState(promo?.percent ? String(promo.percent) : preset?.percent ? String(preset.percent) : "");
  const [scope, setScope] = useState<"products" | "category">(promo?.categoryId ? "category" : "products");
  const [categoryId, setCategoryId] = useState(promo?.categoryId ?? "");
  const [itemIds, setItemIds] = useState<string[]>(promo?.items.map((i) => i.variantId) ?? preset?.variantIds ?? []);
  const [allBranches, setAllBranches] = useState(isAdmin ? (promo ? promo.branchIds.length === 0 : !preset?.branchIds.length) : false);
  const [branchIds, setBranchIds] = useState<string[]>(promo?.branchIds ?? preset?.branchIds ?? []);
  const [startsOn, setStartsOn] = useState(promo?.startsOn ?? localDay());
  const [endsOn, setEndsOn] = useState(promo?.endsOn ?? addDays(localDay(), preset?.days ?? 7));
  const [isActive, setIsActive] = useState(promo?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  // Al pasar a "N por $X" un grupo de 3 es lo típico ("3 por $1.000").
  const setType = (t: PromotionType) => { setTypeState(t); if (t === "X_FOR_PRICE" && buyQty === "2" && !promo) setBuyQty("3"); };
  const byId = useMemo(() => new Map((variants.data ?? []).map((v) => [v.id, v])), [variants.data]);
  useEffect(() => { if (!isAdmin && !promo && branches.length === 1) setBranchIds([branches[0]!.id]); }, [isAdmin, promo, branches]);

  const n = Number(buyQty), m = Number(payQty), price = Number(bundlePrice.replace(/[$.\s]/g, "")), pct = Number(percent.replace(",", "."));
  const ready = type === "BUY_X_PAY_Y" ? n >= 2 && m >= 1 && m < n : type === "X_FOR_PRICE" ? n >= 2 && price > 0 : pct > 0 && pct <= 90;
  const preview = ready ? describePromotion({ type, buyQty: n, payQty: m, bundlePrice: price, percent: pct }) : "Completa los datos de la promoción";
  const sample = itemIds.length ? byId.get(itemIds[0]!) : undefined;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return toast.error("Ponle un nombre (lo ve el cajero y sale en la boleta)");
    if (scope === "products" && !itemIds.length) return toast.error("Agrega al menos un producto");
    if (scope === "category" && !categoryId) return toast.error("Elige la categoría");
    if (!allBranches && !branchIds.length) return toast.error("Elige al menos un local");
    const input: PromotionInput = {
      name: name.trim(), type,
      buyQty: type === "PERCENT_OFF" ? undefined : n, payQty: type === "BUY_X_PAY_Y" ? m : undefined,
      bundlePrice: type === "X_FOR_PRICE" ? price : undefined, percent: type === "PERCENT_OFF" ? pct : undefined,
      categoryId: scope === "category" ? categoryId : null, variantIds: scope === "products" ? itemIds : [],
      branchIds: allBranches ? [] : branchIds, startsOn, endsOn, isActive,
    };
    setBusy(true);
    try {
      if (promo) await apiClient.updatePromotion(promo.id, input); else await apiClient.createPromotion(input);
      toast.success(promo ? "Promoción guardada" : "Promoción creada");
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, "No se pudo guardar la promoción"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{promo ? "Editar promoción" : "Nueva promoción"}</DialogTitle>
            <DialogDescription>Se aplica sola en la caja, solo a precio normal (no se suma al mayorista).</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="pr-name">Nombre</Label>
            <Input id="pr-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="2x1 en bebidas" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="pr-type">Tipo</Label>
              <select id="pr-type" className={selectClass} value={type} onChange={(e) => setType(e.target.value as PromotionType)}>
                {(Object.keys(TYPES) as PromotionType[]).map((t) => <option key={t} value={t}>{TYPES[t]}</option>)}
              </select>
            </div>
            {type !== "PERCENT_OFF" && (
              <div className="space-y-1">
                <Label htmlFor="pr-buy">Lleve (unidades)</Label>
                <Input id="pr-buy" inputMode="numeric" value={buyQty} onChange={(e) => setBuyQty(e.target.value.replace(/\D/g, ""))} />
              </div>
            )}
            {type === "BUY_X_PAY_Y" && (
              <div className="space-y-1">
                <Label htmlFor="pr-pay">Pague (unidades)</Label>
                <Input id="pr-pay" inputMode="numeric" value={payQty} onChange={(e) => setPayQty(e.target.value.replace(/\D/g, ""))} />
              </div>
            )}
            {type === "X_FOR_PRICE" && (
              <div className="space-y-1">
                <Label htmlFor="pr-price">Por (precio con IVA)</Label>
                <Input id="pr-price" inputMode="numeric" value={bundlePrice} onChange={(e) => setBundlePrice(e.target.value)} placeholder="1.000" />
              </div>
            )}
            {type === "PERCENT_OFF" && (
              <div className="space-y-1">
                <Label htmlFor="pr-pct">Descuento (%)</Label>
                <Input id="pr-pct" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="20" />
              </div>
            )}
          </div>
          <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:bg-rose-950/40 dark:text-rose-100">
            <strong>{preview}</strong>
            {ready && sample && type === "BUY_X_PAY_Y" && <> · ej.: {n} × {productLabel(sample)} = paga {m}</>}
            {ready && type === "BUY_X_PAY_Y" && " · si mezclan productos de la promoción, en cada grupo son gratis los más baratos."}
            {ready && type === "X_FOR_PRICE" && ` · cada grupo de ${n} unidades (pueden ser productos distintos de la promoción) cuesta ${formatCurrency(price)}.`}
          </p>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Aplica a</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="pr-scope" checked={scope === "products"} onChange={() => setScope("products")} />Productos elegidos</label>
              <label className="flex items-center gap-2"><input type="radio" name="pr-scope" checked={scope === "category"} onChange={() => setScope("category")} />Toda una categoría</label>
            </div>
            {scope === "category" ? (
              <select aria-label="Categoría" className={selectClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Elige la categoría…</option>
                {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            ) : (
              <>
                {variants.isPending ? <p className="text-sm text-muted-foreground">Cargando productos…</p> : (
                  <ProductPicker variants={(variants.data ?? []).filter((v) => v.isActive !== false)} onPick={(v: VariantWithProduct) => setItemIds((prev) => (prev.includes(v.id) ? prev : [...prev, v.id]))} placeholder="Busca o escanea productos para agregarlos" />
                )}
                {itemIds.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {itemIds.map((id) => {
                      const v = byId.get(id);
                      return (
                        <li key={id} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
                          {v ? productLabel(v) : promo?.items.find((i) => i.variantId === id)?.name ?? id}
                          <button type="button" aria-label="Quitar" onClick={() => setItemIds((prev) => prev.filter((x) => x !== id))}><X className="h-3 w-3" /></button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="pr-from">Desde</Label>
              <Input id="pr-from" type="date" className="min-w-0" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pr-to">Hasta (incluido)</Label>
              <Input id="pr-to" type="date" className="min-w-0" min={startsOn} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Locales</legend>
            {isAdmin && <label className="flex items-center gap-2 text-sm"><Checkbox checked={allBranches} onCheckedChange={(v) => setAllBranches(v === true)} />Todos los locales</label>}
            {!allBranches && (
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                {branches.map((b) => (
                  <label key={b.id} className="flex items-center gap-2">
                    <Checkbox checked={branchIds.includes(b.id)} onCheckedChange={(v) => setBranchIds((prev) => (v === true ? [...prev, b.id] : prev.filter((x) => x !== b.id)))} />{b.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={isActive} onCheckedChange={(v) => setIsActive(v === true)} />Activa</label>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
