# Revisión de seguridad — 2026-09-14

Revisión del código y pruebas del entorno local PostgreSQL 16. No constituye una certificación ni una prueba de penetración completa.

## Cambios aplicados

- El backend verifica firma HS256 y consulta usuario activo, rol y sucursales actuales en cada petición. Una degradación de rol o desactivación surte efecto aunque exista un JWT anterior.
- Se verifica sucursal de recursos accedidos por ID, además de filtros del cliente. Un cajero opera su propia sesión de caja. La interfaz oculta acciones administrativas y el servidor las rechaza independientemente de ella.
- Precios y subtotales de venta se contrastan con catálogo y escalones por grupo. El cajero no puede forzar precio manual. Se rechazan variantes repetidas y valores numéricos no finitos.
- Devoluciones concurrentes bloquean la venta original, descuentan cantidades ya devueltas y evitan devolver dos veces. Anular después de una devolución se rechaza. Ventas, cierre y movimientos bloquean la sesión; stock mantiene operaciones atómicas y movimientos con cantidades anteriores/posteriores reales.
- Login limitado a 10 intentos/minuto por IP. CORS usa una lista explícita de orígenes y permite los métodos requeridos por el cliente. Producción rechaza secretos JWT débiles/de ejemplo.
- Auditoría transaccional ampliada a compras, precios individuales, stock, ventas, devoluciones, caja y cambios de acceso. Consulta y exportación exclusivas de ADMIN. Cache de consultas vaciada al cambiar de usuario.
- Dependencias actualizadas (Fastify 5, React Router 7, Vite 7). SheetJS procede del paquete oficial 0.20.3, según su [documentación de instalación](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/). Los lockfiles fijan la resolución verificada.
- Exportaciones CSV neutralizan fórmulas y escapan celdas. Importación de precios/mayoristas limita tamaño de archivo. Credenciales mock se muestran solamente en desarrollo con modo mock explícito.

## Alcance de permisos

| Operación | CAJERO | MANAGER | ADMIN |
| --- | --- | --- | --- |
| Venta y caja propia en sucursal asignada | Sí | Sí | Sí |
| Compras, precios, reportes, ajustes | No | Sí | Sí |
| Anulación y notas de crédito | No | Sí | Sí |
| Usuarios y auditoría | No | No | Sí |

Los recursos de sucursal respetan las asignaciones también para ADMIN. Catálogo, proveedores y precios siguen siendo globales a la empresa; este diseño no representa aislamiento entre empresas.

## Evidencia

- TypeScript frontend/backend y compilaciones.
- `npm run test:smoke`: compra, IVA, venta, devolución, stock y arqueo sobre PostgreSQL.
- `npm run test:security`: 42 comprobaciones más limitación de login, totales, auditoría y devolución simultánea (una petición aceptada y otra rechazada).
- Navegador: navegación mediante atajos, búsqueda de facturas por RUT, detalle, ingreso mediante F4, bloqueo de atajos dentro de diálogos, precio guardado con Enter, reporte mensual y detalle de productos/pagos, auditoría del precio con valores antes/después.
- Las pruebas conservan datos SMOKE/SECURITY; los usuarios SECURITY quedan inactivos. No ejecutar sobre producción.

## Pasada 2026-11-05

