import type { CatalogImportRow } from "@/types";

/** Campos que se pueden importar, con los nombres de columna que se reconocen solos. */
export const IMPORT_FIELDS = [
  { key: "sku", label: "SKU / código interno", synonyms: ["sku", "codigo", "cod", "code", "codigo interno", "cod interno", "codigo producto", "cod producto", "codigo articulo", "id producto", "referencia", "ref"] },
  { key: "barcode", label: "Código de barras", synonyms: ["codigo de barras", "codigo barras", "cod barras", "cod de barras", "barcode", "ean", "ean13", "upc", "codigo barra"] },
  { key: "name", label: "Nombre del producto", synonyms: ["nombre", "producto", "nombre producto", "nombre del producto", "descripcion", "articulo", "detalle", "glosa"] },
  { key: "variantName", label: "Variante", synonyms: ["variante", "presentacion", "formato", "talla", "color", "modelo"] },
  { key: "category", label: "Categoría", synonyms: ["categoria", "familia", "rubro", "seccion", "departamento", "linea", "grupo"] },
  { key: "unit", label: "Unidad", synonyms: ["unidad", "unidad de medida", "medida", "um", "u m"] },
  { key: "price", label: "Precio de venta (con IVA)", synonyms: ["precio", "precio venta", "precio de venta", "pvp", "precio con iva", "precio publico", "valor", "precio unitario", "p venta"] },
  { key: "cost", label: "Costo neto", synonyms: ["costo", "costo neto", "precio costo", "costo unitario", "precio compra", "precio de compra", "costo sin iva"] },
  { key: "stock", label: "Stock", synonyms: ["stock", "cantidad", "existencia", "existencias", "saldo", "inventario", "stock actual"] },
  { key: "minStock", label: "Stock mínimo", synonyms: ["stock minimo", "minimo", "stock min", "min"] },
  { key: "warrantyMonths", label: "Garantía (meses)", synonyms: ["garantia", "garantia meses", "meses garantia", "meses de garantia", "warranty"] },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
export type ColumnMap = Record<ImportField, number>;
const NUMERIC: ImportField[] = ["price", "cost", "stock", "minStock", "warrantyMonths"];

export const normalizeHeader = (value: unknown) =>
  String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Columna de cada campo según los encabezados (-1 = no está). */
export function detectColumns(headers: unknown[]): ColumnMap {
  const norm = headers.map(normalizeHeader);
  const used = new Set<number>();
  const map = Object.fromEntries(IMPORT_FIELDS.map((f) => [f.key, -1])) as ColumnMap;
  const claim = (key: ImportField, index: number) => { if (index >= 0) { map[key] = index; used.add(index); } };
  // Primero coincidencias exactas para todos los campos (incluye los títulos de la plantilla)…
  for (const field of IMPORT_FIELDS) {
    const names = [normalizeHeader(field.label), ...field.synonyms] as string[];
    claim(field.key, norm.findIndex((h, i) => !used.has(i) && names.includes(h)));
  }
  // …y después, para lo que falte, encabezados que empiezan con un sinónimo ("Precio venta $").
  for (const field of IMPORT_FIELDS) {
    if (map[field.key] >= 0) continue;
    claim(field.key, norm.findIndex((h, i) => !used.has(i) && h !== "" && field.synonyms.some((s) => s.length > 3 && h.startsWith(s))));
  }
  return map;
}

/** Fila de encabezados: la primera (de las 10 primeras) donde se reconocen 2 columnas o más. */
export function findHeaderRow(rows: unknown[][]): number {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const found = Object.values(detectColumns(rows[i] ?? [])).filter((c) => c >= 0).length;
    if (found >= 2) return i;
  }
  return 0;
}

/**
 * Número en formato chileno o de Excel: 1990, "1.990", "$ 1.990", "1990,5", "1,990.50".
 * undefined si está vacío; NaN si no se entiende.
 */
export function parseNumber(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value === "number") return value;
  let text = String(value).replace(/[$\s]/g, "").replace(/clp/i, "");
  if (!text) return undefined;
  const hasDot = text.includes("."), hasComma = text.includes(",");
  if (hasDot && hasComma) {
    // El último separador es el decimal.
    text = text.lastIndexOf(",") > text.lastIndexOf(".") ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  } else if (hasComma) {
    text = /^-?\d{1,3}(,\d{3})+$/.test(text) ? text.replace(/,/g, "") : text.replace(",", ".");
  } else if (hasDot && /^-?\d{1,3}(\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, ""); // 1.990 = mil novecientos noventa
  }
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
}

/** Texto de una celda; los números largos (códigos de barras) sin notación científica. */
export function cellText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "number") return Number.isInteger(value) ? value.toFixed(0) : String(value);
  return String(value).trim();
}

export type ParsedRow = { data: CatalogImportRow; problems: string[] };

/** Convierte las filas de la planilla según el mapeo y marca errores que se ven sin servidor. */
/** `rowOffset`: fila de Excel donde empieza la hoja (si no empieza en la 1). */
export function buildRows(rows: unknown[][], headerRow: number, map: ColumnMap, rowOffset = 0): ParsedRow[] {
  const out: ParsedRow[] = [];
  const skuSeen = new Map<string, number>(), barcodeSeen = new Map<string, number>();
  for (let i = headerRow + 1; i < rows.length; i++) {
    const cells = rows[i] ?? [];
    if (!cells.some((c) => cellText(c) !== "")) continue; // fila vacía
    const data: CatalogImportRow = { row: rowOffset + i + 1 };
    const set = data as unknown as Record<string, unknown>;
    const problems: string[] = [];
    for (const field of IMPORT_FIELDS) {
      const col = map[field.key];
      if (col < 0) continue;
      const raw = cells[col];
      if (NUMERIC.includes(field.key)) {
        const n = parseNumber(raw);
        if (n === undefined) continue;
        if (Number.isNaN(n)) problems.push(`${field.label}: "${cellText(raw)}" no es un número`);
        else set[field.key] = n;
      } else {
        const text = cellText(raw);
        if (text) set[field.key] = text;
      }
    }
    if (data.sku) {
      const prev = skuSeen.get(data.sku);
      if (prev) problems.push(`El SKU ${data.sku} ya está en la fila ${prev}`);
      else skuSeen.set(data.sku, data.row);
    }
    if (data.barcode) {
      const prev = barcodeSeen.get(data.barcode);
      if (prev) problems.push(`El código de barras ${data.barcode} ya está en la fila ${prev}`);
      else barcodeSeen.set(data.barcode, data.row);
    }
    out.push({ data, problems });
  }
  return out;
}

/** Encabezados y filas de ejemplo de la plantilla descargable. */
export const TEMPLATE_ROWS: (string | number)[][] = [
  IMPORT_FIELDS.map((f) => f.label),
  ["ARR-001", "7801234567890", "Arroz grado 1 1 kg", "", "Abarrotes", "UN", 1490, 950, 24, 6, ""],
  ["AUD-BT-01", "", "Audífonos Bluetooth", "Negro", "Audio", "UN", 19990, 11000, 5, 1, 6],
];
