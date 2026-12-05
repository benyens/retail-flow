-- Datos tributarios que pide cualquier proveedor de boleta y factura electrónica:
-- giro, actividad económica y comuna del emisor; comuna, ciudad y código SII de cada
-- sucursal; giro y comuna del cliente (receptor de facturas).
ALTER TABLE "companies" ADD COLUMN "giro" TEXT;
ALTER TABLE "companies" ADD COLUMN "acteco" TEXT;
ALTER TABLE "companies" ADD COLUMN "comuna" TEXT;
ALTER TABLE "companies" ADD COLUMN "city" TEXT;
ALTER TABLE "companies" ADD CONSTRAINT "companies_acteco_check" CHECK ("acteco" IS NULL OR "acteco" ~ '^[0-9]{6}$');

ALTER TABLE "branches" ADD COLUMN "comuna" TEXT;
ALTER TABLE "branches" ADD COLUMN "city" TEXT;
ALTER TABLE "branches" ADD COLUMN "siiCode" TEXT;
ALTER TABLE "branches" ADD CONSTRAINT "branches_sii_code_check" CHECK ("siiCode" IS NULL OR "siiCode" ~ '^[0-9]{1,9}$');

ALTER TABLE "customers" ADD COLUMN "giro" TEXT;
ALTER TABLE "customers" ADD COLUMN "comuna" TEXT;
ALTER TABLE "customers" ADD COLUMN "city" TEXT;