- **Login**: además del límite por IP (10/min), límite por cuenta (5/min) que no depende de la IP; comparación bcrypt siempre (hash ficticio si la cuenta no existe) para no revelar qué correos existen por tiempo de respuesta; correo normalizado (trim + minúsculas). La migración `20261105120000_password_management` normaliza los correos existentes.
- **IP real detrás del proxy**: `trustProxy` confía solo en `TRUST_PROXY_HOPS` saltos (por defecto 1). Antes, con `true`, un atacante podía rotar `X-Forwarded-For` y evadir el límite por IP.
- **Contraseñas**: cambio propio (exige la actual) y reset por ADMIN; mínimo 10 caracteres, bcrypt costo 12. Ambos fijan `tokensValidAfter` y todo JWT anterior recibe 401. Auditoría `CHANGE_OWN_PASSWORD` / `RESET_USER_PASSWORD`.
- **Bloqueo accidental**: un ADMIN no puede quitarse el rol ni desactivarse, y no se puede dejar el sistema sin ADMIN activo (409).
- **Errores**: el manejador global ya no devuelve mensajes internos de Prisma ni trazas; P2002/P2003/P2025 se traducen a 409/404 con mensajes neutros, y los 5xx devuelven "Error interno del servidor" (el detalle queda en los logs).
- **Cabeceras**: la API envía `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, CSP restrictiva, HSTS en producción y `Cache-Control: no-store` en `/api/`. Vercel sirve el frontend con CSP (`script-src 'self'`, `connect-src` limitado a `*.onrender.com`), HSTS, `frame-ancestors 'none'` y `Permissions-Policy`. `bodyLimit` de 1 MB.
- **Frontend**: un 401 con sesión cierra la sesión local y avisa (antes la interfaz quedaba "conectada" sin funcionar); logout revoca el token aunque falle la red local; `noindex` en el HTML.
- Evidencia: `test:smoke`, `test:security` (ahora con límite por cuenta y XFF falsificado) y `test:sessions` pasan; pruebas manuales con curl de cambio/reset de contraseña, 409 de proveedor duplicado sin fuga de Prisma y tiempos de login iguales (~320 ms) para cuentas existentes e inexistentes; Playwright en iPhone 13 y 1366×800.

## Pasada 2026-11-06

- **Renovación de sesión**: `POST /auth/refresh` (autenticado, 20/min) emite un JWT nuevo con rol y sucursales actuales, conservando `authTime`; pasados 7 días desde el login responde `SESSION_TOO_OLD`. Un token revocado o anterior a un cambio de contraseña no puede renovarse. El token anterior no se revoca (evita cortar peticiones en curso) y vence a las 12 h.
- **Auditoría** ampliada a catálogo, mayoristas, categorías, proveedores, empleados, clientes y stock mínimo, con estado antes/después y usuario. Se registra solo tras autenticación, permisos y respuesta exitosa.
- **Paginación en servidor** para reportes de ventas y facturas de compra (máx. 5.000 por exportación) con validación zod de `offset/limit`.
- **Cámara**: `Permissions-Policy: camera=(self)` para el escáner; micrófono, ubicación y pagos siguen bloqueados. La imagen no sale del navegador.
- **Comprobante**: endpoint `GET /sales/:id/receipt` con la misma verificación de sucursal que `/sales/:id`.

## Pasada 2026-11-29 (traslados, descuentos, ganancia, inventario)

- **Descuentos**: el servidor recalcula cada línea (`subtotal = precio × cantidad − descuento`, descuento entero entre 0 y el bruto) y rechaza con 409 lo que no calza; el tope del cajero se lee de la empresa en la base, no del cliente, y se aplica por producto. Motivo obligatorio. Auditoría `SALE_DISCOUNT`. Solo ADMIN cambia el tope (`PATCH /company`); cualquier usuario lo lee en `GET /settings/pos`.
- **Traslados**: solo ADMIN/MANAGER. Enviar y anular exigen acceso al local de origen; recibir, al de destino; ver, a cualquiera de los dos (`AccessService`). El descuento de stock es condicional (`updateMany … quantity >= N`) y los cambios de estado reclaman el traslado con `updateMany where status = IN_TRANSIT`, así que dos recepciones o recibir y anular a la vez no duplican stock (probado en paralelo).
- **Toma de inventario**: un conteo abierto por local; aplicar es una transición condicional `OPEN → APPLIED` y ajusta con `increment` por la diferencia contra lo que había al contar, sin pisar ventas concurrentes.
- **Ganancia**: SQL parametrizado (`$queryRaw` como plantilla, sin concatenar texto), rango validado (máx. 366 días) y, sin `branchId`, solo las sucursales del token.
- **Autorización de descuentos sobre el tope**: la contraseña del encargado se compara con bcrypt (hash ficticio si el id no existe, mismo tiempo de respuesta) y no emite token: solo crea una autorización de un uso, ligada al cajero, al local y a un monto máximo sobre el tope, que vence a los 15 minutos. `createSale` la reclama con un `updateMany` condicional dentro de la transacción (no se reusa, ni la usa otro cajero, ni cubre más de lo autorizado; si la venta falla, queda libre). Límite de 5 intentos por minuto por cuenta que autoriza y 10 por cajero, con 403 (no 401, para no cerrar la sesión del cajero) ante contraseña incorrecta, usuario sin rol o sin acceso al local. La contraseña no queda en el estado del navegador al cerrar el diálogo ni se registra en logs. Límite conocido: el monto que se muestra al encargado lo arma la caja; un cliente adulterado podría pedir más de lo que muestra, pero queda auditado con montos y nombres.
- **Importación de catálogo**: solo ADMIN/MANAGER y con acceso al local del stock (`branchId` lo revisa AccessService); máximo 500 filas por envío dentro del límite de 1 MB; textos y números se validan fila por fila en el servidor y cada lote se guarda en una transacción. El CSV exportable de errores neutraliza fórmulas (`exportCsv`). Auditoría `IMPORT_CATALOG` con cantidades y SKU tocados.
- **Fiado**: el cupo lo fija solo ADMIN/MANAGER y se valida en el mismo UPDATE que sube la deuda (probado con dos ventas simultáneas: entra una). Los abonos no pueden superar la deuda; en efectivo exigen la caja abierta propia del mismo local (AccessService rechaza la de otro cajero) y quedan como movimiento de caja. Lo vendido fiado no se puede devolver en efectivo (409). El PATCH de clientes ignora `creditLimit`/`balance` (Zod descarta campos extra). Auditoría `SET_CUSTOMER_CREDIT`, `ACCOUNT_PAYMENT`, `ACCOUNT_ADJUSTMENT`; `test:extras` cubre todo esto.
- **Cuentas por pagar**: solo ADMIN/MANAGER con acceso al local de la factura (regla `/purchases/:id` de AccessService); el pago no puede superar el saldo, validado en el mismo UPDATE (probado con dos pagos simultáneos); sacar efectivo de una caja exige que sea la caja abierta propia y del mismo local. Auditoría `PAY_SUPPLIER` y `SET_DUE_DATE`.
- **Gastos y resultado** (`/expenses`, `/reports/results`): solo ADMIN/MANAGER; crear y listar pasan por AccessService (`branchId` del cuerpo o la consulta) y borrar revisa que el gasto sea de un local del usuario (403 si no, probado). Montos enteros positivos con tope, mes y fechas validados con Zod; el SQL del resultado usa parámetros (`= ANY(${ids}::text[])`). Crear y borrar quedan en auditoría (`CREATE_EXPENSE`, `DELETE_EXPENSE` con los datos borrados).
- **Ventas por hora y cajero** (`GET /reports/sales-patterns`): solo ADMIN/MANAGER y `branchId` por AccessService (403 probado para cajero y otro local); fechas validadas y máximo un año; SQL con parámetros.
- **IVA del mes** (`GET /reports/vat`): solo ADMIN (MANAGER y CASHIER 403, probado), solo los locales del usuario, mes validado (422). Solo lectura; la tasa de PPM vive en el navegador.
- **Resumen del día** (`GET /reports/day-summary`): ADMIN/MANAGER y `branchId` por AccessService (403 probado para cajero y encargado de otro local), fecha validada (422). Solo lectura.
- **Garantías** (`/warranties/search`, `/warranty-claims`): cualquier rol pero solo sus locales: la búsqueda filtra por `request.user.branchIds` (probado: un encargado de otro local no encuentra la venta), AccessService revisa `branchId`, el local del reclamo en `/warranty-claims/:id` y el de la venta cuando viene `salesLineId` (403 probados al ver, cambiar estado y crear desde una venta de otro local). Textos validados con Zod (largos máximos, fecha de compra no futura); la búsqueda por nombre usa `contains` parametrizado de Prisma. Cambios de estado condicionados al estado leído (carrera probada: uno 200 y otro 409) y auditados.
- **Cuadratura de tarjetas** (`POST /cash-sessions/:id/close`): `cardDeclared` validado con Zod (entero, 0 a mil millones; 422 probado para negativo y decimales). Lo cobrado con tarjeta lo calcula el servidor dentro de la misma transacción del cierre, con la sesión bloqueada (`FOR UPDATE`); el cliente solo manda el total de la máquina. Queda en la auditoría `CLOSE_CASH`.
- **Mermas** (`/stock-losses`): solo ADMIN/MANAGER (cajero 403, probado); registrar y listar pasan por AccessService (`branchId`) y anular revisa el local de la merma (regla `/stock-losses/:id`, 403 probado para un encargado de otro local). Zod valida motivo, cantidades positivas con tope, hasta 100 productos y nota de 300 caracteres; productos repetidos 409. El stock baja con `updateMany … quantity >= x` dentro de la transacción (nunca queda negativo, 409 si no alcanza) y el costo lo pone el servidor (último costo de compra), no el cliente. Anular es `updateMany where voidedAt = null` (dos anulaciones: una 409, probado) y no se pueden anular las bajas que vienen de Vencimientos (409). Auditoría `REGISTER_STOCK_LOSS` y `VOID_STOCK_LOSS`; el SQL del resultado del mes usa parámetros.
- **Productos sin movimiento** (`GET /reports/dead-stock`): ADMIN/MANAGER, `branchId` por AccessService (403 probado para cajero y encargado de otro local), `days` validado 15–365, SQL con parámetros; "se vende en" solo considera los locales del propio usuario.
- **Respaldo en Excel** (`GET /backup`): solo ADMIN (MANAGER y CASHIER 403, probado), únicamente los locales asignados al usuario (probado con un ADMIN de un solo local), rango validado con Zod y máximo un año, 3 descargas por minuto por usuario (429 probado), tope de 60.000 líneas de venta y auditoría `EXPORT_BACKUP` con el conteo de filas. Contiene datos personales de clientes (RUT, teléfono, dirección): la página lo advierte. En el .xlsx los textos van como celdas de texto (no fórmulas), así que un nombre que empiece con `=` no se ejecuta.
- **Promociones** (`/promotions`): crear/editar/pausar/borrar solo ADMIN/MANAGER; el encargado solo con sus locales y nunca "todos los locales" (403 probado). El descuento de promoción lo calcula el servidor con el mismo motor que la caja: lo que el cliente mande de más sigue contando para el tope del cajero (probado: 409 sin autorización). Una promo de otro local, pausada o vencida no aplica (probado). Validación con Zod (tipos, cantidades, % ≤ 90, fechas). Auditoría de cada cambio.
- **Cotizaciones** (`/quotes`): cualquier rol, pero solo en sus locales (AccessService con `branchId` y regla `/quotes/:id`; 403 probado). El precio unitario lo calcula el servidor (el que mande el cliente se ignora, probado) y el cajero no puede pasar su tope de descuento ni en una cotización (409). Validez no puede quedar en el pasado; cantidades, descuentos y textos con tope (Zod). Crear, editar y anular quedan en auditoría.
- **Cierres de caja**: el historial (`GET /cash-sessions`) es solo ADMIN/MANAGER y su `branchId` pasa por AccessService (403 probado para otro local y para cajeros); el detalle y el comprobante usan `/cash-sessions/:id/summary`, que ya tenía regla por sesión. El conteo por denominación se valida con Zod (denominaciones fijas, enteros) y debe sumar el monto declarado.
- **Precios en bloque** (`POST /variant-prices/bulk`): mismos roles que cambiar un precio (ADMIN/MANAGER); hasta 3000 cambios, precios enteros positivos con tope, sin productos repetidos (422); arreglos como parámetros (`unnest(${ids}::text[], …)`), nunca concatenados. Cada precio solo cambia si sigue valiendo lo que se vio (`price = from`): no pisa ediciones simultáneas (probado). Auditoría `BULK_SET_PRICE`. `GET /purchases/last-suppliers` solo mira compras de las sucursales del usuario.
- **Vencimientos** (`/stock-lots`): solo ADMIN/MANAGER; `branchId` pasa por AccessService y `/stock-lots/:id` tiene regla propia (el lote debe ser de un local del usuario; 403 probado). Dar de baja no puede dejar el lote ni el stock bajo cero: ambas condiciones van en el mismo UPDATE (probado con dos bajas simultáneas: una 200 y otra 409). Fechas y cantidades validadas con Zod; anotar, dar de baja, ajustar y cerrar quedan en auditoría.
- **Caja ocupada**: el 409 al abrir una caja ya abierta dice quién la abrió y desde cuándo (antes la cajera veía "Caja cerrada" sin saber por qué no podía abrirla).
- Evidencia: `test:features` (142 checks; incluye clave mala, encargado sin acceso, cajero como autorizador, monto insuficiente, uso por otro cajero, reuso, vencimiento, auditoría y límite de intentos; permisos por local, faltantes, recepción concurrente, tope del cajero, subtotales manipulados, notas de crédito con descuento, 403 de ganancia en local ajeno, conteo con venta intermedia, doble aplicación), `test:smoke`, `test:security` (127) y `test:sessions` pasan. Playwright en iPhone 13 y 1366×800 de los cuatro flujos.

## Límites y próximos trabajos

1. JWT permanece en localStorage; el token expira a las 12 horas. Desde 2026-10-05, logout revoca su hash SHA-256 en PostgreSQL y cada petición comprueba esa revocación, incluso entre instancias. Cada login tiene un identificador aleatorio independiente. Falta renovación de token; cambiar o resetear la contraseña cierra todas las sesiones del usuario (`tokensValidAfter`). Cambios de rol, sucursal y desactivación sí se aplican en la siguiente petición.
2. La auditoría de mantenedores se registra después de la operación (no en la misma transacción): si falla el registro, la operación queda hecha y el error va al log. Los precios masivos se auditan precio por precio. No hay retención inmutable ni protección frente a administradores directos de PostgreSQL.
3. El limitador vive en memoria por proceso. Despliegues múltiples requieren almacenamiento compartido y configuración explícita del proxy. Configurar HTTPS, secretos únicos, CORS y cuentas reales antes de producción; el seed es para desarrollo.
4. Reportes y facturas se paginan en el servidor; historial de ventas del POS, stock y auditoría aún cargan listas completas o de 100 en 100. Falta medir índices con datos reales a escala.
5. El formulario evita doble guardado simultáneo en el cliente, pero la creación de compras no tiene todavía clave de idempotencia ni restricción comercial de factura duplicada por proveedor.
6. La protección de borradores cubre enlaces, atajos y salida de página; falta cubrir el botón Atrás interno del navegador y verificar exhaustivamente accesibilidad y todos los flujos solo con teclado.
7. DTE continúa simulado con INTERNAL_STUB. No se conecta al SII.
8. Las páginas secundarias ya se cargan por ruta; el bundle principal (POS, ~500 kB sin comprimir) aún podría dividirse más.

## Migración de sesiones — 2026-10-05

Aplicar `npx prisma migrate deploy` desde server antes de arrancar esta versión. La tabla revoked_tokens guarda hashes y vencimientos, nunca tokens reutilizables. Los registros expirados se limpian al cerrar sesión. Una petición ya autorizada antes de logout puede terminar; logout bloquea nuevas autenticaciones. Verificar con `npm run test:sessions` sobre desarrollo con seed.
