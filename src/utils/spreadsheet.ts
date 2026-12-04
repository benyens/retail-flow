/**
 * Lee la primera hoja de un Excel o CSV como filas de celdas (`xlsx` se carga recién aquí).
 * Los CSV se leen como texto (UTF-8 o, si no lo es, Windows-1252, como los guarda Excel en Chile)
 * y sin convertir números: "1.290" queda como texto para leerlo en formato chileno y no como 1,29.
 */
export async function readFirstSheet(file: File): Promise<{ rows: unknown[][]; rowOffset: number }> {
  const XLSX = await import("xlsx");
  const buffer = await file.arrayBuffer();
  let workbook;
  if (/\.(csv|txt)$/i.test(file.name)) {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      text = new TextDecoder("windows-1252").decode(buffer);
    }
    workbook = XLSX.read(text.replace(/^\uFEFF/, ""), { type: "string", raw: true });
  } else {
    workbook = XLSX.read(buffer, { type: "array" });
  }
  const sheet = workbook.Sheets[workbook.SheetNames[0]!];
  if (!sheet || !sheet["!ref"]) throw new Error("El archivo no tiene datos");
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "", blankrows: true });
  return { rows, rowOffset: XLSX.utils.decode_range(sheet["!ref"]).s.r };
}
