<p align="center">
  <img src="logo.png" alt="" width="104">
</p>

<h1 align="center">Masmelo</h1>

<p align="center">
  Un cuaderno de lienzo infinito para dibujar, tomar notas y conectar ideas en el navegador.
</p>

<p align="center">
  <a href="#primeros-pasos">Primeros pasos</a> ·
  <a href="docs/uso.md">Guía de uso</a> ·
  <a href="docs/arquitectura.md">Arquitectura</a> ·
  <a href="LICENSE">Licencia MIT</a>
</p>

![Laguna Verde, un paisaje vectorial en la hoja punteada de Masmelo, con la rueda de pinceles y una anotación sobre la cumbre](docs/lienzo.png)

En Masmelo puedes empezar con un boceto a mano alzada, escribir al margen y convertir una parte en un diagrama. Los trazos son vectoriales. Si te falta espacio, aleja el lienzo o mueve lo que ya dibujaste.

## Primeros pasos

Necesitas **Python 3.13 o posterior** y un navegador. El servidor usa la biblioteca estándar de Python.

```bash
git clone https://github.com/DinnoConny/Masmelo.git
cd Masmelo/server
python -m masmelo
```

Abre [http://127.0.0.1:7340](http://127.0.0.1:7340) y elige **Nuevo dibujo**. Mantén la terminal abierta mientras usas el servidor. Para detenerlo, pulsa `Ctrl+C`.

## En el lienzo

**Dibuja con lápiz, dedos o ratón.** La rueda tiene ocho espacios para tus herramientas favoritas. Cada uno recuerda el color, el grosor, la opacidad y el suavizado. Toca el centro para cambiar de color. Vuelve a tocar la herramienta activa para elegir uno de los doce pinceles.

**Organiza tus apuntes.** En **Precisión** puedes elegir una hoja punteada, cuadros o renglones. Con **Texto**, toca el lienzo para escribir una nota o arrastra para definir el ancho de un párrafo. Puedes darle un fondo de papel, miel, menta o rosa.

**Construye diagramas.** Coloca dos figuras desde **Objetos** y une sus puntos de anclaje con una flecha. Al mover una figura con **Editar**, la flecha la sigue. También puedes conectar textos, imágenes e iconos que hayas importado.

**Corrige un detalle.** La goma recorta la tinta por donde pasas. Si prefieres quitar un trazo completo, elige **Borrar trazo**. Para reorganizar varios elementos, activa **Editar** y rodéalos con el lápiz.

## Atajos para empezar

| Acción | Teclado |
| --- | --- |
| Elegir una herramienta de la rueda | `1` a `8` |
| Abrir los pinceles o el color | `B` o `C` |
| Alternar la goma | `E` |
| Activar la hoja punteada | `Alt+G` |
| Insertar objetos o texto | `O` o `T` |
| Trazar una flecha o una línea | `A` o `L` |
| Editar y mover elementos | `D` |
| Ocultar la interfaz | `Tab` |

En tablet, usa dos dedos para mover, girar o ampliar el lienzo. Un toque con dos dedos deshace el último cambio y uno con tres lo rehace. Puedes personalizar los gestos y los atajos en **Ajustes**.

## Guardar y compartir

Masmelo guarda cada cambio primero en el dispositivo y después en el servidor. Si pierdes la conexión, puedes seguir dibujando. Los cambios se sincronizan cuando vuelves a conectarte.

- **Para seguir editando**, exporta el dibujo como `.masmelo`.
- **Para compartirlo**, elige PNG, JPG, WebP, PDF, SVG, PSD o DXF.
- **Para guardar una copia de toda la galería**, usa **Copia de seguridad**. Incluye los dibujos y sus imágenes.

El servidor guarda los datos en la carpeta `.masmelo` de tu usuario. Puedes elegir otra al arrancar con `python -m masmelo --data ruta/a/tus/dibujos`.

## Documentación y licencia

La [guía de uso](docs/uso.md) explica cómo ajustar la presión del lápiz, trabajar con capas y usar las guías de precisión. La [guía de arquitectura](docs/arquitectura.md) describe los módulos del editor y cómo ejecutar las pruebas.

Masmelo se distribuye bajo la [licencia MIT](LICENSE). [PDF.js y sus componentes](web/vendor/pdfjs/) conservan sus propias licencias.
