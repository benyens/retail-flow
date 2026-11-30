/**
 * Códigos de barras para etiquetas, sin dependencias: EAN-13 (y UPC-A como EAN-13 con 0
 * adelante), EAN-8 y Code 128 para todo lo demás (SKU con letras, códigos internos).
 * Devuelve las barras en módulos; `barcodeSvg` las dibuja.
 */

export type BarcodeFormat = "EAN13" | "EAN8" | "CODE128";
export type Barcode = { format: BarcodeFormat; text: string; bars: { x: number; w: number }[]; width: number };

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** Dígito verificador EAN/UPC: pesos 3 y 1 alternados desde el último dígito de datos. */
export function eanCheckDigit(data: string): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const fromRight = data.length - 1 - i;
    sum += Number(data[i]) * (fromRight % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}
const validEan = (code: string) => eanCheckDigit(code.slice(0, -1)) === Number(code.at(-1));

function bitsToBars(bits: string, quiet: number) {
  const bars: { x: number; w: number }[] = [];
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] !== "1") continue;
    const last = bars[bars.length - 1];
    if (last && last.x + last.w === quiet + i) last.w++;
    else bars.push({ x: quiet + i, w: 1 });
  }
  return bars;
}

function ean13(code: string): Barcode {
  const first = Number(code[0]);
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (PARITY[first]![i - 1] === "L" ? L : G)[Number(code[i])];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += R[Number(code[i])];
  bits += "101";
  return { format: "EAN13", text: code, bars: bitsToBars(bits, 11), width: bits.length + 18 };
}

function ean8(code: string): Barcode {
  let bits = "101";
  for (let i = 0; i < 4; i++) bits += L[Number(code[i])];
  bits += "01010";
  for (let i = 4; i < 8; i++) bits += R[Number(code[i])];
  bits += "101";
  return { format: "EAN8", text: code, bars: bitsToBars(bits, 7), width: bits.length + 14 };
}

// Anchos barra/espacio de cada símbolo Code 128 (0–105); 106 es la parada.
const C128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];
const START_B = 104, START_C = 105, CODE_B = 100, CODE_C = 99, STOP = 106;

/** Code 128: tramos de 4+ dígitos (pares) en modo C, que es más corto; el resto en modo B. */
function code128(text: string): Barcode {
  const values: number[] = [];
  let set: "B" | "C" | null = null;
  let i = 0;
  const digitsAhead = (from: number) => { let n = 0; while (from + n < text.length && /\d/.test(text[from + n]!)) n++; return n; };
  while (i < text.length) {
    const run = digitsAhead(i);
    const useC = run >= 4 || (run >= 2 && run === text.length - i && set === "C");
    if (useC && run >= 2) {
      if (set !== "C") values.push(set === null ? START_C : CODE_C);
      set = "C";
      const pairs = Math.floor(run / 2) * 2;
      for (let k = 0; k < pairs; k += 2) values.push(Number(text.slice(i + k, i + k + 2)));
      i += pairs;
    } else {
      if (set !== "B") values.push(set === null ? START_B : CODE_B);
      set = "B";
      const code = text.charCodeAt(i);
      if (code < 32 || code > 126) throw new Error("Carácter no soportado");
      values.push(code - 32);
      i++;
    }
  }
  const checksum = values.reduce((sum, v, idx) => sum + (idx === 0 ? v : v * idx), 0) % 103;
  const widths = [...values, checksum, STOP].map((v) => C128[v]!).join("");
  const bars: { x: number; w: number }[] = [];
  let x = 10; // zona de silencio
  for (let k = 0; k < widths.length; k++) {
    const w = Number(widths[k]);
    if (k % 2 === 0) bars.push({ x, w });
    x += w;
  }
  return { format: "CODE128", text, bars, width: x + 10 };
}

/** Elige el formato: EAN si el código lo es (con verificador válido), si no Code 128. */
export function encodeBarcode(value: string): Barcode | null {
  const text = value.trim();
  if (!text) return null;
  if (/^\d{13}$/.test(text) && validEan(text)) return ean13(text);
  if (/^\d{12}$/.test(text) && validEan(`0${text}`)) return ean13(`0${text}`); // UPC-A
  if (/^\d{8}$/.test(text) && validEan(text)) return ean8(text);
  try { return code128(text); } catch { return null; }
}

/**
 * SVG listo para insertar; se estira al alto pedido y escala con el ancho del contenedor.
 * Solo lleva números (posiciones y anchos): el texto del código nunca entra al SVG, así que
 * un SKU con comillas o "<" no puede inyectar nada.
 */
export function barcodeSvg(code: Barcode, height = 40): string {
  const h = Math.round(Math.max(1, height));
  const rects = code.bars.map((b) => `<rect x="${Math.round(b.x)}" y="0" width="${Math.round(b.w)}" height="${h}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(code.width)} ${h}" preserveAspectRatio="none" shape-rendering="crispEdges" aria-hidden="true"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
}

/**
 * Formas de comparar un código leído: un UPC-A puede llegar con 12 dígitos o como EAN-13
 * con un 0 adelante, según el lector. Todo en minúsculas para comparar sin mayúsculas.
 */
export function codeCandidates(code: string): string[] {
  const c = code.trim().toLowerCase();
  if (/^0\d{12}$/.test(c)) return [c, c.slice(1)];
  if (/^\d{12}$/.test(c)) return [c, `0${c}`];
  return [c];
}
