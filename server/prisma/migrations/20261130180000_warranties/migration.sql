-- Garantías y números de serie: garantía y serie por producto, series vendidas por línea y
-- reclamos de garantía con su historial.
ALTER TABLE "products" ADD COLUMN "warrantyMonths" INTEGER,
  ADD COLUMN "requiresSerial" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "sales_lines" ADD COLUMN "serialNumbers" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "warrantyMonths" INTEGER;
CREATE INDEX "sales_lines_serialNumbers_idx" ON "sales_lines" USING GIN ("serialNumbers");

CREATE TYPE "WarrantyClaimStatus" AS ENUM ('RECEIVED', 'IN_REPAIR', 'READY', 'DELIVERED', 'CANCELLED');
CREATE TYPE "WarrantyResolution" AS ENUM ('REPAIRED', 'REPLACED', 'REFUNDED', 'NO_FAULT', 'REJECTED');

CREATE TABLE "warranty_claims" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "branchId" TEXT NOT NULL,
    "salesLineId" TEXT,
    "variantId" TEXT,
    "productName" TEXT NOT NULL,
    "serialNumber" TEXT,
    "customerName" TEXT NOT NULL,
    "customerPhone" TEXT,
    "customerRut" TEXT,
    "purchaseDate" TIMESTAMP(3),
    "warrantyUntil" TIMESTAMP(3),
    "inWarranty" BOOLEAN NOT NULL DEFAULT false,
    "problem" TEXT NOT NULL,
    "accessories" TEXT,
    "status" "WarrantyClaimStatus" NOT NULL DEFAULT 'RECEIVED',
    "resolution" "WarrantyResolution",
    "resolutionNotes" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "warranty_claims_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "warranty_claims_number_key" ON "warranty_claims"("number");
CREATE INDEX "warranty_claims_branchId_status_idx" ON "warranty_claims"("branchId", "status");
CREATE INDEX "warranty_claims_serialNumber_idx" ON "warranty_claims"("serialNumber");
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_salesLineId_fkey" FOREIGN KEY ("salesLineId") REFERENCES "sales_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "warranty_claim_events" (
    "id" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "status" "WarrantyClaimStatus" NOT NULL,
    "note" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "warranty_claim_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "warranty_claim_events_claimId_idx" ON "warranty_claim_events"("claimId");
ALTER TABLE "warranty_claim_events" ADD CONSTRAINT "warranty_claim_events_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "warranty_claims"("id") ON DELETE CASCADE ON UPDATE CASCADE;
