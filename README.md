# Masmelo

Cuaderno de dibujo de lienzo infinito que se usa desde el navegador, con lápiz, dedos o ratón. Los trazos son vectoriales: se pueden mover, cambiar de color, recortar o deformar después de dibujarlos.

Incluye doce pinceles, capas, selección con lazo, cuadrículas y guías, medidas a escala, objetos prediseñados, texto, imágenes y PDF, galería con carpetas e historial, y exportación a PNG, JPG, WebP, PDF, SVG, PSD y DXF.

Para crear un diagrama, activa la hoja punteada con `Alt+G`, coloca figuras o iconos desde **Objetos** y traza una flecha entre sus puntos de anclaje con `A`. Al mover una figura, la flecha la sigue. Con `T` puedes añadir notas con formato y marco.

## Abrirlo

Hace falta Python 3.13 o posterior. No hay que instalar nada más.

```
cd server
python -m masmelo
```

Después abre `http://127.0.0.1:7340` en el navegador. Los dibujos se guardan en la carpeta `.masmelo` de tu usuario; para usar otra, añade `--data carpeta`.

## Documentación

- [Guía de uso](docs/uso.md): herramientas, gestos y atajos.
- [Arquitectura](docs/arquitectura.md): cómo está hecho y cómo se desarrolla.
