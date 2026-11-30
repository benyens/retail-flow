-- Cuadratura de tarjetas en el cierre de caja: lo cobrado con tarjeta según el sistema, cuántos
-- pagos, el total de la máquina de tarjetas (opcional) y la diferencia máquina − sistema.
ALTER TABLE "cash_sessions"
  ADD COLUMN "cardExpected" DECIMAL(12,2),
  ADD COLUMN "cardCount" INTEGER,
  ADD COLUMN "cardDeclared" DECIMAL(12,2),
  ADD COLUMN "cardDifference" DECIMAL(12,2);
