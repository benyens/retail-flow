-- Fecha del último cambio de cada precio (etiquetas de precios cambiados).
ALTER TABLE "variant_prices" ADD COLUMN "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Precios que ya existían: la fecha sale del último cambio registrado en auditoría; si no
-- hay registro, una fecha antigua (así "cambiados desde la semana pasada" no los trae todos).
UPDATE "variant_prices" vp SET "changedAt" = COALESCE(
  (SELECT MAX(a."createdAt") FROM "audit_logs" a WHERE a."action" = 'SET_PRICE' AND a."entityId" = vp."id"),
  TIMESTAMP '2000-01-01 00:00:00'
);
