import type { VariantGroup } from "@/types";

/** Lo que hace falta de una variante para nombrar su grupo mayorista. */
export interface GroupMember {
  variantGroupId: string;
  name: string;
  sku: string;
  product?: { name: string } | null;
}

export interface GroupOption {
  id: string;
  /** Nombre para mostrar. */
  label: string;
  /** Qué productos agrupa, cuando el nombre no lo dice. */
  detail: string;
  /** Grupo, productos, variantes y SKU en minúsculas y sin tildes, para buscar. */
  haystack: string;
}

/** Minúsculas y sin tildes: buscar "unica" encuentra "Única". */
export const fold = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** El servidor llama "Única" al grupo que crea para un producto de una sola variante. */
export const isGenericGroupName = (name: string) => fold(name.trim()) === "unica";

const listNames = (names: string[]) =>
  names.length <= 2
    ? names.join(" · ")
    : `${names.slice(0, 2).join(" · ")} y ${names.length - 2} más`;

/**
 * Cómo mostrar los grupos mayoristas ("producto base mayorista"). Cada producto importado o creado
 * con una sola variante trae su propio grupo "Única", así que un catálogo grande tiene cientos de
 * grupos con el mismo nombre: esos se muestran con el nombre de su producto. Ordenados por nombre,
 * con los grupos vacíos al final.
 */
export function buildGroupOptions(groups: VariantGroup[], variants: GroupMember[]): GroupOption[] {
  const members = new Map<string, GroupMember[]>();
  for (const v of variants) {
    const list = members.get(v.variantGroupId);
    if (list) list.push(v);
    else members.set(v.variantGroupId, [v]);
  }
  const options = groups.map((g) => {
    const vs = members.get(g.id) ?? [];
    const products = [...new Set(vs.map((v) => v.product?.name?.trim() || v.name))].filter(Boolean);
    const summary = listNames(products);
    const generic = isGenericGroupName(g.name);
    const label = generic && products.length ? summary : g.name;
    const detail = !products.length
      ? "Sin variantes"
      : generic || fold(summary) === fold(g.name)
        ? ""
        : summary;
    const haystack = fold(
      [g.name, g.description ?? "", ...products, ...vs.flatMap((v) => [v.name, v.sku])].join(" ")
    );
    const skus = vs.map((v) => v.sku);
    return { id: g.id, label, detail, haystack, empty: !products.length, skus };
  });
  // Dos grupos con el mismo nombre (dos productos que se llaman igual) se distinguen por SKU.
  const seen = new Map<string, number>();
  for (const o of options) seen.set(fold(o.label), (seen.get(fold(o.label)) ?? 0) + 1);
  for (const o of options) {
    if ((seen.get(fold(o.label)) ?? 0) > 1 && o.skus.length) {
      const sku = `SKU ${listNames(o.skus)}`;
      o.detail = o.detail ? `${o.detail} · ${sku}` : sku;
    }
  }
  options.sort(
    (a, b) => Number(a.empty) - Number(b.empty) || a.label.localeCompare(b.label, "es")
  );
  return options.map(({ empty: _empty, skus: _skus, ...o }) => o);
}

/** Opciones que contienen todas las palabras buscadas (sin importar mayúsculas ni tildes). */
export function matchGroupOptions(options: GroupOption[], query: string): GroupOption[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  return options.filter((o) => words.every((w) => o.haystack.includes(w)));
}
