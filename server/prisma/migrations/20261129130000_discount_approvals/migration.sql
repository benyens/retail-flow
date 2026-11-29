-- Autorización de encargado para descuentos sobre el tope del cajero (un uso, vence).
CREATE TABLE "discount_approvals" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "approverId" TEXT NOT NULL,
    "maxExcess" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "salesDocumentId" TEXT,
    CONSTRAINT "discount_approvals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "discount_approvals_salesDocumentId_key" ON "discount_approvals"("salesDocumentId");
CREATE INDEX "discount_approvals_cashierId_createdAt_idx" ON "discount_approvals"("cashierId", "createdAt");

ALTER TABLE "discount_approvals" ADD CONSTRAINT "discount_approvals_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "discount_approvals" ADD CONSTRAINT "discount_approvals_salesDocumentId_fkey" FOREIGN KEY ("salesDocumentId") REFERENCES "sales_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
