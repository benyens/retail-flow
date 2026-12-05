# Demo gratis: Neon + Render + Vercel

Orden que evita el círculo CORS ↔ URL del frontend. Nunca pegues contraseñas ni URLs de base de datos en chats o en el repo.

## 1. Neon (base de datos)
Proyecto nuevo → Connect → desactiva "Connection pooling" → copia la URL (`postgresql://...`). Sirve tal cual: el arranque quita `channel_binding`, agrega `sslmode`/`connect_timeout` y reintenta si Neon está dormida.

## 2. Render (API)
New > Blueprint → repo (`render.yaml`, plan Free). Variables:
- `DATABASE_URL`: la URL de Neon.
- `CORS_ORIGINS`: por ahora `https://placeholder.vercel.app` (se corrige en el paso 4).
- Primera vez: `SEED_ON_START=true`, `SEED_ADMIN_EMAIL=<tu correo>`, `SEED_ADMIN_PASSWORD=<16+ caracteres>`.

Espera "Seed completado" en los logs y abre `https://TU-API.onrender.com/health` → `{"status":"ok"}`.
Después: `SEED_ON_START=false` y borra `SEED_ADMIN_PASSWORD`.

## 3. Vercel (frontend)
Importa el repo (raíz, preset Vite, Node 22). Variables **antes** del primer deploy:
- `VITE_USE_MOCK=false`
- `VITE_API_BASE_URL=https://TU-API.onrender.com` (con o sin barra final, sin `/api/v1`)

## 4. Cerrar el círculo
Copia el dominio de producción de Vercel (`https://NOMBRE.vercel.app`, no el de preview) y ponlo en `CORS_ORIGINS` en Render (sin barra final). Render redeploya solo.

## 5. Entrar
Usa **el correo y la contraseña del seed** (no `admin@pos.cl`/`admin123`: son del modo mock y no existen en la API real). Elige Casa Matriz y Caja 1 (el navegador las recuerda para la próxima vez). Crea un usuario para tu papá en Usuarios.

Contraseñas (mínimo 10 caracteres): cada usuario la cambia en el menú → **Cambiar contraseña**; un ADMIN puede asignar una nueva a otro usuario en Usuarios → **Contraseña**. En ambos casos se cierran las demás sesiones de ese usuario.

## Si falla
| Síntoma | Causa | Arreglo |
|---|---|---|
| Toast "Correo o contraseña incorrectos" | Credenciales mock o seed que no corrió | Usa las del seed; revisa que los logs digan "Seed completado". El correo no distingue mayúsculas |
| "Demasiados intentos para esta cuenta" | 5 intentos fallidos en 1 minuto | Espera un minuto |
| "Tu sesión expiró" | Pasaron 12 h, o se cambió la contraseña en otro equipo | Vuelve a entrar; la app regresa a la página donde estabas |
| Olvidaste la contraseña de un usuario | — | Otro ADMIN: Usuarios → Contraseña. Si no queda ningún ADMIN con acceso: Neon > SQL Editor `DELETE FROM users WHERE email='TU_CORREO';` y redeploy con `SEED_ON_START=true` (falla si el usuario ya tiene ventas; en ese caso pide ayuda) |
| "No se pudo conectar con el servidor" | API dormida o CORS | Espera ~1 min y reintenta; luego revisa `CORS_ORIGINS` (exacto, sin barra final) |
| "Falta VITE_API_BASE_URL" | Variable ausente en el build | Agrégala en Vercel y redeploya |
| Logs: `Falta la variable X` / `-pooler` / `migrate deploy falló` | Env o URL de Neon mal | Mensaje indica cuál; usa conexión directa |
| 404 al recargar una ruta | Root Directory distinto a la raíz | `vercel.json` ya reescribe a `index.html` |

