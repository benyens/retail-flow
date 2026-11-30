# AGENTS.md

Contexto para agentes de código (Codex, Claude Code, Cursor, etc.) trabajando en este repo. Leer esto antes de tocar nada.

## Qué es esto

`retail-flow`: un ERP/POS para comercio minorista chileno. Dos partes:

- **`/` (raíz)** — Frontend: React + Vite + TypeScript + shadcn/ui + TanStack Query. Generado originalmente con Lovable.
- **`/server`** — Backend: Node.js + Fastify + Prisma + PostgreSQL. Construido desde cero para implementar exactamente el contrato que el frontend ya esperaba.

## La regla que nunca se rompe

**`src/api/client.ts` es el contrato. Todo lo demás se adapta a él, nunca al revés.**

El frontend fue diseñado primero contra `MockApiClient` (datos en memoria, `src/api/mockApiClient.ts`). El backend (`server/`) implementa la interfaz `ApiClient` de `src/api/client.ts` exactamente — mismos nombres de método, mismas firmas, mismos shapes de retorno (definidos en `src/types/index.ts`). `src/api/httpApiClient.ts` es la implementación HTTP de esa interfaz.

Si necesitas agregar o cambiar un endpoint:
1. Cambia primero la interfaz en `src/api/client.ts` y los tipos en `src/types/index.ts`.
2. Implementa el método correspondiente en `server/src/modules/.../*.routes.ts` + `*.service.ts`.
3. Implementa el método en `src/api/httpApiClient.ts` llamando a ese endpoint.
4. Si quieres que `MockApiClient` siga funcionando en paralelo, actualízalo también (no es obligatorio, pero evita romper el modo mock).

Nunca agregues un método a `HttpApiClient` que no esté en `ApiClient`. Nunca lo dejes fuera si está en `ApiClient` — usa `notImplemented("nombreDelMetodo")` (ver el patrón ya usado ahí) si de verdad no está implementado todavía, nunca lo omitas silenciosamente.

## Cómo correr esto

```bash
# Backend
cd server
cp .env.example .env          # editar DATABASE_URL si hace falta
npm install
npm run prisma:generate
npm run prisma:migrate -- --name <algo>
npm run prisma:seed
npm run dev                    # puerto 3000

# Frontend (otra terminal, desde la raíz)
npm install
# .env.local con VITE_USE_MOCK=false y VITE_API_BASE_URL=http://localhost:3000
npm run dev                    # puerto 8080
```

Usuario de seed: `admin@retailflow.local` / `admin1234`.

Para volver al modo mock (sin backend): `VITE_USE_MOCK=true` o borrar `.env.local`.

## Estructura del backend (`server/src/modules/`)

Cada módulo sigue el mismo patrón: `X.service.ts` (lógica de negocio + Prisma) + `X.routes.ts` (Fastify + Zod + wiring de permisos). Los servicios nunca importan Fastify; las rutas nunca hacen queries directas a Prisma.

