-- Descuentos en ventas (por línea, con tope para cajeros) y costo unitario al vender.
ALTER TABLE "sales_lines" ADD COLUMN "discountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "sales_lines" ADD COLUMN "unitCost" DECIMAL(12,2);
ALTER TABLE "sales_documents" ADD COLUMN "discountTotal" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "sales_documents" ADD COLUMN "discountReason" TEXT;
ALTER TABLE "companies" ADD COLUMN "maxCashierDiscountPct" DECIMAL(5,2) NOT NULL DEFAULT 5;
