# Guía de uso

## Abrir un trabajo

Al entrar verás la galería. Toca una miniatura para abrirla o elige **Nuevo dibujo**. Si vuelves sin hacer ningún cambio, el lienzo vacío no ocupará un lugar en la galería.

Usa **Atrás** para volver a la carpeta del dibujo y otra vez para subir un nivel. Puedes guardar la dirección de un dibujo (`/#d=<id>`), una carpeta (`/#f=<id>`) o la papelera (`/#trash`) como marcador.

## La rueda

La rueda reúne ocho ranuras. Cada una recuerda su herramienta, su color, su tamaño, su opacidad y su suavizado.

- Toca una ranura para usarla. Toca otra vez la que ya está activa para cambiar de pincel.
- Toca el grosor, la opacidad o el suavizado en el anillo interior. Puedes probar varios valores seguidos sin cerrar el menú. Mantén pulsado un valor rápido para personalizarlo. También puedes arrastrar el número del anillo para ajustarlo directamente.
- Toca el centro para abrir los anillos de color. Gira la carta hasta ver la familia que buscas y toca un tono. Mantén pulsado el centro para abrir las paletas.
- Arrastra el borde exterior para mover la rueda. Desde un pincel, solo se mueve si lo arrastras al menos el ancho del anillo.
- En el menú de pinceles (`B`) puedes cambiarla por una barra o por una versión compacta.

Las teclas `1` a `8` eligen la ranura. Si el lápiz tiembla un poco al tocar una herramienta, la rueda conserva el toque. Para reordenar las ranuras, mantén pulsada una y arrástrala.

Los tonos que se confunden con el papel llevan un borde fino. Un aro marca el tono elegido y un punto identifica los favoritos. Señala una muestra para consultar su valor hexadecimal y su código. En una pantalla táctil, la etiqueta aparece al tocar el color y se oculta al girar la carta. Si el lápiz se desplaza un poco al apoyarlo, se conserva la muestra que tocaste primero. Para girar la carta, haz un arrastre más amplio.

## Gestos

| Gesto | Resultado |
|---|---|
| Lápiz | Usa la herramienta activa |
| Un dedo en modo automático | Dibuja hasta que se detecta el lápiz. Después mueve el lienzo |
| Dos dedos | Mueven, amplían y giran el lienzo |
| Toque con dos dedos | Deshace |
| Toque con tres dedos | Rehace |
| Mantener pulsado un elemento | Lo selecciona |
| Dibujar una forma y mantener el lápiz quieto al final | La endereza |

Los gestos, el uso de los dedos y la curva de presión del lápiz se cambian en **Ajustes**.

## Ajustar y probar el lápiz

La zona de prueba muestra la presión y la inclinación. Prueba primero con el lápiz vertical y después inclínalo como al escribir.

En **Ajustes → Lápiz → Sensibilidad**, prueba **Suave** si tienes que apretar demasiado o **Fuerte** si el trazo engorda enseguida. El ajuste solo afecta a los trazos nuevos.

Si las líneas rápidas salen como puntos o se cortan, toca **Abrir la prueba** en esa misma pestaña. Haz cinco líneas rápidas, cinco lentas aumentando la presión y cinco con distintas inclinaciones. Pulsa **Siguiente** entre grupos. **Enviar registro** guarda en el servidor los eventos de la prueba y datos del navegador y la pantalla. Tus dibujos quedan fuera del registro. Puedes cerrar la prueba sin enviarlo.

## Capas

Con **Orden automático**, cada tipo de pincel va a su propia capa. Si lo desactivas, todo se dibuja en la capa activa. La goma actúa sobre las capas visibles y sin bloquear cuando el orden es automático. Puedes limitarla con **Solo esta capa**. Con el orden manual, solo borra en la capa activa.

Pulsa **E** o toca la goma de la rueda. **Goma** recorta la tinta por donde pasas y conserva los fragmentos como trazos independientes. **Borrar trazo** elimina el elemento entero, también si es un texto o una imagen. Puedes deshacer cada pasada de una vez. Los borrados de dibujos anteriores se siguen viendo igual y quedan fuera de la selección.

## Precisión

El panel **Precisión** reúne la cuadrícula, el ajuste a puntos, la guía de forma, el enderezado de formas y las medidas. Las medidas usan la escala del dibujo.

Toca **Hoja punteada** en el panel de la regla. Vuelve a tocarla para ocultarla o elige **Cuadros** para cambiar el patrón. Las opciones de la cuadrícula permiten graduar la separación, el tamaño de los puntos y la opacidad. Cada dibujo conserva su propia hoja. Activa el ajuste solo si quieres que los trazos sigan la trama.

## Crear un diagrama

En la barra superior derecha, **Precisión**, **Capas** y **Objetos** comparten el espacio. Abrir uno cierra el anterior. Los botones **Editar** y **Texto** están junto a **Objetos**. En pantallas estrechas aparecen debajo, a la derecha, cuando el panel está cerrado.

