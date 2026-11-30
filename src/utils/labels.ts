/** Formatos de hoja de etiquetas y trabajo de impresión (se pasa por localStorage a la vista de impresión). */

export type LabelLayout = "a4-24" | "a4-10" | "roll-50x30";

export const LABEL_LAYOUTS: Record<LabelLayout, { name: string; hint: string; perPage: number; cols: number; w: number; h: number }> = {
  "a4-24": { name: "A4 · 24 por hoja (70 × 37 mm)", hint: "Hojas adhesivas de 3 × 8, como las de librería.", perPage: 24, cols: 3, w: 70, h: 37 },
  "a4-10": { name: "A4 · 10 por hoja (105 × 57 mm)", hint: "Etiquetas grandes de 2 × 5, para góndola u ofertas.", perPage: 10, cols: 2, w: 105, h: 57 },
  "roll-50x30": { name: "Rollo 50 × 30 mm", hint: "Impresora de etiquetas térmica: una etiqueta por página.", perPage: 1, cols: 1, w: 50, h: 30 },
};

export type PrintLabel = { name: string; variant?: string; price: number; code?: string; unit?: string };
/** `skip`: etiquetas ya usadas al comienzo de la primera hoja (para aprovechar hojas a medias). */
export type LabelJob = { layout: LabelLayout; showBarcode: boolean; labels: PrintLabel[]; skip?: number; createdAt: string };

export const LABEL_JOB_KEY = "labels_print_job";
export const LABEL_QUEUE_KEY = "labels_queue";

/** Suma productos a la lista de etiquetas por imprimir (los que ya estaban no se repiten). */
export function addToLabelQueue(variantIds: string[]) {
  try {
    const raw = JSON.parse(localStorage.getItem(LABEL_QUEUE_KEY) ?? "[]");
    const queue: { variantId: string; copies: number }[] = Array.isArray(raw) ? raw : [];
    const have = new Set(queue.map((i) => i.variantId));
    for (const id of variantIds) if (!have.has(id)) queue.push({ variantId: id, copies: 1 });
    localStorage.setItem(LABEL_QUEUE_KEY, JSON.stringify(queue));
    return true;
  } catch { return false; }
}

export function saveJob(job: LabelJob) {
  try { localStorage.setItem(LABEL_JOB_KEY, JSON.stringify(job)); return true; } catch { return false; }
}
export function readJob(): LabelJob | null {
  try {
    const raw = localStorage.getItem(LABEL_JOB_KEY);
    const job = raw ? (JSON.parse(raw) as LabelJob) : null;
    return job && Array.isArray(job.labels) && job.layout in LABEL_LAYOUTS ? job : null;
  } catch { return null; }
}