- `auth/` — login/logout/refresh/change-password. JWT de 12 h con claim `authTime`; `/auth/refresh` emite uno nuevo hasta 7 días desde el login (`MAX_SESSION_SECONDS`). El cliente renueva cuando quedan < 4 h (`utils/session.ts`, `httpApiClient.maybeRefresh`, `AppContext`). Login: límite 10/min por IP y 5/min por cuenta, correo sin distinguir mayúsculas, tiempo constante exista o no la cuenta. `users.tokensValidAfter` invalida los JWT emitidos antes de un cambio o reset de contraseña (lo revisa `plugins/auth.ts`).
- `lookups/` — branches, cash registers, product categories (listas simples).
- **Listas de precios por local**: `Branch.priceListId` (null = lista NORMAL `isDefault`). `branchPriceListId` (servidor `catalog/price-list.ts`, cliente `utils/prices.ts`) resuelve la lista. El POS cobra y `createSale` valida contra esa lista; sin precio ahí no se vende ahí. `GET /variants?branchId&assortment=1` = surtido del local (precio en su lista o stock ≠ 0). `PriceList.type` ya no es único: puede haber varias NORMAL; la MAYORISTA sigue siendo una.
- `organization/` — empresa (datos del comprobante), alta/edición de sucursales y cajas, solo ADMIN. Una sucursal nueva trae `Caja 1` y se asigna a todos los ADMIN activos; no se desactiva una caja o sucursal con sesiones abiertas (409).
- `catalog/` — products, variant groups, variants, `createQuickProduct`, precios, escalones mayoristas. `import.service.ts`: carga masiva (`POST /catalog/import`, ADMIN/MANAGER, hasta 500 filas por envío, `dryRun` para revisar). Busca por SKU y si no por código de barras; crea producto + grupo "Única" + variante, o actualiza solo los campos que trae la fila. El precio va a la lista elegida, el costo a `lastPurchaseCost` y el stock del archivo **reemplaza** el del local (bloquea la fila con `FOR UPDATE`, aplica la diferencia con `increment` y deja un movimiento ADJUSTMENT `CatalogImport`). Cada lote es una transacción. **Precios en bloque** (`bulkSetPrices`, `POST /variant-prices/bulk`, ADMIN/MANAGER, hasta 3000): precios explícitos calculados en el cliente, aplicados en un solo `UPDATE … FROM unnest(...)` que exige `price = from` (el precio que se vio): solo cambia precios que ya existen y no pisa uno cambiado entretanto (vuelve en `skipped`). Mueve `changedAt` (UTC) y deja una auditoría `BULK_SET_PRICE` con la lista.
- `stock/` — inventario, movimientos, ajustes. `transfer.service.ts`: traslados entre locales (`StockTransfer`, IN_TRANSIT → RECEIVED/CANCELLED; el stock sale al enviar y entra al recibir, con faltantes). `count.service.ts`: toma de inventario (`StockCount`, un conteo OPEN por local; al aplicar suma `contado − systemQuantity`, la foto del stock al contar, para no pisar ventas hechas mientras se contaba). `lot.service.ts`: **vencimientos** (`StockLot`, de una línea de factura con `expiryDate` o anotado a mano). Las ventas no descuentan lotes: lo que queda se estima repartiendo el stock del local desde el lote más nuevo (`checkedAt ?? createdAt`; lo que entró primero se vendió primero, y lo anotado o ajustado a mano cuenta como recién revisado). Dar de baja (`POST /stock-lots/:id/write-off`) baja el lote con `UPDATE … WHERE quantity >= x` y el stock con `updateMany gte`, y deja un ADJUSTMENT `StockLot`; ajustar (`PUT`) no toca el stock; cerrar quita el aviso. Inicio usa `summary` (vencidos y 7 días).
- `cash/` — sesiones de caja, cierre con arqueo, movimientos. Abrir y cerrar aceptan `count` opcional (billetes y monedas: 20000…10; `DENOMINATIONS`) que tiene que sumar exactamente el monto (422 si no) y queda en `CashSession.openingCount`/`closingCount`. `GET /cash-sessions?branchId&from&to` (ADMIN/MANAGER): cierres por día de cierre en Chile con ventas, esperado, contado y diferencia. El resumen (`/cash-sessions/:id/summary`) trae además caja, local y quién la abrió, y `totalCardCount`. **Cuadratura de tarjetas**: el cierre acepta `cardDeclared` (total de la máquina, pesos enteros, opcional); con la sesión bloqueada calcula lo cobrado con tarjeta según el sistema (pagos CARD de documentos ISSUED de la sesión, notas de crédito en negativo: una devolución a tarjeta queda en la sesión de la venta original) y guarda `cardExpected`, `cardCount`, `cardDeclared` y `cardDifference` (máquina − sistema; null si no se anotó). Los cierres anteriores a la migración `20261130170000_card_reconciliation` no tienen estos campos.
- `sales/` — checkout del POS, anulación, notas de crédito, DTE stub. `customer-account.service.ts`: **fiado** (cuenta corriente). `Customer.creditLimit` (null = sin fiado) y `Customer.balance` (deuda; negativa = saldo a favor) se mueven solo con UPDATE atómicos: el cargo de una venta `ACCOUNT` es `balance + x WHERE balance + x <= creditLimit` (dos ventas simultáneas no pasan el cupo) y el abono `balance - x WHERE balance >= x`. Cada movimiento queda en `customer_account_entries` con `balanceAfter`. Abono en efectivo: exige la caja abierta propia, suma `expectedCash` y crea un `CashMovement` IN `ACCOUNT_PAYMENT`. Una venta fiada solo se devuelve a la cuenta (`refundMethod: ACCOUNT`, 409 si no) y anularla revierte el cargo. Cupo y ajustes: ADMIN/MANAGER.
- `purchases/` — proveedores, facturas de compra (aplica stock al crear, no hay paso de "recepción" separado). **Cuentas por pagar** (`payables.service.ts`): `PurchaseInvoice.dueDate` y `paidAmount`; `createPurchase` acepta `payment` (por defecto pagada al contado, como antes; `paid:false` = a crédito, sin fecha vence a 30 días) y `expiryDate` opcional por línea (crea un `StockLot`). Los pagos (`SupplierPayment`, `POST /purchases/:id/payments`) suben `paidAmount` con `UPDATE … WHERE paidAmount + x <= total` (dos pagos a la vez no pagan de más); en efectivo con `sessionId` salen de la caja propia (`CashMovement` OUT `SUPPLIER_PAYMENT`). `GET /payables` lista con saldo (`paidAmount < total` vía `fields.total`). La migración dio por pagadas las facturas anteriores. `GET /purchases/last-suppliers`: último proveedor de cada producto en las sucursales del usuario (`DISTINCT ON`).
- `expenses/` — **gastos del local** (`Expense`: categoría, monto, día, medio; solo ADMIN/MANAGER; se crean y borran, no se editan) y **resultado del mes** (`GET /reports/results?branchId&month=AAAA-MM`): ganancia bruta igual que `getProfitReport` (venta neta − costo; lo vendido sin costo no entra) − gastos registrados − movimientos de caja OUT `PETTY_CASH_EXPENSE`/`BONUS_AGUINALDO` (ya salieron de la caja, no se registran dos veces; los adelantos no cuentan). Devuelve el mes pedido y los 5 anteriores; ventas y caja por mes en horario de Chile, gastos por su día.
- `sales/quote.*` — **cotizaciones** (`Quote` + `QuoteLine`, `number` correlativo con `autoincrement`). Cualquier usuario del local (AccessService: `branchId` y regla `/quotes/:id`). El servidor pone los precios igual que `createSale` (lista del local, mayorista por grupo) y del cliente solo toma cantidades y descuentos; el cajero tiene su tope de descuento también aquí. No mueven stock ni caja. Estados OPEN/SOLD/CANCELLED; "vencida" = OPEN con `validUntil` pasado (se calcula). `createSale` acepta `quoteId` y en la misma transacción la marca SOLD (`updateMany … status OPEN, mismo local`; si no calza, la venta pasa igual). `deleteVariant` rechaza variantes que aparecen en cotizaciones.
- `sales/promotion.*` — **promociones automáticas** (`Promotion` + `PromotionItem` (variantes) o `categoryId` + `PromotionBranch` (sin filas = todos los locales)): `BUY_X_PAY_Y` (lleve N pague M), `X_FOR_PRICE` (N por $X) y `PERCENT_OFF`, con fechas en horario de Chile y pausa. El cálculo vive en **`server/src/shared/promotion-engine.ts`**, que importa tal cual el frontend (`src/utils/promotions.ts`): solo precio NORMAL, una promo por producto (gana la que más descuenta) y grupos de N unidades enteras de la más cara a la más barata. `createSale` lo recalcula: lo que cubre la promoción no cuenta para el tope del cajero ni exige motivo (si no viene, queda "Promoción: …"), y guarda `SalesLine.promotionId`/`promoDiscount`. Administran ADMIN/MANAGER (el encargado solo en sus locales, nunca "todos"); `GET /promotions/active?branchId` lo lee cualquier usuario del local. Una promoción usada no se borra (409), se pausa.
- `employees/` — CRUD básico.
- `users/` — CRUD y reset de contraseña (`POST /users/:id/password`), solo ADMIN. Un ADMIN no puede quitarse el rol ni desactivarse, y siempre queda al menos un ADMIN activo (409).
- `reports/` — `getProfitReport` (`GET /reports/profit`): venta neta sin IVA − costo; el costo sale de `SalesLine.unitCost` (copiado de `lastPurchaseCost` al vender) o, en ventas antiguas, del último costo actual (`costEstimated`). `reorder.service.ts` (`GET /reports/reorder?branchId&days&coverDays`): pedido sugerido = `max(stock mínimo, ceil(venta diaria × coverDays)) − stock − en traslado`, agrupado por el último proveedor (primero compras del local). Reporte de ventas (totales con `groupBy` en la base, documentos paginados con `offset/limit`, límites de día en horario de Chile con `chileDayStart`), `getDashboard` para `/inicio`, `AuditService` y auditoría. `patterns.service.ts` (`GET /reports/sales-patterns?branchId&from&to`, ADMIN/MANAGER, hasta un año): boletas y venta por día ISO × hora en horario de Chile (sin notas de crédito) y por cajero/a (`createdBy`): boletas, venta, ticket promedio, descuentos manuales (`discountAmount − promoDiscount`), promociones, devoluciones, anuladas y faltantes de los cierres de las sesiones que abrió. `dead-stock.service.ts` (`GET /reports/dead-stock?branchId&days`, ADMIN/MANAGER, 15–365 días): productos con stock en el local sin ventas (boletas/facturas ISSUED) hace `days` días o nunca, que además llegaron hace más de `days` días (primera entrada = primer movimiento que subió el stock: compra, traslado, ajuste, importación; sin movimientos cuenta como antiguo). Capital = stock × `lastPurchaseCost`, valor a precio de la lista del local, último proveedor y `soldElsewhere` (ventas netas del período en los otros locales del usuario). `backup.service.ts` (`GET /backup?from&to`, solo ADMIN, hasta un año, 3 por minuto por usuario, auditoría `EXPORT_BACKUP`): hojas `{ name, columns: [{ header, kind }], rows }` (filas como arreglos para que el JSON pese poco; `kind` = text/number/money/date/datetime, fechas como texto "AAAA-MM-DD HH:MM" en horario de Chile). Maestros completos (productos con costo y una columna por lista con precios, tramos mayoristas, clientes, proveedores), stock de los locales del usuario y del rango ventas + detalle, compras, gastos, movimientos y cierres de caja y fiado de esos locales. Rechaza (422) más de `MAX_SALE_LINES` líneas de venta.
- `plugins/audit-trail.ts` — audita mantenedores (catálogo, mayoristas, categorías, proveedores, empleados, clientes) por ruta, con antes/después. Si agregas una ruta de mantenedor, súmala a `RULES`; ventas, caja, stock, compras, precios y usuarios se auditan dentro de sus servicios.

