-- Lotes con fecha de vencimiento (de facturas de compra o anotados a mano).
CREATE TYPE "StockLotCloseReason" AS ENUM ('WRITTEN_OFF', 'DISMISSED');

CREATE TABLE "stock_lots" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "expiryDate" TIMESTAMP(3) NOT NULL,
    "receivedQuantity" DECIMAL(12,3) NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "purchaseInvoiceId" TEXT,
    "notes" TEXT,
    "checkedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closedReason" "StockLotCloseReason",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    CONSTRAINT "stock_lots_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stock_lots_branchId_closedAt_expiryDate_idx" ON "stock_lots"("branchId", "closedAt", "expiryDate");
CREATE INDEX "stock_lots_variantId_idx" ON "stock_lots"("variantId");

ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
