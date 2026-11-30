import type { StockLossReason } from "@/types";

/** Motivos de merma, en el orden en que se ofrecen al registrar. */
export const LOSS_REASONS: Record<StockLossReason, { label: string; hint: string }> = {
  EXPIRED: { label: "Vencido", hint: "Pasó la fecha" },
  DAMAGED: { label: "Dañado o roto", hint: "Se cayó, se rompió, llegó malo" },
  THEFT: { label: "Robo o pérdida", hint: "Falta y no se sabe dónde está" },
  INTERNAL_USE: { label: "Consumo interno", hint: "Lo usó el local o el personal" },
  OTHER: { label: "Otro", hint: "Explícalo en la nota" },
};

export const lossReasonLabel = (reason: StockLossReason) => LOSS_REASONS[reason]?.label ?? reason;