`prisma/schema.prisma` es la fuente de verdad del modelo de datos. Cada modelo está mapeado 1:1 contra los tipos de `src/types/index.ts` (mismos nombres de campo) — si un DTO no calza exacto con el tipo del frontend, es un bug.

## Cosas específicas de este dominio que hay que respetar

- **`WholesaleTier` (escalón mayorista) es por `variantGroupId`, no por variante individual.** Comprar 6+ unidades combinando distintas variantes del mismo grupo activa el precio mayorista. No lo cambies a "por SKU" sin entender esto.
- **IVA asimétrico a propósito**: en ventas, `unitPrice` ya incluye IVA (19%, se calcula el neto hacia atrás). En compras, `unitCost` es neto y el IVA se suma encima. Es como llegan las boletas/facturas reales en Chile — no es un bug.
- **DTE (documentos tributarios) es un stub**: `providerName: "INTERNAL_STUB"`, se acepta al instante, sin conexión real al SII. No asumas que hay integración real.
- **`createPurchase` aplica stock inmediatamente** al crear la factura — no hay un paso de "recepción" separado en el contrato actual de `ApiClient`.
- **Nunca hagas `delete` directo sobre `Product` o `Variant`** sin pasar por el servicio — `deleteProduct`/`deleteVariant` chequean si hay variantes/ventas asociadas y rechazan con 409 sugiriendo desactivar (`isActive: false`) en su lugar.

