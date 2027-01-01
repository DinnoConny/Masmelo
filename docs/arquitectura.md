# Arquitectura de Masmelo

Masmelo es un cuaderno de lienzo infinito con trazos vectoriales editables. Se sirve desde un servidor propio y se usa en el navegador, con lápiz, dedos o ratón.

Es un **monolito modular orientado a funcionalidades**: una sola aplicación con un núcleo pequeño (`web/core/`) y una carpeta por funcionalidad (`web/features/<módulo>/`). No hay paso de compilación: son módulos ES nativos, CSS y un servidor en Python con la biblioteca estándar.

## Reglas

1. Un módulo solo edita su carpeta: `index.js`, `<módulo>.css`, `<módulo>.test.js` y los archivos internos que necesite.
2. Un módulo no importa archivos de otro módulo. Se comunican por el objeto `app`: registros, órdenes, eventos y la API pública de `app.features.<id>`. Como otro módulo puede faltar, se usa siempre con `?.`.
3. Los cálculos van en funciones puras, en archivos propios y con pruebas. El DOM, el canvas y la red quedan en el borde.
4. El dibujo solo cambia con `app.doc.commit(etiqueta, tx => …)`. Los elementos son inmutables: se hace `tx.put({ ...item, cambio })`.
5. Nada de dependencias externas ni de recursos de otros sitios.
6. Código y comentarios: identificadores en inglés, comentarios y textos de la interfaz en español. Comentarios solo para lo que el código no dice.

Cada módulo exporta `install(app)` y devuelve su API pública (o nada).

## Núcleo

| Archivo | Qué ofrece |
|---|---|
| `core/app.js` | `createApp`, el objeto `app`, `app.hooks` y las órdenes básicas |
| `core/doc.js` | Documento, `commit`, historial, capas, `layerFor`, `refresh(ids)` (recalcula elementos sin cambiarlos ni guardarlos) |
| `core/spatial.js` | Índice espacial: qué elementos de una capa tocan una zona |
| `core/registry.js` | `app.kinds` (tipos de elemento), `app.brushes`, `app.commands`, `app.prefs` |
| `core/view.js` | Cámara: `toWorld`, `toScreen`, `pin`, `zoomAt`, `rotateAt`, `fit` |
| `core/scene.js` | Pintado: `painter` (mundo), `overlay` (pantalla), `underlay` (fondo), `setHidden`, `setLayerAlpha`, `setVirtual`, `renderTo` |
| `core/input.js` | Lápiz, dedos, ratón, gestos, mantener pulsado e `intercept` |
| `core/contact.js` | Valida ángulos y presión, estima el tipo de contacto y comprueba si una muestra puede continuar un trazo interrumpido hasta 90 ms |
| `core/motion.js` | `app.motion` anima el desplazamiento y el zoom con `fling`, `to` y `zoomBy`. `targetZoom` sirve para encadenar pulsaciones. `stop()` interrumpe y `idle()` espera al final |
| `core/tiles.js`, `core/overview.js` | Losetas reutilizables de 512 píxeles de dispositivo y vistas de baja resolución del entorno y del dibujo entero para cubrir las zonas pendientes durante un gesto |
| `core/tools.js` | `app.tools`, `app.style` (ranuras de la rueda), `app.selection` |
| `core/assets.js` | Imágenes por SHA-256 |
| `core/ui.js` | `h`, `icon`, barra superior, paneles, menús, diálogos, deslizadores |
| `core/geom.js`, `core/util.js` | Geometría y utilidades puras |

## Entrada y dibujo

`main.js` prioriza la galería salvo al entrar por un enlace a un dibujo. `features/gallery/route.js` interpreta la raíz, las carpetas (`#f=<id>`), la papelera (`#trash`) y los dibujos (`#d=<id>`). Un dibujo nuevo se guarda al primer cambio.

