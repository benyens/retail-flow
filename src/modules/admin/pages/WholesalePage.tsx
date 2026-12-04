// src/modules/admin/pages/WholesalePage.tsx
import { useEffect, useMemo, useState } from "react";
import { apiClient } from "@/api";
import { useApp } from "@/state/AppContext";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import type { VariantGroup, WholesaleTier, VariantWithProduct } from "@/types";
import { formatCurrency } from "@/utils/format";
import { buildGroupOptions, fold, isGenericGroupName, matchGroupOptions } from "@/utils/variantGroups";
import { cellText, parseNumber } from "@/utils/catalogImport";
import { readFirstSheet } from "@/utils/spreadsheet";

type Mode = "new" | "edit";

/** Grupos que se dibujan por tanda: con un catálogo grande hay uno por producto. */
const LIST_BATCH = 100;

// ---- helper para evitar tramos duplicados ----
const dedupeTiers = (list: WholesaleTier[]): WholesaleTier[] => {
  const map = new Map<string, WholesaleTier>();
  for (const t of list) {
    map.set(t.id, t); // el último con ese id gana
  }
  return Array.from(map.values());
};

export default function WholesalePage() {
  const { selectedBranch } = useApp();
  const [groups, setGroups] = useState<VariantGroup[]>([]);
  const [tiers, setTiers] = useState<WholesaleTier[]>([]);
  const [variants, setVariants] = useState<VariantWithProduct[]>([]);
  const [wholesaleListId, setWholesaleListId] = useState("");
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);

  // formulario tramo
  const [mode, setMode] = useState<Mode>("new");
  const [editingTierId, setEditingTierId] = useState<string | null>(null);
  const [minQty, setMinQty] = useState<string>("");
  const [unitPrice, setUnitPrice] = useState<string>("");
  const [saving, setSaving] = useState(false);

  // wrapper para actualizar tiers sin duplicados
  const updateTiers = (
    updater: (prev: WholesaleTier[]) => WholesaleTier[]
  ) => {
    setTiers((prev) => dedupeTiers(updater(prev)));
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [gs, ts, vs, lists] = await Promise.all([
          apiClient.getVariantGroups(),
          apiClient.getWholesaleTiers(),
          apiClient.getVariants(),
          apiClient.getPriceLists(),
        ]);
        setWholesaleListId(lists.find(l => l.type === "MAYORISTA")?.id ?? "");
        setGroups(gs);
        updateTiers(() => ts);
        setVariants(vs);
        const first = buildGroupOptions(gs, vs)[0];
        if (!selectedGroupId && first) {
          setSelectedGroupId(first.id);
        }
      } catch (err) {
        console.error(err);
        toast.error("Error al cargar configuración mayorista");
      } finally {
        setLoading(false);
      }
    };

    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cada producto de una sola variante tiene su grupo "Única": se muestran con el nombre del
  // producto y se buscan por producto, variante o SKU.
  const groupOptions = useMemo(
    () => buildGroupOptions(groups, variants),
    [groups, variants]
  );
  const filteredGroups = useMemo(
    () => matchGroupOptions(groupOptions, search),
    [groupOptions, search]
  );
  const [shown, setShown] = useState(LIST_BATCH);
  useEffect(() => setShown(LIST_BATCH), [search]);
  const currentLabel =
    groupOptions.find((o) => o.id === selectedGroupId)?.label ?? "";

  const currentGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? null,
    [groups, selectedGroupId]
  );

  const groupTiers = useMemo(
    () =>
      tiers
        .filter((t) => t.variantGroupId === selectedGroupId)
        .sort((a, b) => a.minQty - b.minQty),
    [tiers, selectedGroupId]
  );

  const groupVariants = useMemo(
    () =>
      variants
        .filter((v) => v.variantGroupId === selectedGroupId)
        .sort((a, b) => a.sku.localeCompare(b.sku)),
    [variants, selectedGroupId]
  );

  const groupMaxCost = useMemo(() => {
    const costs = groupVariants
      .map((v) => v.lastPurchaseCost)
      .filter((c): c is number => typeof c === "number" && c > 0);

    if (costs.length === 0) return null;

    return Math.max(...costs);
  }, [groupVariants]);

  const resetForm = () => {
    setMode("new");
    setEditingTierId(null);
    setMinQty("");
    setUnitPrice("");
  };

  const handleEdit = (tier: WholesaleTier) => {
    setMode("edit");
    setEditingTierId(tier.id);
    setMinQty(String(tier.minQty));
    setUnitPrice(String(tier.unitPrice));
  };

  const handleDelete = async (tier: WholesaleTier) => {
    if (!confirm("¿Eliminar este tramo mayorista?")) return;
    try {
      await apiClient.deleteWholesaleTier(tier.id);
      updateTiers((prev) => prev.filter((t) => t.id !== tier.id));
      toast.success("Tramo eliminado");
      if (editingTierId === tier.id) {
        resetForm();
      }
    } catch (err) {
      console.error(err);
      toast.error("Error al eliminar tramo");
    }
  };

  const handleSubmit = async () => {
    if (!currentGroup) {
      toast.error("Seleccione un producto base mayorista");
      return;
    }
    const qty = Number(minQty);
    const price = Number(unitPrice);
    if (!qty || qty <= 0) {
      toast.error("Ingrese una cantidad mínima válida");
      return;
    }
    if (!price || price <= 0) {
      toast.error("Ingrese un precio unitario válido");
      return;
    }

    setSaving(true);
    try {
      if (mode === "new") {
        const newTier = await apiClient.createWholesaleTier({
          variantGroupId: currentGroup.id,
          priceListId: wholesaleListId, // lista mayorista mock
          minQty: qty,
          unitPrice: price,
        });

        updateTiers((prev) => [...prev, newTier]);
        toast.success("Tramo mayorista creado");
      } else if (mode === "edit" && editingTierId) {
        const updated = await apiClient.updateWholesaleTier(editingTierId, {
          minQty: qty,
          unitPrice: price,
        });

        updateTiers((prev) =>
          prev.map((t) => (t.id === updated.id ? updated : t))
        );
        toast.success("Tramo mayorista actualizado");
      }

      resetForm();
    } catch (err) {
      console.error(err);
      toast.error("Error al guardar tramo");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Configuración de precios mayoristas</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Cada <span className="font-semibold">producto base mayorista</span>{" "}
            corresponde a un grupo de variantes (ej: “Desodorante spray 150ml”).
            Todas las variantes de ese grupo (distintos aromas, colores, etc.)
            se suman juntas para calcular el tramo mayorista en el POS.
          </p>

          {selectedBranch && (
            <p className="text-xs text-muted-foreground">
              Las reglas mayoristas son{" "}
              <span className="font-semibold">globales</span>{" "}
              (aplican a todas las sucursales), pero el stock sigue siendo por
              sucursal.
            </p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Columna izquierda: grupos */}
            <div className="space-y-3">
              <div>
                <label htmlFor="wholesale-search" className="text-sm font-medium mb-1 block">
                  Buscar producto base mayorista
                </label>
                <Input
                  id="wholesale-search"
                  placeholder="Producto, variante o SKU…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <div className="border rounded-lg h-72 overflow-auto bg-background text-sm">
                {loading ? (
                  <p className="p-3 text-muted-foreground">Cargando…</p>
                ) : groups.length === 0 ? (
                  <p className="p-3 text-muted-foreground">
                    No hay grupos de variantes configurados.
                  </p>
                ) : filteredGroups.length === 0 ? (
                  <p className="p-3 text-muted-foreground">
                    Ningún producto base coincide con la búsqueda.
                  </p>
                ) : (
                  <>
                    {filteredGroups.slice(0, shown).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        aria-current={g.id === selectedGroupId ? "true" : undefined}
                        className={`w-full text-left px-3 py-2 border-b last:border-0 hover:bg-muted ${
                          g.id === selectedGroupId ? "bg-muted" : ""
                        }`}
                        onClick={() => {
                          setSelectedGroupId(g.id);
                          resetForm();
                        }}
                      >
                        <p className="font-medium">{g.label}</p>
                        {g.detail && (
                          <p className="text-xs text-muted-foreground">
                            {g.detail}
                          </p>
                        )}
                      </button>
                    ))}
                    {filteredGroups.length > shown && (
                      <div className="p-3 space-y-2 text-center">
                        <p className="text-xs text-muted-foreground">
                          Mostrando {shown.toLocaleString("es-CL")} de{" "}
                          {filteredGroups.length.toLocaleString("es-CL")}. Busca para ir directo a uno.
                        </p>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setShown((n) => n + LIST_BATCH)}
                        >
                          Mostrar{" "}
                          {Math.min(LIST_BATCH, filteredGroups.length - shown).toLocaleString("es-CL")}{" "}
                          más
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Columna derecha: detalle del grupo */}
            <div className="md:col-span-2 space-y-4">
              {currentGroup ? (
                <>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      Producto base mayorista seleccionado:
                    </p>
                    <p>{currentLabel || currentGroup.name}</p>
                    {currentGroup.description && (
                      <p className="text-xs text-muted-foreground">
                        {currentGroup.description}
                      </p>
                    )}
                  </div>

                  {/* Variantes que se suman para el mayorista */}
                  <div className="space-y-2">
                    <p className="text-sm font-medium">
                      Variantes incluidas en este producto (se suman para el
                      tramo mayorista)
                    </p>
                    {groupVariants.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No hay variantes asociadas a este grupo. Asigna este
                        grupo a las variantes en el mantenimiento de catálogo.
                      </p>
                    ) : (
                      <div className="border rounded-lg max-h-40 overflow-auto text-xs">
                        <table className="w-full">
                          <thead className="bg-muted/60">
                            <tr>
                              <th className="px-3 py-1 text-left">SKU</th>
                              <th className="px-3 py-1 text-left">
                                Descripción
                              </th>
                              <th className="px-3 py-1 text-left">
                                Atributos
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {groupVariants.map((v) => (
                              <tr
                                key={v.id}
                                className="border-t last:border-b-0"
                              >
                                <td className="px-3 py-1 font-mono">
                                  {v.sku}
                                </td>
                                <td className="px-3 py-1">
                                  {v.product.name} - {v.name}
                                </td>
                                <td className="px-3 py-1 text-muted-foreground">
                                  {Object.entries(v.attributes)
                                    .map(([k, val]) => `${k}: ${val}`)
                                    .join(" · ") || "-"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Tramos mayoristas */}
                  <div className="space-y-2 pt-2 border-t">
                    <p className="text-sm font-medium">
                      Tramos mayoristas definidos
                    </p>
                    {groupTiers.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        Aún no hay tramos configurados para este producto base.
                      </p>
                    ) : (
                      <table className="w-full text-sm border rounded-lg overflow-hidden">
                        <thead className="bg-muted/60">
                          <tr>
                            <th className="px-3 py-2 text-left">
                              Cantidad mínima (suma de variantes)
                            </th>
                            <th className="px-3 py-2 text-left">
                              Precio unitario mayorista
                            </th>
                             <th className="px-3 py-2 text-left">
                              Margen vs. costo
                            </th>
                            <th className="px-3 py-2 text-right">Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupTiers.map((t) => {
                            // calcular margen solo si tenemos costo
                            let marginText = "–";
                            if (groupMaxCost && groupMaxCost > 0) {
                              const diff = t.unitPrice - groupMaxCost; // $ que se gana por unidad
                              const pct = (diff / groupMaxCost) * 100; // % sobre el costo
                              marginText = `${formatCurrency(diff)} (${pct.toFixed(1)}%)`;
                            }

                            return (
                              <tr key={t.id} className="border-t last:border-b-0">
                                <td className="px-3 py-2">{t.minQty} unid.</td>
                                <td className="px-3 py-2">
                                  {formatCurrency(t.unitPrice)}
                                </td>
                                <td className="px-3 py-2 text-xs">
                                  {marginText}
                                </td>
                                <td className="px-3 py-2 text-right space-x-2">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleEdit(t)}
                                  >
                                    Editar
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="text-destructive"
                                    onClick={() => handleDelete(t)}
                                  >
                                    Eliminar
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Formulario tramo */}
                  <div className="pt-4 border-t space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium">
                        {mode === "new"
                          ? "Agregar nuevo tramo mayorista"
                          : "Editar tramo mayorista"}
                      </p>
                      {mode === "edit" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={resetForm}
                        >
                          Nuevo tramo
                        </Button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="text-sm font-medium mb-1 block">
                          Cantidad mínima (unidades totales del grupo)
                        </label>
                        <Input
                          type="number"
                          value={minQty}
                          onChange={(e) => setMinQty(e.target.value)}
                          placeholder="Ej: 3"
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">
                          Precio unitario mayorista
                        </label>
                        <Input
                          type="number"
                          value={unitPrice}
                          onChange={(e) => setUnitPrice(e.target.value)}
                          placeholder="Ej: 2500"
                        />
                      </div>
                      <div className="flex items-end">
                        <Button
                          className="w-full"
                          onClick={handleSubmit}
                          disabled={saving}
                        >
                          {saving
                            ? "Guardando..."
                            : mode === "new"
                            ? "Agregar tramo"
                            : "Guardar cambios"}
                        </Button>
                      </div>
                    </div>
                    {groupMaxCost && unitPrice && Number(unitPrice) > 0 && (
                      <p className="text-xs text-muted-foreground pt-1">
                        Con precio{" "}
                        <span className="font-mono">
                          {formatCurrency(Number(unitPrice))}
                        </span>{" "}
                        y último costo más alto del grupo{" "}
                        <span className="font-mono">
                          {formatCurrency(groupMaxCost)}
                        </span>{" "}
                        el margen por unidad es{" "}
                        <span className="font-semibold">
                          {formatCurrency(Number(unitPrice) - groupMaxCost)} (
                          {(
                            ((Number(unitPrice) - groupMaxCost) /
                              groupMaxCost) *
                            100
                          ).toFixed(1)}
                          %)
                        </span>
                        .
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-muted-foreground text-sm">
                  Selecciona un producto base mayorista para configurar sus
                  tramos y ver qué variantes lo componen.
                </p>
              )}
            </div>
          </div>

          {/* Importar tramos mayoristas desde Excel */}
          <div className="mt-6 border-t pt-4">
            <p className="text-sm font-medium mb-2">
              Importar tramos mayoristas desde Excel
            </p>
            <p className="text-xs text-muted-foreground mb-2">
              Plantilla sugerida (cabeceras):{" "}
              <code className="bg-muted px-1 rounded">
                group_name, minQty, unitPrice
              </code>
              . En <code>group_name</code> va el producto base mayorista tal
              como sale en la lista de arriba (en los productos de una sola
              variante, el nombre del producto). También sirve una columna{" "}
              <code>sku</code> con el SKU de cualquiera de sus variantes.
            </p>
            <Input
              type="file"
              aria-label="Archivo de escalones mayoristas (Excel o CSV)"
              accept=".xlsx,.xls,.csv"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 5 * 1024 * 1024) { toast.error("El archivo debe pesar como máximo 5 MB"); return; }
                try {
                  const sheet = await readFirstSheet(file);
                  const [header = [], ...body] = sheet.rows;
                  const col = (name: string) =>
                    header.findIndex((h) => cellText(h).toLowerCase() === name.toLowerCase());
                  const cols = { name: col("group_name"), sku: col("sku"), minQty: col("minQty"), unitPrice: col("unitPrice") };
                  const cell = (r: unknown[], i: number) => (i >= 0 ? r[i] : "");
                  const rows = body
                    .map((r) => ({
                      group_name: cellText(cell(r, cols.name)),
                      sku: cellText(cell(r, cols.sku)),
                      minQty: cell(r, cols.minQty),
                      unitPrice: cell(r, cols.unitPrice),
                    }))
                    .filter((r) => r.group_name || r.sku);

                  if (rows.length === 0) {
                    toast.error(
                    cols.name < 0 && cols.sku < 0
                      ? "No se encontró la columna group_name ni sku en la primera fila"
                      : "El archivo no trae filas con producto base"
                  );
                    return;
                  }

                  // Nombre (el del grupo o, en los "Única", el del producto) → grupo. Un
                  // nombre que calza con dos grupos no se adivina: se informa.
                  const byName = new Map<string, string[]>();
                  const addName = (name: string, id: string) => {
                    const key = fold(name.trim());
                    if (!key) return;
                    const ids = byName.get(key) ?? [];
                    if (!ids.includes(id)) byName.set(key, [...ids, id]);
                  };
                  for (const g of groups) if (!isGenericGroupName(g.name)) addName(g.name, g.id);
                  for (const o of groupOptions) addName(o.label, o.id);
                  const bySku = new Map(variants.map((v) => [fold(v.sku), v.variantGroupId]));

                  const newTiers: WholesaleTier[] = [];
                  const notFound: string[] = [];
                  const ambiguous: string[] = [];
                  let invalid = 0;
                  let failed = 0;
                  let updated = 0;
                  // El mismo grupo y cantidad mínima solo puede tener un tramo: si ya está, se
                  // actualiza su precio (volver a importar la planilla la deja al día).
                  const existing = new Map(
                    tiers
                      .filter((t) => t.priceListId === wholesaleListId)
                      .map((t) => [`${t.variantGroupId}|${t.minQty}`, t])
                  );

                  for (const row of rows) {
                    const rawName = row.group_name;
                    const rawSku = row.sku;
                    const ids = rawName ? byName.get(fold(rawName)) ?? [] : [];
                    const groupId =
                      (rawSku ? bySku.get(fold(rawSku)) : undefined) ??
                      (ids.length === 1 ? ids[0] : undefined);
                    if (!groupId) {
                      (ids.length > 1 ? ambiguous : notFound).push(rawName || rawSku);
                      continue;
                    }
                    // "1.200" = mil doscientos, como en el importador de catálogo.
                    const minQty = parseNumber(row.minQty) ?? NaN;
                    const unitPrice = Math.round(parseNumber(row.unitPrice) ?? NaN);
                    if (!Number.isInteger(minQty) || minQty < 1 || !(unitPrice > 0)) {
                      invalid++;
                      continue;
                    }

                    try {
                      const key = `${groupId}|${minQty}`;
                      const prev = existing.get(key);
                      const saved = prev
                        ? await apiClient.updateWholesaleTier(prev.id, { unitPrice })
                        : await apiClient.createWholesaleTier({
                            variantGroupId: groupId,
                            priceListId: wholesaleListId,
                            minQty,
                            unitPrice,
                          });
                      existing.set(key, saved);
                      newTiers.push(saved);
                      if (prev) updated++;
                    } catch (err) {
                      console.error(err);
                      failed++;
                    }
                  }

                  if (newTiers.length > 0) {
                    updateTiers((prev) => [...prev, ...newTiers]);
                  }
                  const list = (names: string[]) =>
                    names.slice(0, 3).join(", ") + (names.length > 3 ? ` y ${names.length - 3} más` : "");
                  const problems = [
                    notFound.length && `${notFound.length} sin producto base (${list(notFound)})`,
                    ambiguous.length && `${ambiguous.length} con un nombre que calza con más de un producto base (${list(ambiguous)}): usa la columna sku`,
                    invalid && `${invalid} sin cantidad (entera) o precio válidos`,
                    failed && `${failed} que el servidor rechazó`,
                  ].filter(Boolean);
                  const done = `Se importaron ${newTiers.length} ${newTiers.length === 1 ? "tramo" : "tramos"} mayoristas${
                    updated ? ` (${updated} ya existía${updated === 1 ? "" : "n"} y se les cambió el precio)` : ""
                  }.`;
                  if (newTiers.length === 0) {
                    toast.error(`No se creó ningún tramo. ${problems.join(" · ") || "Revisa los datos del archivo."}`);
                  } else if (problems.length) {
                    toast.warning(`${done} Filas omitidas: ${problems.join(" · ")}.`, { duration: 12000 });
                  } else {
                    toast.success(done);
                  }
                } catch (err) {
                  console.error(err);
                  toast.error("Error al importar tramos mayoristas");
                } finally {
                  e.target.value = "";
                }
              }}
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
