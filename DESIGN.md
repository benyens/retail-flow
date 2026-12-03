# DESIGN.md: dirección visual de Retail Flow

Propuesta del 2026-12-03, hecha **sin guía de marca del negocio** (no hay logo ni colores definidos). Si el negocio tiene colores o logo, se cambian los tokens de `src/index.css` y el nombre en `Sidebar.tsx` y `LoginPage.tsx`; el resto se adapta solo.

Filtro aplicado: antislop 4.0.1 (`anti-slop/audit-001-2026-12-03.md` tiene la auditoría y lo que se corrigió).

## Lectura

Herramienta de caja y back-office para un negocio familiar chileno (una tienda de tecnología y dos minimarkets). La usan cajeras y cajeros en turnos largos, en PCs lentos con Windows y pantallas de baja resolución, y el dueño revisando números en el computador o el celular. Lenguaje de mostrador: papel, tinta y fleje de precio.

Diales: **ENERGY 1 / RHYTHM 1 / MOTION 1**. Es una herramienta de trabajo: calma, predecible, sin movimiento decorativo. La uniformidad entre pantallas es una decisión (se aprende una vez y sirve en todas), no un accidente.

## Paleta (2 núcleos + 1 acento)

| Rol | Token | HSL | Por qué |
|---|---|---|---|
| Tinta | `--foreground`, `--sidebar-background` | `30 15% 11%` | Texto y barra lateral. Negro cálido, como la tinta de la boleta; 15,9:1 sobre papel. |
| Papel | `--background` | `40 25% 97%` | Fondo de la app. Blanco cálido en vez del gris azulado de plantilla; las tarjetas blancas se separan solas. |
| Verde mostrador | `--primary`, `--ring`, `--success` | `158 64% 26%` | La acción: Agregar, Pagar, Guardar, el ítem actual del menú y el foco. Blanco encima: 6,3:1. "Todo bien" usa el mismo verde. |
| Amarillo oferta (acento) | `--promo` | `48 100% 52%` | Solo promociones, como el fleje amarillo de las góndolas. Tinta encima: 11,3:1. No se usa para nada más. |

Estados (funcionales, no cuentan como paleta): rojo `--destructive` `0 70% 42%` (errores, sin stock, anular; 6,5:1), ámbar `--warning` `32 90% 30%` (avisos; 6,2:1). Los avisos con fondo suave pueden usar la escala `amber`/`emerald`/`red` de Tailwind en tonos 50 a 900, siempre con texto 700 o más oscuro.

Bordes: `--border` (separación de tarjetas, decorativo) y `--input` `35 10% 52%` (contorno de campos y botones con borde: 3,5:1 sobre blanco, para que se vean como controles).

## Tipografía

- **IBM Plex Sans** para todo el texto. Sus cifras son tabulares por defecto (los montos se alinean en columnas sin activar nada), el cero es normal (los precios se leen como en cualquier boleta) y la I, la l y el 1 se distinguen, cosa que importa en nombres como "Aceite 1L".
- **Atkinson Hyperlegible Mono** para SKU, códigos de barras y folios. Es de la familia que hizo el Braille Institute para baja visión: su cero con barra separa 0 de O justo donde una confusión cuesta (un código mal leído es otro producto).
- Se probó Atkinson Hyperlegible Next para el texto: lee muy bien, pero su cero siempre lleva barra y los precios quedaban como "$5Ø.ØØØ".
- Autoalojadas en `src/assets/fonts` (latin y latin-ext, peso variable, unos 76 KB de texto y 28 KB de códigos, luego en caché). Antes se pedían a Google Fonts con un `@import` que bloqueaba el pintado.

## Forma y elevación

- Radios: 4 px insignias y etiquetas (forma de fleje, no píldora), 6 px controles, 8 px tarjetas. Nada redondo completo salvo indicadores circulares.
- Sin sombra en tarjetas: se separan por borde y por el blanco sobre papel. La sombra queda para lo que flota de verdad: diálogos, menús, avisos.

## Movimiento

Solo estados al pasar el mouse y al presionar, y la apertura de diálogos y menús. Nada se mueve solo. Con `prefers-reduced-motion: reduce` se apaga todo.

## Motivo propio

1. **Voz del precio**: los montos van en tinta, negrita y cifras tabulares, nunca en el color de acción. Es lo que la cajera busca primero.
2. **Fleje amarillo**: una promoción se ve igual en todos lados (lista del POS, carrito, Promociones): etiqueta rectangular amarilla con texto en tinta.
3. **Corte de boleta**: el total del carrito va bajo una línea punteada, como el corte de la boleta impresa.

## Navegación

Menú lateral en grupos con nombre (Hoy, Caja, Productos y precios, Inventario, Compras, Clientes y personal, Números, Configuración). El ítem actual se marca con fondo, negrita y una barra verde a la izquierda (color + forma + peso). Encabezado: "Retail Flow" como texto (no hay logo), la sucursal y la caja con su estado.

Ícono de la pestaña: la R de Retail Flow en Plex Sans, papel sobre tinta. Reemplaza el corazón de Lovable que venía de la plantilla (era la marca de otra empresa) y es provisorio hasta que el negocio tenga logo.

## Iconos

Lucide, con trazo uniforme: se mantienen porque ya acompañan cada destino del menú y su título, y se usan solo donde nombran algo real (caja, factura, stock). No se agregan íconos decorativos.

## Tema

Solo claro: se usa en locales con luz, junto a boletas de papel. No hay selector de tema; el modo oscuro de la plantilla se quitó para no dejar un tema a medias.
