-- Historial de stock por producto (y reportes que buscan por producto): las líneas de
-- inventario no tenían índices; con cada venta crecen y la búsqueda por producto recorría la tabla.
CREATE INDEX "inventory_lines_variantId_idx" ON "inventory_lines"("variantId");
CREATE INDEX "inventory_lines_movementId_idx" ON "inventory_lines"("movementId");
