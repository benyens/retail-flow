-- Ventas sin conexión: clave que genera la caja para no registrar dos veces la misma venta,
-- hora real de la venta y lo que no calzó al registrarla (para revisar).
ALTER TABLE "sales_documents" ADD COLUMN "clientId" TEXT;
ALTER TABLE "sales_documents" ADD COLUMN "offlineAt" TIMESTAMP(3);
ALTER TABLE "sales_documents" ADD COLUMN "offlineIssues" JSONB;
CREATE UNIQUE INDEX "sales_documents_clientId_key" ON "sales_documents"("clientId");
