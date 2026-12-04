-- Saldo a favor con proveedores: lo que queda de una devolución (sin factura o que no alcanzó a
-- descontarse) se puede usar para pagar otras facturas del mismo proveedor.
ALTER TABLE "supplier_returns" ADD COLUMN "creditUsed" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- Nunca se usa ni se descuenta más que el total de la devolución.
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_credit_check"
  CHECK ("creditUsed" >= 0 AND "appliedAmount" >= 0 AND "appliedAmount" + "creditUsed" <= "total");

ALTER TABLE "supplier_payments" ADD COLUMN "creditReturnId" TEXT;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_creditReturnId_fkey"
  FOREIGN KEY ("creditReturnId") REFERENCES "supplier_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "supplier_payments_creditReturnId_idx" ON "supplier_payments"("creditReturnId");