- **Descuentos del POS**: `SalesLine.subtotal` ya viene descontado (`precio × cantidad − discountAmount`) y `createSale` lo valida. El tope del cajero es `Company.maxCashierDiscountPct`, por línea (`ceil(bruto × tope / 100)`); MANAGER/ADMIN sin tope. El cálculo del carrito vive en `src/utils/discounts.ts` (el descuento al total se reparte en pesos enteros entre las líneas). Las notas de crédito devuelven lo pagado, no el precio de lista.
- **Autorización de descuentos** (`sales/discount-approval.*`): si el cajero supera su tope, un MANAGER/ADMIN con acceso al local escribe su contraseña en la misma caja (`POST /discount-approvals`, solo CASHIER, límite 5/min por quien autoriza y 10/min por cajero). No es una sesión ni un tercer nivel de permisos: crea un `DiscountApproval` de un uso, a nombre del cajero y del local, que vence a los 15 min y cubre `maxExcess` pesos por sobre el tope (suma de `descuento − ceil(bruto × tope / 100)` de cada línea; `cashierExcess` en `utils/discounts.ts`). `createSale` lo reclama con `updateMany … usedAt: null, expiresAt > now, maxExcess >= exceso` dentro de la transacción. Auditoría `APPROVE_DISCOUNT` a nombre de quien autoriza; `SALE_DISCOUNT` guarda `approvedBy`.

