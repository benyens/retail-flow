-- Personal: sueldo, asistencia por excepción, anticipos fuera de la caja y ajustes de la pre-liquidación.

ALTER TABLE "employees" ADD COLUMN "baseSalary" DECIMAL(12,2);
ALTER TABLE "employees" ADD COLUMN "allowances" DECIMAL(12,2);
ALTER TABLE "employees" ADD COLUMN "weeklyHours" INTEGER NOT NULL DEFAULT 42;
ALTER TABLE "employees" ADD COLUMN "hireDate" DATE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_pay_check"
  CHECK (("baseSalary" IS NULL OR "baseSalary" >= 0) AND ("allowances" IS NULL OR "allowances" >= 0)
    AND "weeklyHours" BETWEEN 1 AND 60);

-- Anticipos: los que no salen de la caja no tienen sesión ni movimiento.
ALTER TABLE "employee_advances" ALTER COLUMN "cashSessionId" DROP NOT NULL;
ALTER TABLE "employee_advances" ALTER COLUMN "cashMovementId" DROP NOT NULL;
ALTER TABLE "employee_advances" ADD COLUMN "method" TEXT NOT NULL DEFAULT 'CASH';
ALTER TABLE "employee_advances" ADD COLUMN "paidAt" DATE;
UPDATE "employee_advances" SET "paidAt" = ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Santiago')::date;
ALTER TABLE "employee_advances" ALTER COLUMN "paidAt" SET NOT NULL;
ALTER TABLE "employee_advances" ADD COLUMN "createdBy" TEXT;
ALTER TABLE "employee_advances" ADD COLUMN "voidedAt" TIMESTAMP(3);
ALTER TABLE "employee_advances" ADD COLUMN "voidedBy" TEXT;
ALTER TABLE "employee_advances" ADD CONSTRAINT "employee_advances_check"
  CHECK ("amount" > 0 AND "type" IN ('ADVANCE', 'BONUS') AND "method" IN ('CASH', 'TRANSFER', 'OTHER')
    AND ("method" <> 'CASH' OR "cashMovementId" IS NOT NULL));
CREATE INDEX "employee_advances_employeeId_paidAt_idx" ON "employee_advances"("employeeId", "paidAt");

CREATE TYPE "AbsenceType" AS ENUM ('UNJUSTIFIED', 'SICK_LEAVE', 'PAID_LEAVE', 'UNPAID_LEAVE', 'VACATION', 'LATE');

CREATE TABLE "employee_absences" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" "AbsenceType" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "days" DECIMAL(5,1) NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "document" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "employee_absences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_absences_check" CHECK ("endDate" >= "startDate" AND "days" >= 0 AND "minutes" >= 0
      AND "days" <= ("endDate" - "startDate" + 1)
      AND (("type" = 'LATE' AND "minutes" > 0 AND "days" = 0) OR ("type" <> 'LATE' AND "minutes" = 0 AND "days" > 0)))
);
CREATE INDEX "employee_absences_employeeId_startDate_idx" ON "employee_absences"("employeeId", "startDate");
ALTER TABLE "employee_absences" ADD CONSTRAINT "employee_absences_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "employee_payroll_items" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "concept" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "employee_payroll_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_payroll_items_check" CHECK ("amount" > 0 AND "kind" IN ('EARNING', 'DEDUCTION')
      AND "month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
CREATE INDEX "employee_payroll_items_employeeId_month_idx" ON "employee_payroll_items"("employeeId", "month");
ALTER TABLE "employee_payroll_items" ADD CONSTRAINT "employee_payroll_items_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
