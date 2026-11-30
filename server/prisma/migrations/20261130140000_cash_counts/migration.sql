-- Conteo de billetes y monedas al abrir y cerrar caja.
ALTER TABLE "cash_sessions" ADD COLUMN "openingCount" JSONB,
ADD COLUMN "closingCount" JSONB;