## Concurrencia — no reintroduzcas estos bugs

Ya se encontraron y corrigieron 5 race conditions reales (documentadas en `server/README.md`, sección "Pasada de hardening"). Si tocas código de stock o caja:

- **Nunca hagas `findUnique` → calcular → `update`** para modificar `Stock.quantity` o `CashSession.expectedCash`. Usa siempre los operadores atómicos de Prisma: `{ increment: N }` / `{ decrement: N }`.
- Para descuentos que deben poder **fallar si no alcanza** (ej. vender más stock del disponible), usa `updateMany` con la condición en el `WHERE` (`quantity: { gte: N }`) y revisa `result.count === 0` — no valides con una lectura previa separada.
- Traslados y conteos cambian de estado con `updateMany where status = …` y revisan `count === 0` (409) antes de mover stock: así se impide recibir dos veces o aplicar y anular a la vez.
- `openCashSession` usa una transacción `Serializable` a propósito (evita abrir dos sesiones de caja simultáneas para la misma caja registradora). No la bajes a un nivel de aislamiento menor sin entender por qué está ahí.

## Verificación

Además de tipos, existe una prueba de integración: desde `server`,
`npm run test:smoke` sobre una base de desarrollo migrada y con seed.
Crea registros SMOKE y los conserva. Fue ejecutada en PostgreSQL 16 el
2026-09-13; no cubre navegador ni concurrencia.

```bash
cd server && npx tsc --noEmit    # backend
npx tsc -p tsconfig.app.json --noEmit   # frontend, desde la raíz
```

Corre ambos después de cualquier cambio. Hay más pruebas de integración en `server` (todas sobre una base migrada con seed): `npm run test:security`, `test:sessions`, `test:features` (traslados, descuentos y su autorización, ganancia y toma de inventario; crea sucursales y usuarios `FEAT-…`) y `test:extras` (importación de catálogo, fecha de cambio de precios, fiado, pedido sugerido, cuentas por pagar, gastos con resultado del mes, vencimientos, precios en bloque, conteo de caja, cotizaciones, promociones, ventas por hora y cajero, respaldo, productos sin movimiento y cuadratura de tarjetas; registros `EXT-…`). La generación Prisma, migración inicial y seed ya se verificaron contra PostgreSQL 16 local el 2026-09-13. Reporta cualquier fallo de migración o runtime aunque TypeScript pase.

## Interfaz en celular

- `MainLayout`: en `md` y más el `Sidebar` va fijo; en celular hay una barra superior con ☰ que abre el mismo `Sidebar` dentro de un `Sheet`. No vuelvas a poner un ancho fijo visible siempre.
- `POSPage`: en celular muestra un panel a la vez (`mobilePanel`: productos/carrito) con barra inferior; en escritorio ambos lado a lado. Totales y **Pagar** quedan fijos al fondo del carrito.
- Las páginas secundarias se cargan con `React.lazy` (ver `App.tsx`); `main.tsx` recarga una vez si tras un deploy falta un fragmento.
- Diálogos (`components/ui/dialog.tsx`) limitan alto y ancho al viewport y hacen scroll interno.
- Verificación visual: `/home/claude/qa/shots.py` (no versionado) o cualquier Playwright con `devices['iPhone 13']` y 1366×800.