La preferencia `pressureTouch` (`soft`, `normal`, `hard`) se aplica antes de `pressureCurve` al capturar los puntos. Los trazos nuevos llevan `ink: 2`. Los que carecen de esa marca conservan la respuesta anterior. En `ink/live.js`, el lienzo `.cv-ink` mantiene la parte estable y `.cv-ink-tip` repinta la punta. Al soltar, la vista previa sigue visible hasta que la escena termina de pintar. Las máscaras de documentos antiguos y la acuarela se componen en su capa.

El módulo `penlog` se abre desde Ajustes o con `?penlog`. Registra hasta 12 000 eventos. Al pulsar **Enviar registro**, `PUT /api/kv/pen-log` reemplaza el diagnóstico anterior con las muestras y los datos del navegador y de la pantalla.

## Elementos

Todos llevan `{ id, type, layer, z, locked, group }`; `commit` completa los que falten. El orden dentro de una capa es `z` (número, admite decimales). `group` es un id compartido o `null`.

| `type` | Dueño | Campos propios |
|---|---|---|
| `stroke` | `ink` | `brush, color '#rrggbb', opacity, size, smoothing, points, ink?, figure?, connector?` |
| `text` | `text` | `text, m, size, font, color, opacity, align, bold, italic, width, frame?, leading?` |
| `image` | `images` | `asset, w, h, m, opacity, alpha, page?, icon?` |
| `label` | `measure` | etiqueta de medida fija |

- `points` es un array plano con `STRIDE` = 6 valores por punto: `x, y, presión 0..1, inclinación 0..1, rumbo rad, ms`. Se guarda el trazo **crudo**, en coordenadas del mundo; el suavizado se aplica al dibujar y se puede cambiar después. Un trazo con `smoothing: 0` se dibuja tal cual.
- `m` es una matriz `[a, b, c, d, e, f]` que lleva la caja local `0,0,w,h` al mundo.
- 1 unidad del mundo = 1 px CSS con zoom 1. Para medidas físicas, 96 unidades = 1 pulgada.

Pinceles (`brush`): `pen, fountain, dynamic, fixed, wire, pencil-soft, pencil-hard, marker, airbrush, watercolor, fill, dotted`.
Herramientas (`app.tools`): `brush` (ink), `select` (selection), `slice` (eraser), `nudge`, `text`, `pan`, `zoom`, `rotate` (settings), `picker` (color).
La goma del lápiz y la rueda activan `slice`, que registra `eraser`. Las preferencias anteriores conservan el tamaño de cada ranura.

## Figuras y conectores

Los objetos conservan sus trazos y el identificador de plantilla en `figure`. La herramienta `connector` crea líneas y flechas. Cada pieza guarda `connector.id` (el primer trazo), `part` (índice en la plantilla), `scale` y dos extremos, `a` y `b`. Un extremo libre vale `null`. Un extremo unido guarda el `id` del destino y el puerto `port` (0 arriba, 1 derecha, 2 abajo, 3 izquierda). En los trazos, `at` expresa el segmento y la fracción sobre el contorno. En textos e imágenes se usa el punto medio del lado correspondiente.

`objects/anchors.js` mantiene un índice de dependencias. Cuando cambia el destino, recalcula las piezas afectadas en la misma transacción. Al eliminar el destino se conserva el extremo en su sitio, ya libre. Al copiar una selección, un paquete o una capa, `remapConnector` reasigna las referencias internas y suelta las externas. El archivo nativo conserva la geometría y las referencias.

## Repintado

