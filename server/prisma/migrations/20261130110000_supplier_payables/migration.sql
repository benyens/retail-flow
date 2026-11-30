-- Cuentas por pagar a proveedores.
ALTER TYPE "CashMovementConcept" ADD VALUE IF NOT EXISTS 'SUPPLIER_PAYMENT';

ALTER TABLE "purchase_invoices" ADD COLUMN "dueDate" TIMESTAMP(3),
  ADD COLUMN "paidAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- Las facturas registradas antes de esto se dan por pagadas (no había cómo marcarlas).
UPDATE "purchase_invoices" SET "paidAmount" = "total";

CREATE TABLE "supplier_payments" (
    "id" TEXT NOT NULL,
    "purchaseInvoiceId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "cashSessionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    CONSTRAINT "supplier_payments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "supplier_payments_purchaseInvoiceId_idx" ON "supplier_payments"("purchaseInvoiceId");

ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
