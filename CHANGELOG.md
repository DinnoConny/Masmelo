# Historial de cambios

## [Unreleased]

## [0.4.10] - 2027-01-01

### Mejorado

- Al escribir con lápiz, la punta puede actualizarse entre cuadros. La frecuencia se adapta al tiempo que tarda en pintarse cada actualización.
- La prueba de esfuerzo mide también la respuesta a movimientos espaciados de forma independiente del refresco de pantalla.

## [0.4.9] - 2027-01-01

### Mejorado

- Al escribir sobre dibujos densos, el lienzo adapta el trabajo de fondo al ritmo de la pantalla para reducir la espera al levantar el lápiz en Firefox.
- Los trazos nuevos sobre la capa superior aprovechan el repintado en curso.

## [0.4.8] - 2027-01-01

### Mejorado

- La punta del lápiz tiene prioridad sobre el repintado del fondo durante la escritura rápida.
- La prueba de esfuerzo mide la respuesta durante el trazo y la espera al levantar el lápiz por separado.

## [0.4.7] - 2027-01-01

### Mejorado

- La escritura entre capas y la acuarela reutilizan las partes del dibujo que siguen intactas.
- Las ráfagas de trazos cortos consumen menos memoria mientras se actualiza la pantalla.
- Se añade una prueba de esfuerzo reproducible con hasta 12 000 trazos y comprobaciones de deshacer, rehacer y cancelar.

## [0.4.6] - 2027-01-01

### Corregido

- Los pinceles de la rueda responden hasta el borde visible. Un pequeño deslizamiento al elegirlos o abrir su menú ya no mueve la rueda.

## [0.4.5] - 2027-01-01

### Corregido

- La rueda acepta cambios seguidos de suavizado, grosor y opacidad aunque la punta se mueva dentro del botón. Al abrir estos menús con el lápiz, un pequeño desplazamiento ya no inicia el ajuste por arrastre.

## [0.4.4] - 2027-01-01

### Corregido

- El lazo y el selector conservan el toque del lápiz aunque la punta se desplace ligeramente.
- Editar permite seleccionar otro objeto dentro del marco actual.
- La rueda de herramientas ignora la palma al elegir con el lápiz. La carta y el lienzo reconocen la punta aunque el navegador la registre como un contacto táctil ancho tras detectar el lápiz sobre la pantalla.

## [0.4.3] - 2027-01-01

### Corregido

- Los colores que apenas se distinguen del papel reciben un borde fino que se adapta al fondo.
- La rueda, las paletas y el panel de objetos admiten pequeños movimientos al tocar una opción con el lápiz inclinado.
- El lienzo reconoce mejor la punta si el navegador la identifica como dedo o informa ángulos contradictorios.