1. Abre **Objetos** con `O` e inserta una figura. El panel se cierra, la figura queda seleccionada y se activa el lápiz **Editar**.
2. Arrastra el centro para moverla, las esquinas para cambiar su tamaño o los lados para estirarla. Para volver a editarla, pulsa `V` y toca su interior, o mantén el lápiz sobre ella.
3. Coloca una segunda figura. Pulsa `A` para una flecha o `L` para una línea. También puedes elegir **Flecha** o **Línea** en **Objetos**.
4. Arrastra desde un punto de la primera figura hasta un punto de la segunda. Al mover, girar o redimensionar la figura, el extremo permanece unido. Pulsa `Esc` si quieres cancelar antes de trazar.

Para cambiar una conexión, selecciona la flecha y arrastra uno de sus extremos a otro punto. Suéltalo en un espacio libre para separarlo. Mantén `Alt` al ajustar el extremo para evitar que se adhiera a un punto cercano. También puedes conectar imágenes y textos.

Con **Editar** (`D`) puedes arrastrar una figura desde el primer contacto. Para elegir otro objeto dentro del marco, tócalo directamente. Si la punta se desplaza un poco al apoyarla, la figura se queda en su sitio. Empieza en un espacio vacío y rodea varios elementos con el lápiz para seleccionarlos juntos. Toca en el fondo para quitar la selección. Pulsa otra vez el botón **Editar** para volver al pincel.

### Añadir iconos de aplicaciones

En **Objetos → Iconos** o **Importar → Iconos de aplicaciones**, elige uno o varios archivos de hasta 8 MiB cada uno. Se admiten PNG, SVG, ICO, WebP, JPEG, GIF y AVIF. Los iconos se colocan juntos y puedes deshacer la importación en un paso. Con orden automático van a la capa **Iconos**.

Los SVG e ICO se convierten en imágenes PNG en el dispositivo. Puedes cambiar su tamaño y posición como cualquier imagen. Conserva el SVG original si necesitas editar sus trazados.

## Escribir y editar texto

Pulsa **Texto** (la T de la barra derecha) y toca el lienzo para una nota breve. Para escribir un párrafo, arrastra primero para definir el ancho. El control superior mueve el marco y el lateral modifica el ancho sin cambiar el tamaño de la letra. Con **Editar**, toca el texto para corregirlo o arrástralo para moverlo.

En la barra del editor elige familia, tamaño, color, negrita, cursiva, alineación e interlineado. En **Marco de texto** puedes dejar el texto libre, dibujar un contorno o elegir un fondo de papel, miel, menta o rosa. El formato se aplica a todo el bloque. Las familias disponibles dependen de las fuentes del dispositivo.

Termina con `Ctrl+Enter` o toca fuera del marco. Para corregirlo después, pulsa `V` y toca dos veces el texto. El formato DXF conserva el texto sin la decoración del marco.

## Guardado

Cada cambio se guarda primero en el dispositivo y después en el servidor. Puedes dibujar sin conexión: al volver, los cambios se combinan. La nube junto al nombre del dibujo indica dónde está guardado.

En la galería, **Copia de seguridad** descarga todos los dibujos con sus imágenes.

## Atajos de teclado

| Teclas | Acción |
|---|---|
| `Ctrl+Z` / `Ctrl+Y` | Deshacer / rehacer |
| `1` … `8` | Elegir una ranura de la rueda |
| `B` | Pinceles y herramientas |
| `V` | Selección |
| `D` | Lápiz de edición |
| `[` / `]` | Reducir / aumentar el grosor |
| `C` / `I` | Color / cuentagotas |
| `O` | Objetos |
| `A` / `L` | Trazar una flecha / una línea |
| `T` | Texto |
| `Ctrl+B` / `Ctrl+I` | Negrita / cursiva mientras escribes |
| `Alt+G` / `G` | Hoja punteada / mostrar u ocultar el patrón actual |
| `M` / `Mayús+M` | Medidas / regla |
| `Mayús+G` | Activar o quitar el ajuste |
| `Mayús+L` / `Mayús+N` | Capas / nueva capa |
| `Re Pág` / `Av Pág` | Capa de arriba / de abajo |
| `H` / `R` / `Z` | Mover, girar o ampliar el lienzo |
| `Ctrl+0` | Volver al 100 % |
| `Tab` | Mostrar u ocultar la interfaz |
| `F` / `Mayús+F` | Pantalla completa / presentación |
| `Ctrl+I` / `Ctrl+E` | Importar / exportar |
| `Ctrl+Mayús+O` | Galería |
| `Ctrl+S` | Guardar ahora |
| `F1` | Ayuda |

En **Ajustes** puedes cambiar los atajos.