- Con lápiz, las plumas, líneas, marcadores, puntos y lápices de grafito pueden enviar la punta al lienzo antes del siguiente refresco. El temporizador y el cuadro comparten una sola cola. El primero que llega dibuja las muestras pendientes. El temporizador deja al menos 7 ms entre actualizaciones anticipadas y amplía ese margen cuando pintar cuesta más. El cuadro puede dibujar antes. Al cancelar el gesto se descartan las actualizaciones pendientes.
- Mientras escribes, la escena dibuja primero la punta. El repintado del fondo aprovecha el 55 % del intervalo medio entre cuadros, con un límite de tiempo que varía entre 3 y 9 ms. Si la punta ya se envió y no quedan movimientos pendientes, puede aprovechar el 72 % del intervalo con un máximo de 12 ms. Si los cuadros se retrasan, el límite baja. En ambos casos se permiten hasta 256 pasos por cuadro.
- Cada loseta que se reconstruye recuerda qué capas ha leído. Si llega un trazo nuevo encima de todo y su capa ya se leyó, la loseta añade el trazo al final. Si la lectura sigue pendiente, la lista de la capa ya incluye el trazo. Así se evita repetir el fondo o aplicar dos veces la misma tinta. Los pinceles que mezclan colores se componen dentro de su capa.
- Al escribir debajo de otra capa, la escena conserva hasta doce imágenes de 512 × 512 píxeles. Cada copia recuerda qué trazos incluye. La siguiente pasada añade los nuevos y conserva el orden de las capas. La escena renueva las copias al cambiar de vista, modificar trazos anteriores o añadir 128 trazos seguidos.
- La acuarela se mezcla sobre una copia de la capa original. Cuando se acumulan trazos cortos pendientes de pasar al dibujo, el navegador conserva solo el área pintada de los que ya terminaron.
- La goma de corte consulta el índice espacial con `scene.visit`. `scene.hideMore` oculta los elementos afectados durante el gesto. Los fragmentos cortados vuelven a ser trazos independientes.
- Los pinceles antiguos `mask-hard` y `mask-soft` se conservan para interpretar y exportar dibujos previos. No están disponibles como herramientas ni se incluyen en la selección.
- Si `assets.ready()` está cargando una imagen cuando el lienzo llama a `bitmap()`, ambos comparten la carga y se emite `asset:ready` para sustituir el marcador provisional.
- `color/chart.js` dibuja las muestras en un lienzo que gira mediante CSS. `color/chart-view.js` muestra una etiqueta para el tono que se consulta. La separación visual conserva el área táctil de cada sector. Si el contraste con el papel es bajo, la muestra recibe un borde interior de un píxel. El fondo forma parte de la clave de caché de la carta.

## Ajustes del documento

`app.doc.settings`: `background` (`'#rrggbb'` o `'transparent'`), `paper` (textura, `settings`), `artboard` `{ x, y, w, h, preset }` o `null` (`settings`), `grid` (`grid`), `units` (`measure`), `autoLayers` (`layers`).

## API pública entre módulos

| Módulo | API (`app.features.<id>`) |
|---|---|
| `ink` | `make({ points, ...estilo })` → elemento `stroke` sin id, completado con el estilo activo · `path(item)` → `Path2D` · `place(tx, item)` → lo pone en la capa que toca |
| `text` | `edit(id)` |
| `selection` | `selectAll()`, `duplicate()`, `remove()`, `transform(m, { size, label })`, `addAction({ id, icon, label, when(items), run(items), order })` |
| `color` | `open(target, { value, opacity, onInput, onChange, mode })` acepta un elemento, un punto o `{ x, y, inner }` con centro y radio exterior de la rueda en píxeles de ventana. Con `null` busca la rueda actual. Emite `color:open` y `color:close`. `pick()` devuelve una promesa con el color o `null` |
| `wheel` | `openBrushes(slotIndex, anchor)` |
| `layers` | `panel` |
| `grid` | `panel` (Precisión), `addRow({ id, order, label, get, set, options(anchor) })`, `snapPoint(x, y)` → `[x, y]` |
| `guides` | `active()` → guía o `null`, `show(tipo)`, `hide()` |
| `measure` | `format(longitudMundo)`, `formatArea(áreaMundo)`, `parse(texto)` → longitud del mundo o `NaN` |
| `objects` | `panel`, `addPack(pack)`, `insert(id, [x, y])`, `anchors()`, `endpoints(items)`, `connect(id, from, to)`, `moveEnd(items, index, [x, y], anchor)` |
| `images` | `insert(blob, { x, y, scale })` → promesa con el elemento, `importFiles(files)`, `pickIcons()`, `importIcons(files, { x, y })` |
| `pdf` | `open(blob)` |
| `export` | `open()`, `render({ format, region, … })` → promesa con un `Blob` |
| `gallery` | `show()`, `flush()` → guarda ya, `current()` |
| `settings` | `open(pestaña)`, `addSection({ id, tab, order, render() })` |