## Notas
- Render Free duerme tras ~15 min: el primer acceso tarda hasta ~1 min (el login hace un ping de despertar). Para una presentación, abre `/health` unos minutos antes.
- Las migraciones nuevas (p. ej. `20261105120000_password_management`, `20261106090000_stock_minimum`) se aplican solas al desplegar en Render (`migrate deploy` en el arranque).
- `TRUST_PROXY_HOPS` (opcional, por defecto `1`): cuántos proxies hay delante de la API. Si en los logs todas las IPs de login aparecen iguales, el límite por IP estaría agrupando a todos; súbelo a `2`. El límite por cuenta funciona igual.
- El CSP de `vercel.json` permite llamar solo a `*.onrender.com`. Si mueves la API a otro dominio, agrégalo en `connect-src`.
- En celular el menú se abre con el botón ☰ arriba a la izquierda; en el POS se alterna entre **Productos** y **Carrito** con la barra inferior.
- El escáner de códigos usa la cámara: funciona solo en HTTPS (Vercel lo es) y el navegador pide permiso la primera vez. En iPhone usa una librería que se descarga al abrir el escáner.
- El comprobante (`/comprobante/:id`, botón **Comprobante** en Ventas o tras cobrar) se imprime en térmica de 58/80 mm o se guarda como PDF desde Imprimir. **No es un documento tributario.** Nombre, RUT y dirección se editan en **Empresa y locales** (solo ADMIN).
- Listas de precios por local (p. ej. Tecnología / Minimarket) en **Empresa y locales**; cada local ve y vende solo lo que tiene precio en su lista. Los precios se editan en **Precios** eligiendo la lista. Migración `20261108120000_branch_price_lists`.
- Sucursales y cajas se crean en **Empresa y locales**; después, en **Usuarios → Acceso**, asigna la sucursal a encargados y cajeros.
- Admin y encargado entran sin caja (a Inicio); la caja se elige solo para vender. Una caja abierta por otra persona se puede revisar y cerrar, no usar para vender.
- La sesión se renueva sola mientras se usa la app; a los 7 días desde el login pide la contraseña de nuevo.
- **Traslados** (menú → Traslados, admin y encargado): el local que envía elige destino y productos (escanear o buscar; `5*código` = 5 unidades). El stock sale al enviar y entra cuando el destino aprieta **Recibir**; si llegó menos, se corrige la cantidad y queda como faltante. Quien envía puede **Anular** mientras esté en tránsito y el stock vuelve. Inicio avisa cuando hay traslados por recibir.
- **Descuentos en el POS**: botón **Desc.** en cada producto del carrito y **Descuento al total** (en celular, el botón de la etiqueta junto a Pagar); en % o en pesos y siempre con motivo. El cajero puede descontar hasta el tope de **Empresa y locales → Descuento máximo de cajeros (%)** (5 % por defecto, por producto); encargado y admin sin tope. Si el cajero necesita más, aparece **Pedir autorización a un encargado**: el encargado o admin del local elige su nombre y escribe su contraseña en esa misma caja (no se abre su sesión); vale para esa venta y vence en 15 minutos. El servidor vuelve a validar todo y queda en Auditoría ("Venta con descuento" y "Descuento autorizado por encargado"). Las devoluciones reembolsan lo que realmente se pagó.
- **Ganancia** (menú → Ganancia): venta neta sin IVA (con descuentos y menos devoluciones) menos el costo neto de compra, por producto, categoría o local. Las ventas nuevas guardan el costo del momento; las antiguas usan el último costo de compra (marcadas con *). Productos sin factura de compra no tienen costo: se muestran aparte y no entran al margen.
- **Toma de inventario** (menú → Toma de inventario): un conteo abierto por local. Se escanea cada unidad (suma 1) o se corrige la cantidad a mano; **Revisar y aplicar** muestra las diferencias valorizadas y ajusta el stock solo de lo contado. Las ventas hechas mientras se cuenta se respetan.
- **Importar productos** (Catálogo → **Importar desde Excel**): sube el Excel o CSV que exporta el sistema actual (o la plantilla), revisa qué columnas se reconocieron, elige la lista de precios y el local del stock y aprieta **Revisar**: muestra qué se crea, qué se actualiza y qué filas tienen error, sin guardar nada. Después **Importar**. Los productos se buscan por SKU o código de barras; el stock del archivo reemplaza el del local. Para cada local con su propia lista (p. ej. Tecnología), importa con esa lista elegida.
- **Etiquetas de precio** (menú → Etiquetas): agrega productos escaneando o buscando, una categoría completa o "precios cambiados desde" una fecha, elige el tamaño (A4 de 24 o de 10, o rollo térmico 50×30) y **Imprimir**. En el diálogo de impresión: escala 100 % y márgenes "ninguno". Si la hoja adhesiva ya está usada, "Empezar en la etiqueta N°" deja en blanco las posiciones ocupadas. El código de barras es el del producto o, si no tiene, su SKU (el POS lo lee igual).
- **Fiado / cuenta corriente** (menú → Clientes y fiado): crea el cliente con su celular, ábrele **Cupo de fiado** y, si ya debía en la libreta, carga lo que debe con **Ajuste de saldo**. En la caja: elige al cliente, aparece "Fiado: debe $X · disponible $Y" y en Pagar el medio **Fiado** (hasta su cupo). Los abonos se reciben con **Abonar** (el efectivo entra a la caja y sale en Movimientos) o desde Clientes por transferencia. La devolución de algo fiado baja la deuda. **Enviar por WhatsApp** manda el estado de cuenta.
- **Pedido sugerido** (menú → Pedido sugerido): por cada proveedor (el último al que se le compró cada producto), cuánto pedir para que alcance X días al ritmo de venta, nunca bajo el stock mínimo y descontando lo que viene en traslados. Se pueden cambiar cantidades o quitar productos, y enviar el pedido por WhatsApp (si el proveedor tiene celular), copiarlo o bajarlo en CSV. Para que agrupe bien, registra las compras como facturas.
- **Cuentas por pagar** (menú → Por pagar): al ingresar una factura de compra elige "A crédito" y su vencimiento (sin fecha: 30 días). En Por pagar se ve cuánto se le debe a cada proveedor, qué está vencido y qué vence en la semana; **Pagar** registra pagos totales o parciales (el efectivo puede salir de tu caja abierta). Inicio avisa si hay facturas vencidas. Las facturas que ya estaban registradas quedan como pagadas.
- **Gastos y resultado** (menú → Gastos y resultado): registra arriendo, luz, sueldos, patentes y otros gastos de cada local ("Copiar del mes anterior" repite los fijos ajustando montos). Muestra el resultado del mes = ganancia bruta (venta neta sin IVA − costo) − gastos − mermas a costo, por local o de todos, con el detalle por categoría y los últimos 6 meses. Lo que salió de la caja como "Gasto menor" o "Aguinaldo" se suma solo.
- **Vencimientos** (menú → Vencimientos): al ingresar una factura, cada línea tiene "Vence" (opcional); lo que ya está en la repisa se anota con "Anotar vencimiento". La lista muestra lo vencido y lo que vence pronto con cuánto queda aprox. (se estima con el stock: lo que entró primero se vendió primero), y permite dar de baja (saca del stock como merma), ajustar o quitar el aviso. Inicio avisa si hay productos vencidos o que vencen en 7 días.
- **Precios en bloque** (Precios → "Subir o bajar precios en bloque"): elige lista, categoría, último proveedor o busca; sube o baja un %, suma un monto o calcula desde el costo + recargo, con redondeo (a $10, $50, $100 o que termine en 90/990). Muestra la vista previa con el margen antes de aplicar y después manda esos productos a Etiquetas.
- **Conteo de billetes y cierres**: al cerrar caja se cuentan billetes y monedas (o se escribe el total; ya no viene relleno con lo esperado), se ve la diferencia y se imprime el cierre con firmas. Al abrir también se puede contar el fondo. Menú → Cierres de caja: historial con faltantes y sobrantes por caja y cajero/a.
- **Cotizaciones** (menú POS → Cotizaciones): presupuesto con cliente, productos (buscador o pistola), descuentos y validez; se imprime en hoja A4 o PDF, se manda por WhatsApp y con "Cargar en la caja" pasa al carrito para cobrarla (queda como vendida).
- **Promociones** (menú → Promociones): 2x1/3x2, "3 por $1.000" o % de descuento, por productos o categoría, por local y con fechas. Se aplican solas en la caja (el producto aparece marcado y el carrito muestra la promo), no cuentan para el tope de descuento del cajero y salen en la boleta. La página muestra cuánto se vendió con cada una.
- **Ventas por hora y cajero** (menú → Ventas por hora y cajero): mapa de calor de boletas o monto por día y hora para ver los peaks, ventas por hora y una tabla por cajero/a (boletas, ticket promedio, descuentos, devoluciones, anuladas y faltantes de caja).
- **IVA del mes** (menú → IVA del mes, solo administrador): estimación del IVA a pagar (IVA de boletas y facturas − notas de crédito − IVA de las facturas de compra ingresadas), PPM con la tasa que dé el contador, últimos 6 meses y botón para copiarle los números al contador. No reemplaza el F29.
- **Resumen del día** (menú → Resumen del día, o botón en Inicio): todo lo del día de un local en una página (venta neta, ganancia estimada, medios de pago, cajas con faltantes o sobrantes, más vendidos, movimientos, gastos y mermas), con botones para imprimir (rollo o A4), mandar por WhatsApp o copiar.
- **Garantías** (menú → Garantías; en Catálogo cada producto puede tener meses de garantía, y también se carga con la columna "Garantía (meses)" al importar desde Excel): el comprobante muestra hasta cuándo cubre la garantía. En Garantías se busca la venta por folio, RUT o nombre del cliente, se ve si sigue en garantía, se recibe el reclamo (con orden impresa para el cliente) y se sigue hasta entregarlo, con aviso por WhatsApp cuando está listo. La caja no pide números de serie.
- **Cuadratura de tarjetas** (Cierre de caja): se anota el total del cierre de la máquina de tarjetas y el sistema lo compara con lo cobrado con tarjeta en esa caja (con cuántos pagos fueron). La diferencia queda en el comprobante del cierre y en el historial de cierres.
- **Sin movimiento** (menú → Sin movimiento): productos con stock que no se venden hace 1, 2, 3, 6 o 12 meses, cuánta plata hay detenida a costo, dónde sí se venden (para trasladar) y botón para liquidarlos con una promoción ya armada.
- **Respaldo en Excel** (menú → Respaldo en Excel, solo administrador): descarga un .xlsx con productos y precios, stock, clientes, proveedores y, del período elegido (máximo un año), ventas con detalle, compras, gastos, caja (con la cuadratura de tarjetas), fiado y mermas. Fechas y montos quedan como fechas y números de Excel.
- **Mermas** (menú → Mermas): **Registrar merma** saca del stock lo que se rompió, se perdió, se robó o se consumió en el local (motivo, productos escaneados o buscados, cantidades y nota) y muestra cuánto vale a costo antes de confirmar. La página muestra lo perdido en el período, por motivo y los productos que más se pierden, con el detalle exportable; **Anular** devuelve las unidades si se registró por error. Lo dado de baja en Vencimientos aparece como "Vencido". Las mermas se restan del resultado del mes en Gastos y resultado.
- **Devoluciones a proveedor** (menú → Devoluciones a proveedor, o "Devolver" en cada factura de Compras → Facturas): se elige el proveedor, la factura de origen si la hay, el motivo (falla o garantía, vencido, pedido equivocado, sobrestock u otro) y cuánto se devuelve de cada producto. La mercadería sale del stock; si la factura tiene saldo por pagar, el valor con IVA se descuenta de ella y si no queda "a favor" con el proveedor. Imprime una guía para que firme quien retira, se puede anotar el N° de la nota de crédito y se puede anular si fue un error. El IVA del mes resta el IVA devuelto.
- **Historial de stock** (Stock → "Historial" en cada producto, o "Historial de un producto"): todas las ventas, compras, traslados, devoluciones, mermas y ajustes de un producto en el local, con lo que entró, lo que salió y el stock que quedó después de cada uno; cada venta abre su comprobante. Marca los cambios de stock que no tienen un movimiento que los explique (por ejemplo, stock cargado antes del sistema). Exportable a CSV.
- Migraciones de esta tanda (se aplican solas en Render): `20261129120000_stock_transfers`, `20261129121000_sale_discounts_and_costs`, `20261129122000_stock_counts`, `20261129130000_discount_approvals`, `20261129140000_price_changed_at`, `20261130100000_customer_accounts`, `20261130110000_supplier_payables`, `20261130120000_expenses`, `20261130130000_stock_lots`, `20261130140000_cash_counts`, `20261130150000_quotes`, `20261130160000_promotions`, `20261130170000_card_reconciliation`, `20261130180000_warranties`, `20261130190000_drop_sale_serials`, `20261130200000_stock_losses`, `20261203120000_inventory_lines_indexes`, `20261203130000_supplier_returns`, `20261204120000_supplier_credit`, `20261205120000_payroll`, `20261206120000_offline_sales`.
- El frontend publica `/sw.js` (service worker generado al compilar por `offlineShell` en `vite.config.ts`): `vercel.json` lo sirve con `Cache-Control: no-cache` para que cada deploy se tome al recargar. Si la app se sirve desde otro lado (servidor propio), mantén ese encabezado en `/sw.js`.
- DTE simulado y datos ficticios: es una demo.