## Funciones recientes (frontend)

- `/inicio` (`DashboardPage`): ADMIN/MANAGER entran ahí; CASHIER va a `/pos`. Con más de una sucursal hay pestaña "Todas las sucursales" (`GET /reports/overview`, usa las sucursales del usuario) con fila por sucursal.
- `/admin/sucursales` (`OrganizationPage`, solo ADMIN): empresa, sucursales y cajas. En Usuarios, "Acceso" edita rol y sucursales de un usuario existente.
- Cajas: el CASHIER elige sucursal y caja al entrar. ADMIN/MANAGER solo sucursal; `RegisterGate` pide caja en `/pos`, `/pos/movimientos` y `/pos/cerrar` y muestra quién tiene cada una abierta (`GET /cash-sessions/open`). Nadie vende en una sesión que abrió otra persona (409 en `createSale`); un supervisor sí puede revisarla y cerrarla.
- Stock mínimo por sucursal (`Stock.minQuantity`, `PUT /stock/minimum`); "por reponer" = `isLowStock` en `utils/stock.ts`. `StockPage` acepta `?filtro=reponer|sin-stock`.
- `BarcodeScanButton`: `BarcodeDetector` nativo o `@zxing/browser` cargado bajo demanda. `vercel.json` permite `camera=(self)`.
- `/comprobante/:id` (`ReceiptPage`, fuera de `MainLayout`): imprime 58/80 mm y comparte texto. Dice explícitamente que no es documento tributario.
- Tablas → tarjetas en celular: clase `table-cards` en `<table>` + `data-label` en cada `<td>` (`index.css`). `data-label=""` = celda de acciones.
- Listado de facturas usa `searchPurchases` (filtros y paginación en el servidor); `getPurchases` queda para usos internos.
- `/admin/traslados` (`TransfersPage`), `/admin/inventario[/:id]` (`StockCountPage`) y `/admin/ganancia` (`ProfitPage`), solo ADMIN/MANAGER. `components/ProductPicker.tsx` es el buscador compartido: Enter con código exacto (barras o SKU) agrega directo (pistolas lectoras), `5*código` indica cantidad, y tiene botón de cámara. En el conteo se ofrece todo el catálogo permitido del local (no solo su surtido).
- `/admin/importar` (`ImportCatalogPage`, botón en Catálogo): lee la primera hoja con `xlsx` (cargado bajo demanda). Los CSV se decodifican como UTF-8 o Windows-1252 y se leen con `raw: true` para que "1.290" no se convierta en 1,29; `utils/catalogImport.ts` reconoce encabezados de otros sistemas, interpreta números chilenos y marca SKU/códigos repetidos en todo el archivo antes de enviar por lotes de 200.
- `/admin/etiquetas` (`LabelsPage`) arma la lista (búsqueda/escaneo, categoría completa o precios cambiados desde una fecha: `SalesVariantPrice.changedAt`, que solo se mueve si el precio cambió de verdad) y la deja en localStorage; `/etiquetas/imprimir` (`LabelsPrintPage`, fuera de `MainLayout`) la imprime en mm: A4 3×8 (70×37), A4 2×5 (105×57) o rollo 50×30, con opción de empezar a mitad de hoja. `utils/barcode.ts` dibuja EAN-13/UPC-A/EAN-8 y Code 128 sin dependencias (verificado decodificando con zxing); el SVG solo lleva números, nunca el texto del código. `codeCandidates` hace que el POS y el buscador reconozcan un UPC-A con o sin el 0 inicial.
- Fiado en el frontend: `PaymentDialog` recibe `account` (cliente con cupo) y agrega "Fiado" hasta lo disponible; el POS muestra deuda/disponible del cliente elegido y "Abonar" (`AccountPaymentDialog`, en efectivo con la caja propia). `/admin/clientes` (`CustomersPage`): deudas, cupo, cartola, abonos sin efectivo, ajustes (saldo de la libreta) y estado de cuenta por WhatsApp. `CreditNoteDialog` fija "Fiado" si la venta fue fiada. Inicio muestra el fiado por cobrar (`Dashboard.receivables`).
- `/admin/pedido` (`ReorderPage`): pedido sugerido por proveedor, cantidades editables, copiar/WhatsApp/CSV por proveedor.
- `/admin/horarios` (`SalesPatternsPage`, "Ventas por hora y cajero"): tarjetas (boletas, venta, ticket promedio, momento más fuerte), mapa de calor día × hora (boletas o monto, scroll propio en celular), barras por hora y tabla por cajero/a con CSV.
- `/admin/sin-movimiento` (`DeadStockPage`, "Sin movimiento"): período 30 días–1 año, categoría, búsqueda, tarjetas (productos, plata detenida a costo, a precio de venta, cuántos se venden en otro local), tabla con selección y CSV. "Liquidar con promoción" navega a `/admin/promociones` con `state.promotionPreset` (`PromotionPreset`: % 30, los productos elegidos activos, el local, 30 días) y `PromotionsPage` abre el diálogo ya armado una vez (limpia el state).
- `/admin/respaldo` (`BackupPage`, solo ADMIN, "Respaldo en Excel"): períodos rápidos, qué trae cada hoja y descarga. `utils/backup.ts` arma el .xlsx en el navegador con `xlsx` bajo demanda: hoja "Resumen" + una por tema, fechas convertidas a números de serie de Excel calculados en UTC (`excelSerial`, así la zona horaria del PC no las corre) con formato `dd-mm-yyyy hh:mm`, montos con `"$"#,##0`, textos como texto (códigos y folios no pierden ceros), anchos y autofiltro.
- `/admin/promociones` (`PromotionsPage`): vigentes/programadas/terminadas/pausadas, lo vendido con cada una, crear/editar (productos con `ProductPicker` o categoría, locales, fechas), pausar y eliminar si no se usó. En el POS: `applyDiscounts(…, promoMap)` pone primero el descuento de la promo (`PricedLine.promoDiscount`, que `cashierExcess` descuenta del tope), la línea muestra "Promo …" y la lista de productos la marca. El comprobante muestra la promo por línea.
- `/cotizaciones` (`QuotesPage`, en el grupo POS del menú, todos los roles), `/cotizaciones/nueva[?desde=id]` y `/cotizaciones/:id` (`QuoteEditorPage`: cliente registrado vía datalist o nombre libre, validez 7/15/30 días, `ProductPicker`, precios con `recalculateCart` como el POS, descuentos con el tope del cajero, imprimir, WhatsApp, copiar, duplicar, anular). `/cotizacion/:id/imprimir` (`QuotePrintPage`, A4, fuera de `MainLayout`). "Cargar en la caja" deja la cotización en sessionStorage (`utils/quotes.ts`, `pos_quote`) y el POS la carga una vez con precios y stock de hoy (los descuentos se mantienen si la cantidad alcanza; motivo "Cotización N° X") y manda `quoteId` al cobrar.
- Cuadratura de tarjetas en el frontend: sección "Tarjetas" en Cierre de caja (sistema con N pagos, total de la máquina opcional con `parsePesos`, diferencia con `cardDifferenceLabel` de `utils/cash.ts` y aviso de qué revisar), fila en la confirmación y en la tarjeta de caja cerrada; en `/cierre/:id`, en el detalle y la tabla de `/admin/cierres` ("Tarjetas: −$1.000"; "Solo con diferencia" también filtra por tarjetas) y columnas en el CSV.
- Caja: `components/CashCounter.tsx` (− / + por denominación, Enter pasa a la siguiente) en Cierre de caja (el contado parte vacío; antes venía con lo esperado y bastaba con apretar Cerrar) y, opcional, al abrir en el POS. Tras cerrar ofrece "Imprimir cierre": `/cierre/:id` (`CashClosePrintPage`, fuera de `MainLayout`, 58/80 mm, conteo y firmas). `/admin/cierres` (`CashClosingsPage`): historial con faltantes/sobrantes, detalle y CSV. `utils/cash.ts` (`draftToCount`, `countTotal`, `differenceLabel`).
- `/admin/precios/actualizar` (`BulkPricePage`, botón en Precios): filtra por lista, categoría, último proveedor o búsqueda; reglas subir/bajar %, sumar/restar monto o costo + recargo % con IVA (`utils/pricing.ts`: `roundPrice` redondea hacia arriba a $10/$50/$100 o a terminación 90/990). Vista previa con margen, precio a mano por fila, excluir filas, aviso bajo costo; al aplicar vacía la regla (no se aplica dos veces) y ofrece mandar los productos a Etiquetas (`addToLabelQueue`).
- `/admin/vencimientos` (`ExpiryPage`): por revisar (vencidos y próximos N días), vencidos, todos; dar de baja, ajustar, quitar aviso y anotar a mano (`ProductPicker`). Ingresar factura tiene "Vence" (opcional) en cada línea, y sus líneas son `table-cards` en celular (antes el costo quedaba cortado). Inicio avisa vencidos y lo que vence en 7 días (`Dashboard.expiring`).
- `/admin/gastos` (`ExpensesPage`): resultado del mes (tarjetas, "Cómo se calcula", gastos por categoría, últimos 6 meses), lista de gastos con filtro y CSV, "Agregar gasto" y "Copiar del mes anterior" (mismo día con `sameDayIn`, marca los ya copiados). Utilidades en `utils/expenses.ts` (`parsePesos` acepta "350.000").
- `/admin/por-pagar` (`PayablesPage`): saldo por proveedor, vencidas, pagar (total o parcial, opcionalmente desde la caja), historial y cambio de vencimiento. El ingreso de facturas pregunta si quedó pagada o a crédito. Inicio avisa facturas vencidas (`Dashboard.payables`).
- `formatCurrency` muestra los negativos como `−$9.000` (Intl es-CL daría `$-9.000`).
- Instalar dependencias del frontend en entornos sin acceso a `cdn.sheetjs.com` falla por `xlsx`; en Vercel funciona normal.

