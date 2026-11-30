-- Gastos del local para el resultado del mes.
CREATE TYPE "ExpenseCategory" AS ENUM ('RENT', 'UTILITIES', 'TELECOM', 'SALARIES', 'TAXES', 'SERVICES', 'MAINTENANCE', 'SUPPLIES', 'MARKETING', 'TRANSPORT', 'BANK', 'OTHER');

CREATE TABLE "expenses" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "expenses_branchId_date_idx" ON "expenses"("branchId", "date");

ALTER TABLE "expenses" ADD CONSTRAINT "expenses_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
