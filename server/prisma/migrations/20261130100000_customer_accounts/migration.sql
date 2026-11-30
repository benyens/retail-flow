-- Fiado / cuenta corriente de clientes.
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'ACCOUNT';
ALTER TYPE "CashMovementConcept" ADD VALUE IF NOT EXISTS 'ACCOUNT_PAYMENT';

ALTER TABLE "customers" ADD COLUMN "creditLimit" DECIMAL(12,2),
  ADD COLUMN "balance" DECIMAL(12,2) NOT NULL DEFAULT 0;

CREATE TYPE "AccountEntryType" AS ENUM ('CHARGE', 'PAYMENT', 'REFUND', 'VOID', 'ADJUSTMENT');

CREATE TABLE "customer_account_entries" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "type" "AccountEntryType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "balanceAfter" DECIMAL(12,2) NOT NULL,
    "salesDocumentId" TEXT,
    "cashSessionId" TEXT,
    "method" "PaymentMethod",
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    CONSTRAINT "customer_account_entries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "customer_account_entries_customerId_createdAt_idx" ON "customer_account_entries"("customerId", "createdAt");

ALTER TABLE "customer_account_entries" ADD CONSTRAINT "customer_account_entries_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_account_entries" ADD CONSTRAINT "customer_account_entries_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
