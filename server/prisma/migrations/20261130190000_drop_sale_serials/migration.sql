-- La caja ya no pide números de serie al vender (era demasiado engorroso): se quitan la opción
-- del producto y las series de las líneas de venta. La garantía por meses y los reclamos siguen.
DROP INDEX IF EXISTS "sales_lines_serialNumbers_idx";
ALTER TABLE "sales_lines" DROP COLUMN IF EXISTS "serialNumbers";
ALTER TABLE "products" DROP COLUMN IF EXISTS "requiresSerial";
