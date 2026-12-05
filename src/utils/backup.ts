import type { BackupColumnKind, BackupData, BackupSheet } from '@/types';

type XLSXModule = typeof import('xlsx');
type WorkBook = import('xlsx').WorkBook;
type WorkSheet = import('xlsx').WorkSheet;

/** Qué trae cada hoja (para la página y la hoja "Resumen"). */
export const BACKUP_SHEETS: { name: string; description: string; full?: boolean }[] = [
  { name: 'Productos', description: 'Todos los productos con su costo neto y el precio en cada lista', full: true },
  { name: 'Precios mayoristas', description: 'Tramos por cantidad: desde cuántas unidades rige cada precio', full: true },
  { name: 'Stock', description: 'Stock de hoy y mínimo de cada producto por local', full: true },
  { name: 'Clientes', description: 'Datos, cupo de fiado y deuda de cada cliente', full: true },
  { name: 'Proveedores', description: 'Datos de contacto de cada proveedor', full: true },
  { name: 'Ventas', description: 'Boletas, facturas y notas de crédito, con cajero/a y forma de pago' },
  { name: 'Detalle ventas', description: 'Cada producto vendido: cantidad, precio, descuento, promoción y costo' },
  { name: 'Compras', description: 'Facturas de compra, lo pagado y su vencimiento' },
  { name: 'Gastos', description: 'Gastos registrados del local' },
  { name: 'Movimientos de caja', description: 'Retiros, gastos menores, adelantos, abonos y pagos desde la caja' },
  { name: 'Cierres de caja', description: 'Cada cierre con lo esperado, lo contado y la diferencia (también de tarjetas)' },
  { name: 'Fiado', description: 'Compras fiadas, abonos y ajustes de las cuentas de clientes' },
  { name: 'Mermas', description: 'Bajas por vencidos, dañados, robos y consumo interno, con su valor a costo' },
  { name: 'Devoluciones a proveedor', description: 'Productos devueltos a proveedores, con factura, nota de crédito y costo' },
  { name: 'Personal', description: 'Empleados de los locales con cargo, ingreso y sueldo base', full: true },
  { name: 'Asistencia', description: 'Faltas, licencias, permisos, vacaciones y atrasos anotados' },
  { name: 'Anticipos y bonos', description: 'Lo entregado a cada empleado, de la caja o por transferencia' },
];

const FORMATS: Partial<Record<BackupColumnKind, string>> = {
  money: '"$"#,##0;[Red]-"$"#,##0',
  date: 'dd-mm-yyyy',
  datetime: 'dd-mm-yyyy hh:mm',
};

/**
 * "AAAA-MM-DD" o "AAAA-MM-DD HH:MM" (hora de Chile tal cual) → número de serie de Excel.
 * Se calcula en UTC a propósito: así la hora del computador que descarga no la corre.
 */
export function excelSerial(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(text);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
  return ms / 86_400_000 + 25569; // 25569 = días entre 1899-12-30 (día 0 de Excel) y 1970-01-01
}

/** Nombre válido de hoja (máximo 31 caracteres, sin : \ / ? * [ ]). */
export function sheetName(name: string): string {
  return name.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || 'Hoja';
}

export function backupFileName(data: Pick<BackupData, 'company' | 'from' | 'to'>): string {
  const slug = data.company.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `respaldo-${slug || 'retail-flow'}-${data.from}-al-${data.to}.xlsx`;
}

const dmy = (day: string) => day.split('-').reverse().join('-');
const chileStamp = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}`;
};
const width = (v: unknown, kind: BackupColumnKind) =>
  kind === 'datetime' ? 16 : kind === 'date' ? 11 : kind === 'money' ? Math.max(9, String(v ?? '').length + 4) : String(v ?? '').length;

function toWorksheet(XLSX: XLSXModule, sheet: BackupSheet): WorkSheet {
  const kinds = sheet.columns.map((c) => c.kind);
  const body = sheet.rows.map((row) => row.map((v, i) =>
    (kinds[i] === 'date' || kinds[i] === 'datetime') && typeof v === 'string' ? excelSerial(v) ?? v : v));
  const ws = XLSX.utils.aoa_to_sheet([sheet.columns.map((c) => c.header), ...body]);
  kinds.forEach((kind, c) => {
    const z = FORMATS[kind];
    if (!z) return;
    for (let r = 1; r <= body.length; r++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === 'n') cell.z = z;
    }
  });
  // Ancho según el encabezado y las primeras filas; filtro en la fila de títulos.
  const sample = sheet.rows.slice(0, 300);
  ws['!cols'] = sheet.columns.map((col, i) => ({
    wch: Math.min(50, Math.max(col.header.length + 2, 6, ...sample.map((row) => width(row[i], col.kind) + 1))),
  }));
  if (ws['!ref']) ws['!autofilter'] = { ref: ws['!ref'] };
  return ws;
}

/** Arma el libro: "Resumen" primero y luego una hoja por cada una que mandó el servidor. */
export function buildBackupWorkbook(XLSX: XLSXModule, data: BackupData, now = new Date()): WorkBook {
  const wb = XLSX.utils.book_new();
  const describe = new Map(BACKUP_SHEETS.map((s) => [s.name, s.description]));
  const generated = new Date(data.generatedAt);
  const summary: (string | number)[][] = [
    ['Respaldo de datos', data.company],
    ['Período', `${dmy(data.from)} al ${dmy(data.to)}`],
    ['Locales', data.branches.join(', ')],
    ['Descargado', chileStamp(Number.isNaN(generated.getTime()) ? now : generated)],
    [],
    ['Hoja', 'Filas', 'Qué trae'],
    ...data.sheets.map((s) => [s.name, s.rows.length, describe.get(s.name) ?? '']),
    [],
    ['Montos de venta con IVA; costos de productos y montos netos de compras sin IVA.'],
    ['Productos, clientes y proveedores van completos y el stock es el de hoy; lo demás es solo del período.'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(summary);
  ws['!cols'] = [{ wch: 22 }, { wch: 30 }, { wch: 70 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Resumen');
  for (const sheet of data.sheets) XLSX.utils.book_append_sheet(wb, toWorksheet(XLSX, sheet), sheetName(sheet.name));
  return wb;
}

/** Descarga el .xlsx (carga la librería recién aquí) y devuelve cuántas filas trae cada hoja. */
export async function downloadBackupWorkbook(data: BackupData) {
  const XLSX = await import('xlsx');
  XLSX.writeFile(buildBackupWorkbook(XLSX, data), backupFileName(data), { compression: true });
  return data.sheets.map((s) => ({ name: s.name, rows: s.rows.length }));
}
