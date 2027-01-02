<p align="center">
  <img src="logo.png" alt="" width="88">
</p>

<h1 align="center">Masmelo</h1>

<p align="center">
  Un lienzo infinito para dibujar, tomar apuntes y conectar ideas en el navegador.
</p>

<p align="center">
  <strong><a href="docs/mis-apuntes.mp4">Ver Masmelo en acción · 1 min</a></strong> ·
  <a href="#primeros-pasos">Primeros pasos</a> ·
  <a href="#tu-primer-diagrama">Tu primer diagrama</a> ·
  <a href="docs/uso.md">Guía de uso</a>
</p>

[![En la misma hoja punteada se dibuja una tablet, se toman apuntes y se conectan los bloques de un diagrama](docs/mis-apuntes.gif)](docs/mis-apuntes.mp4)

**[Del boceto al diagrama en un solo lienzo](docs/mis-apuntes.mp4)** · MP4 con indicaciones en pantalla, sin audio

¿Qué pasa con tus apuntes si pierdes la conexión? El video empieza con un boceto de la tablet. A la derecha hay espacio para escribir y resaltar ideas. Debajo, un diagrama muestra el camino que sigue cada trazo hasta el servidor.

Fíjate en las flechas cuando se mueve el bloque **Servidor**. Siguen unidas al bloque. Al alejar la vista puedes leer todo el recorrido sin cambiar de página. La grabación usa el editor real con movimientos de lápiz simulados.

## Primeros pasos

Necesitas **Python 3.13 o posterior** y un navegador. El servidor usa la biblioteca estándar de Python y la aplicación web se abre sin compilar.

```bash
git clone https://github.com/DinnoConny/Masmelo.git
cd Masmelo/server
python -m masmelo
```

Si ya tienes el proyecto, abre una terminal en la carpeta `server` y ejecuta solo la última línea.

Abre [Masmelo en tu navegador](http://127.0.0.1:7340) y pulsa **Nuevo dibujo** en la galería. Deja la terminal abierta mientras trabajas. Para detener el servidor, pulsa `Ctrl+C`.

## Tu primer diagrama

Conecta dos notas y mueve una de ellas. Si los extremos están anclados, la flecha cambia de dirección sin que tengas que volver a dibujarla.

[![La flecha une Boceto con Prototipo y sigue a Prototipo al arrastrarlo hacia abajo](docs/notas-conectadas.gif)](docs/notas-conectadas.mp4)

**[Ver el recorrido completo desde la galería](docs/notas-conectadas.mp4)** · MP4 · 33 segundos · Instrucciones en pantalla, sin audio

1. En **Precisión**, activa **Hoja punteada** (`Alt+G`) para alinear las notas.
2. Elige **Texto** (`T`), toca el lienzo y escribe **Boceto**. En **Marco de texto**, selecciona **Miel**. Pulsa `Ctrl+Enter` o toca fuera del marco.
3. A la derecha, crea otra nota con el texto **Prototipo** y el fondo **Menta**.
4. Elige **Objetos → Flecha** (`A`). Arrastra desde el punto derecho de **Boceto** hasta el punto izquierdo de **Prototipo**.
5. Activa **Editar** (`D`) y arrastra **Prototipo** hacia abajo. Si solo tocas la nota, se abrirá el editor de texto.

**¿La punta se quedó atrás?** Selecciona la flecha y arrastra el extremo suelto hasta el punto del marco. También puedes [conectar figuras, imágenes e iconos](docs/uso.md#crear-un-diagrama).

## En el lienzo

![Boceto de Laguna Verde sobre papel punteado, con la rueda de pinceles y una anotación en la cumbre](docs/lienzo.png)

| Si quieres… | Prueba esto |
| --- | --- |
| [Preparar tus pinceles](docs/uso.md#la-rueda) | Toca la ranura activa para elegir un pincel y el centro para cambiar de color. Cada una de las ocho ranuras recuerda sus ajustes. |
| [Escribir un párrafo](docs/uso.md#escribir-y-editar-texto) | Con **Texto**, arrastra para fijar el ancho antes de escribir. Después puedes ajustar el ancho sin cambiar el tamaño de la letra. |
| [Separar el boceto de la tinta](docs/uso.md#capas) | Dibuja en capas distintas y oculta el boceto para revisar el resultado. |
| Corregir un trazo | Pasa la goma por la parte que sobra. Para quitarlo entero, usa **Borrar trazo**. |
| Mover varias piezas | Con **Editar**, empieza en un espacio vacío y rodea los elementos que quieras mover juntos. |

### Atajos para empezar

En tablet, **mueve, gira o amplía** el lienzo con dos dedos. Un toque con dos dedos deshace el último cambio y uno con tres lo rehace. En **Ajustes** puedes [personalizar los gestos](docs/uso.md#gestos) y [calibrar la presión del lápiz](docs/uso.md#ajustar-y-probar-el-lápiz).

| Herramientas | Teclado |
| --- | --- |
| Ranuras de la rueda | `1` a `8` |
| Pinceles y color | `B` y `C` |
| Goma | `E` |
| Objetos y texto | `O` y `T` |
| Flecha y línea | `A` y `L` |
| Editar y mover | `D` |
| Ocultar o mostrar la interfaz | `Tab` |

[Consultar todos los atajos](docs/uso.md#atajos-de-teclado)

## Guardar y compartir

Cada cambio se guarda primero en el dispositivo y después en el servidor. Si pierdes la conexión, puedes seguir dibujando. Los cambios se sincronizan al volver. **La nube junto al nombre del dibujo** indica dónde está guardado.

- **Para seguir editando en otro equipo**, abre **Exportar** (`Ctrl+E`), elige **Masmelo** y pulsa **Descargar**. Arrastra el archivo `.masmelo` a la galería del otro equipo para abrir una copia.
- **Para compartir el resultado**, exporta como PNG, JPG, WebP, PDF, SVG, PSD o DXF.
- **Para conservar toda la galería**, usa **Copia de seguridad**. Incluye los dibujos y sus imágenes.

El servidor guarda los datos en la carpeta `.masmelo` de tu usuario. Para elegir otra ubicación, arráncalo con `python -m masmelo --data ruta/a/tus/dibujos`.

## Documentación y licencia

En la [documentación](docs/README.md) encontrarás más videos y la guía de uso. Si vas a modificar Masmelo, consulta la [arquitectura y las pruebas](docs/arquitectura.md) y el [historial de cambios](CHANGELOG.md).

Masmelo se distribuye bajo la [licencia MIT](LICENSE). [PDF.js y sus componentes](web/vendor/pdfjs/) conservan sus propias licencias.