## Qué NO hacer

- No cambies el nombre de un campo en `src/types/index.ts` sin propagar el cambio al schema de Prisma, los DTOs de los servicios, y `httpApiClient.ts`. Los tres tienen que decir lo mismo.
- No agregues autenticación/autorización distinta a los dos niveles que ya existen: `fastify.authenticate` (cualquier rol logueado) y `fastify.authorize(['ADMIN', ...])` (roles específicos). No inventes un tercer mecanismo.
- No toques `AppContext.tsx` para "simplificar" el manejo del token: la sesión se lee de localStorage **antes del primer render** (`readStoredAuth` como inicializador de `useState`). Si se mueve a un `useEffect`, al recargar cualquier ruta protegida la app redirige a /login y pierde la página. El evento `auth:expired` (lo emite `httpApiClient` ante un 401 con sesión) limpia la sesión y muestra un aviso.
- No conectes un proveedor real de DTE/SII sin que te lo pidan explícitamente — hoy es un stub a propósito y punto de extensión documentado, no una tarea pendiente implícita.

## Deploy (demo)

- `server/scripts/start-cloud.mjs` valida env, normaliza `DATABASE_URL` de Neon, reintenta `migrate deploy` y opcionalmente corre el seed (`SEED_ON_START=true`). No lo simplifiques: cada paso cubre una falla real de Neon/Render.
- `CORS_ORIGINS` es obligatorio en producción (la app no arranca sin él). `trustProxy` confía solo en `TRUST_PROXY_HOPS` proxies (por defecto 1, Render); no lo cambies a `true`, porque permitiría falsear la IP con `X-Forwarded-For` y saltarse el límite de login.
- Contraseñas: mínimo 10 caracteres (`passwordSchema` en `auth.routes.ts`), bcrypt costo 12. El frontend usa el mismo mínimo.
- El frontend usa `VITE_API_BASE_URL` (sin `/api/v1`); en build de producción sin ella falla con mensaje explícito, nunca cae a localhost.
- Credenciales `admin@pos.cl`/`admin123` son solo del modo mock.
