import { L, P, C, R, F, S } from '../path.js';

const line = (x, y, w) => S(L(x, y, x + w, y));
const dot = (x, y, r = 1.8) => F(C(x, y, r));
const cross = (x, y, s) => [S(L(x - s, y - s, x + s, y + s)), S(L(x + s, y - s, x - s, y + s))];
const picture = (x, y, w, h) => [S(R(x, y, w, h)), S(L(x, y + h * 0.82, x + w * 0.32, y + h * 0.45, x + w * 0.55, y + h * 0.72, x + w * 0.7, y + h * 0.56, x + w, y + h * 0.84)), S(C(x + w * 0.74, y + h * 0.26, Math.min(w, h) * 0.1))];
const lens = (x, y, r = 4) => [C(x, y, r), L(x + r * 0.75, y + r * 0.75, x + r * 1.9, y + r * 1.9)];
const down = (x, y, s = 4) => L(x - s, y - s / 2, x, y + s / 2, x + s, y - s / 2);
const check = (x, y, s) => L(x - s, y, x - s * 0.25, y + s * 0.75, x + s, y - s * 0.75);

export const interfaz = {
  id: 'interfaz', name: 'Interfaz', description: 'Piezas para maquetar pantallas', size: 1.6, ref: 100,
  objects: [
    ['Botón', 'button acción', R(0, 0, 64, 22, 7), line(18, 11, 28)],
    ['Botón principal', 'button primario relleno', F(R(0, 0, 64, 22, 7)), R(0, 0, 64, 22, 7)],
    ['Campo de texto', 'input formulario entrada', line(0, 0, 26), R(0, 6, 90, 22, 5), line(14, 17, 34), L(8, 12, 8, 22)],
    ['Desplegable', 'dropdown select lista', R(0, 0, 90, 22, 5), line(8, 11, 40), down(79, 11)],
    ['Desplegable abierto', 'dropdown select opciones lista', R(0, 0, 90, 20, 5), line(8, 10, 40), L(75, 12, 79, 8, 83, 12), R(0, 24, 90, 58, 5), line(8, 35, 44), line(8, 53, 54), line(8, 71, 36), check(79, 35, 4)],
    ['Buscador', 'search búsqueda campo lupa', R(0, 0, 96, 22, 11), lens(12, 10, 4), line(26, 11, 42)],
    ['Casilla', 'checkbox marcar opción', R(0, 0, 18, 18, 4), check(9, 9, 5), line(26, 9, 44)],
    ['Opciones', 'radio botones elegir', C(9, 9, 9), dot(9, 9, 4), line(26, 9, 44), C(9, 34, 9), line(26, 34, 34)],
    ['Interruptor', 'toggle switch activar', R(0, 0, 44, 24, 12), F(C(32, 12, 8))],
    ['Deslizador', 'slider rango volumen', L(0, 10, 50, 10), C(59, 10, 9), S(L(68, 10, 100, 10))],
    ['Pestañas', 'tabs navegación', 'M0 24V5A5 5 0 0 1 5 0H31A5 5 0 0 1 36 5V24H100', line(9, 12, 18), line(44, 12, 18), line(72, 12, 18)],
    ['Barra inferior', 'tab bar navegación móvil', R(0, 0, 100, 28, 5), P(8, 13, 15, 6, 22, 13, 22, 20, 8, 20), C(38.5, 13, 6.5), S(R(56, 7, 12, 12, 2)), S(C(86, 10, 3.5)), S('M79 21A7 7 0 0 1 93 21')],
    ['Barra superior', 'header navegación título app', R(0, 0, 100, 24, 4), L(8, 7, 18, 7), L(8, 12, 18, 12), L(8, 17, 18, 17), line(34, 12, 32), lens(85, 10, 4)],
    ['Tarjeta', 'card contenido imagen', R(0, 0, 76, 92, 7), picture(7, 7, 62, 38), L(7, 55, 46, 55), line(7, 65, 62), line(7, 73, 50), S(R(41, 79, 28, 8, 3))],
    ['Ventana modal', 'modal diálogo popup', R(0, 0, 100, 66, 7), L(10, 14, 48, 14), cross(89, 13, 3.5), line(10, 28, 78), line(10, 37, 62), R(38, 48, 24, 11, 4), F(R(67, 48, 24, 11, 4))],
    ['Menú', 'menu contextual lista opciones', R(0, 0, 62, 76, 6), [13, 28, 51, 66].map((y) => [S(C(11, y, 3)), line(20, y, 32)]), S(L(0, 39.5, 62, 39.5))],
    ['Lista', 'list elementos filas', R(0, 0, 90, 84, 6), [14, 42, 70].map((y) => [C(14, y, 7), line(28, y - 4, 44), line(28, y + 4, 28)]), S(L(0, 28, 90, 28)), S(L(0, 56, 90, 56))],
    ['Tabla', 'table datos filas columnas', R(0, 0, 100, 70, 3), L(0, 16, 100, 16), [34, 52].map((y) => S(L(0, y, 100, y))), [34, 67].map((x) => S(L(x, 0, x, 70))), [0, 34, 67].map((x) => L(x + 7, 8, x + 24, 8))],
    ['Avatar', 'perfil usuario foto', C(20, 20, 20), C(20, 15, 7), 'M7 35C8 27 14 25 20 25C26 25 32 27 33 35'],
    ['Imagen', 'picture foto marcador', R(0, 0, 90, 64, 4), L(0, 54, 28, 28, 48, 48, 62, 36, 90, 58), C(66, 17, 6)],
    ['Vídeo', 'video reproductor media', R(0, 0, 100, 60, 5), P(42, 17, 62, 28, 42, 39), S(L(8, 51, 92, 51)), dot(36, 51, 3)],
    ['Gráfico', 'chart barras estadística', L(0, 0, 0, 66, 92, 66), R(10, 38, 13, 28), R(30, 22, 13, 44), R(50, 30, 13, 36), R(70, 8, 13, 58)],
    ['Barra de progreso', 'progress carga avance', R(0, 0, 100, 12, 6), F(R(0, 0, 62, 12, 6))],
    ['Notificación', 'toast aviso alerta', R(0, 0, 100, 28, 8), C(15, 14, 7), L(15, 10.5, 15, 14.5), dot(15, 17.6, 0.9), line(29, 10, 48), line(29, 18, 34), cross(90, 14, 2.8)],
    ['Etiquetas', 'chips tags filtro', R(0, 0, 36, 16, 8), line(9, 8, 18), F(R(41, 0, 30, 16, 8)), R(41, 0, 30, 16, 8), R(76, 0, 24, 16, 8), line(83, 8, 10)],
    ['Móvil', 'phone pantalla teléfono marco', R(0, 0, 58, 118, 9), F(R(20, 5, 18, 4, 2)), S(L(20, 112, 38, 112))],
    ['Tableta', 'tablet pantalla marco ipad', R(0, 0, 130, 96, 8), S(R(7, 7, 116, 82, 2)), dot(3.5, 48, 0.9)],
    ['Navegador', 'browser web ventana marco', R(0, 0, 140, 96, 6), L(0, 15, 140, 15), dot(8, 7.5), dot(15, 7.5), dot(22, 7.5), S(R(34, 3.5, 74, 8, 4)), S(L(128, 5, 128, 10)), S(L(125.5, 7.5, 130.5, 7.5))],
  ],
};