## Eventos

`doc:beforecommit { tx, puts, dels }` se emite después de la función de edición y antes de consolidar el cambio. Los suscriptores consultan el mapa de altas y modificaciones y el conjunto de bajas. Deben usar `tx.put` y `tx.del` de forma síncrona. Deshacer y rehacer aplican el resultado ya calculado.

`doc:change { puts, dels, removed, meta, dirty, origin }` · `doc:load` · `history:change` · `layer:active` · `selection:change` · `style:change` · `tool:change` · `view:change` · `prefs:change { key, value }` · `input:tap`, `input:hold`, `input:hover`, `input:down` · `panel:toggle` · `asset:ready` · `app:ready`.

## Barra superior y paneles

Orden en la barra: `start` → galería 10, nombre 20 · `end` → Precisión 10, Capas 20, Objetos 30, Editar y Texto 35, lectura de zoom y giro 40, Importar 50, Exportar 60, Ajustes 70, pantalla completa 80.

`wheel/shortcuts.js` muestra los accesos a las herramientas instaladas y recuerda el pincel anterior. `selection.pen` activa `edit`. Al insertar una figura se activa esa herramienta sin modificar las ranuras. `ui.closeRightPanels()` cierra los paneles cuya posición inicial tiene `right`, incluso si se movieron después. Los submenús anclados al propio panel se cierran con él.
Posición inicial de los paneles: rueda arriba a la izquierda, Capas arriba a la derecha, Precisión abajo a la derecha, Objetos a la derecha.

## Desarrollo

Para medir la escritura sobre tinta, ejecuta `python tools/dev.py test ../../tests/stress` en Edge o añade `--firefox`. Usa una pantalla simulada de 1200 × 750 con densidad 2. Repite doce trazos en una zona despejada (`x=100`) y otra densa (`x=500`) con 400, 5000 y 12 000 trazos previos.

Para medir la respuesta durante un trazo, ejecuta `python tools/dev.py test "../../tests/stress&solo=punta"`. La prueba genera 360 movimientos en 90 cuadros sobre 5000 trazos. En la segunda pasada también fuerza el repintado del fondo cada 30 cuadros. El dato `evento` mide desde el último movimiento de cada grupo hasta que se envía la orden de dibujar la punta al lienzo. La presentación física de la pantalla queda fuera de la medición.

En la salida, `cuadro` y `soltar` muestran mediana, percentil 95 y máximo en milisegundos. `espera` mide desde que termina la ráfaga hasta que la escena se pone al día. `repintados` cuenta los trazos anteriores procesados por el pintado por pasos y `lienzos` cuenta las superficies provisionales de pantalla completa de la tinta. La prueba comprueba que se conserven los doce trazos y que no se acumulen esas superficies.

Para actualizar el icono, edita `web/assets/icon.svg` y ejecuta `python web/assets/make-icons.py` desde la raíz. Además de los iconos de la aplicación, se genera [logo.png](../logo.png) a 512 × 512 píxeles.

```
python tools/dev.py serve 8777
python tools/dev.py test
python tools/dev.py test motion
python tools/dev.py test ink selection
python tools/dev.py shot "/index.html" captura.png 1280 800 4000
```

`python tools/dev.py test e2e` recorre la aplicación completa y `python tools/dev.py test-sync` prueba el guardado contra un servidor real. Las pruebas del servidor se ejecutan con `python -m unittest discover -s server/tests -t server`.

Las pruebas y las capturas usan Edge sin ventana. Para probar en Firefox, ejecuta `python tools/dev.py test --firefox` o `python tools/dev.py test-sync --firefox`. Cada `web/features/<módulo>/<módulo>.test.js` importa `test, assert, eq, near, mount, drag, pixel` de `../../tests/harness.js`. `mount(['ink'])` abre una aplicación limpia de 800 × 600 con el mundo alineado con la pantalla.
