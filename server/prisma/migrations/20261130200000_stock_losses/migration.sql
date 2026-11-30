-- Mermas: pérdidas de stock con motivo y costo del momento.
CREATE TYPE "StockLossReason" AS ENUM ('EXPIRED', 'DAMAGED', 'THEFT', 'INTERNAL_USE', 'OTHER');

CREATE TABLE "stock_losses" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "reason" "StockLossReason" NOT NULL,
    "unitCost" DECIMAL(12,2),
    "notes" TEXT,
    "movementId" TEXT NOT NULL,
    "lotId" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,
    CONSTRAINT "stock_losses_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "stock_losses_branchId_createdAt_idx" ON "stock_losses"("branchId", "createdAt");
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_losses" ADD CONSTRAINT "stock_losses_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
