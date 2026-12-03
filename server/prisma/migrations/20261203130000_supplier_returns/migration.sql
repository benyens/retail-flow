-- Devoluciones a proveedor: salen del stock y se descuentan de la factura por pagar.
CREATE TYPE "SupplierReturnReason" AS ENUM ('DEFECTIVE', 'EXPIRED', 'WRONG_ITEM', 'OVERSTOCK', 'OTHER');

CREATE TABLE "supplier_returns" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "branchId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "purchaseInvoiceId" TEXT,
    "reason" "SupplierReturnReason" NOT NULL,
    "creditNoteNumber" TEXT,
    "notes" TEXT,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "tax" DECIMAL(12,2) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "appliedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "paymentId" TEXT,
    "movementId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,
    CONSTRAINT "supplier_returns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "supplier_return_lines" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unitCost" DECIMAL(12,2) NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL,
    CONSTRAINT "supplier_return_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "supplier_returns_number_key" ON "supplier_returns"("number");
CREATE INDEX "supplier_returns_branchId_createdAt_idx" ON "supplier_returns"("branchId", "createdAt");
CREATE INDEX "supplier_returns_supplierId_idx" ON "supplier_returns"("supplierId");
CREATE INDEX "supplier_returns_purchaseInvoiceId_idx" ON "supplier_returns"("purchaseInvoiceId");
CREATE INDEX "supplier_return_lines_returnId_idx" ON "supplier_return_lines"("returnId");
CREATE INDEX "supplier_return_lines_variantId_idx" ON "supplier_return_lines"("variantId");

ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "supplier_return_lines" ADD CONSTRAINT "supplier_return_lines_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "supplier_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_return_lines" ADD CONSTRAINT "supplier_return_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
