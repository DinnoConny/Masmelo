import { L, P, E, C, R, S, F } from '../path.js';

// Medidas en centímetros reales. 96 unidades del mundo = 1 pulgada (2,54 cm) a escala 1:1.
// El paquete inserta a tamaño real dividido por la escala del dibujo (Medidas) o 1:50 si no tiene.
export const CM = 96 / 2.54;

const chair = (x, y, deg) => {          // silla de 44 × 44 centrada en x, y; el respaldo mira hacia deg
  const a = (deg * Math.PI) / 180, p = (u, v) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)];
  return [P(...p(-20, -21), ...p(20, -21), ...p(20, 21), ...p(-20, 21)), L(...p(26, -19), ...p(26, 19))];
};
const pillow = (x, y, w, h) => S(R(x, y, w, h, 8));

export const muebles = {
  id: 'muebles', name: 'Plantas y muebles', description: 'Vista superior con medidas reales', size: 2.6, unit: CM, ref: 100,
  settings: { fit: 'real', scale: 0 },
  objects: [
    ['Cama doble', 'dormitorio 160x200', R(0, 0, 160, 200, 5), pillow(10, 10, 64, 40), pillow(86, 10, 64, 40), L(0, 66, 160, 66), S(L(0, 86, 160, 86))],
    ['Cama sencilla', 'dormitorio 90x190', R(0, 0, 90, 190, 5), pillow(12, 10, 66, 38), L(0, 62, 90, 62), S(L(0, 80, 90, 80))],
    ['Mesa de noche', 'dormitorio velador 45x40', R(0, 0, 45, 40, 3), C(22.5, 20, 11), S(C(22.5, 20, 4))],
    ['Armario', 'dormitorio clóset 180x60', R(0, 0, 180, 60), L(0, 54, 180, 54), S(L(6, 27, 174, 27)), [22, 44, 66, 88, 110, 132, 154].map((x) => S(L(x - 4, 10, x + 4, 44)))],
    ['Sofá de tres plazas', 'sala sillón 210x90', R(0, 0, 210, 90, 12), L(20, 90, 20, 24, 190, 24, 190, 90), S(L(76.7, 24, 76.7, 90)), S(L(133.3, 24, 133.3, 90))],
    ['Sofá en L', 'sala esquinero 240x160', 'M12 0H228A12 12 0 0 1 240 12V148A12 12 0 0 1 228 160H162A12 12 0 0 1 150 148V90H12A12 12 0 0 1 0 78V12A12 12 0 0 1 12 0Z', L(18, 90, 18, 22, 218, 22, 218, 160), S(L(84, 22, 84, 90)), S(L(150, 22, 150, 90)), S(L(150, 90, 218, 90))],
    ['Sillón', 'sala butaca 85x85', R(0, 0, 85, 85, 12), L(18, 85, 18, 24, 67, 24, 67, 85)],
    ['Mesa de centro', 'sala café 110x60', R(0, 0, 110, 60, 8), S(R(7, 7, 96, 46, 4))],
    ['Mueble de televisor', 'sala tv 160x40', R(0, 0, 160, 40), F(R(20, 16, 120, 5)), L(62, 21, 62, 29, 98, 29, 98, 21), S(L(53, 40, 53, 34)), S(L(107, 40, 107, 34))],
    ['Comedor de seis', 'mesa sillas 180x90', R(30, 35, 180, 90, 4), [66, 120, 174].map((x) => [chair(x, 16, -90), chair(x, 144, 90)])],
    ['Comedor redondo', 'mesa sillas cuatro 110', C(90, 90, 55), chair(90, 18, -90), chair(162, 90, 0), chair(90, 162, 90), chair(18, 90, 180)],
    ['Silla', 'asiento 45x45', R(0, 7, 44, 42, 5), R(1, 0, 42, 7, 3)],
    ['Escritorio', 'estudio oficina ordenador 140x70', R(0, 0, 140, 70, 2), R(40, 10, 60, 7), L(64, 17, 64, 22, 76, 22, 76, 17), S(R(46, 32, 48, 16, 2)), S(C(106, 40, 4)), C(70, 92, 22), 'M50 110A28 28 0 0 0 90 110'],
    ['Estantería', 'libros biblioteca 100x30', R(0, 0, 100, 30), L(0, 24, 100, 24), [8, 15, 24, 32, 40, 58, 66, 76, 86].map((x) => S(L(x, 24, x, 6)))],
    ['Nevera', 'cocina refrigerador 70x70', R(0, 0, 70, 64, 3), 'M0 64V70H70V64', L(8, 75, 30, 75), S(L(0, 0, 70, 64)), S(L(70, 0, 0, 64))],
    ['Estufa', 'cocina fogones hornilla 60x60', R(0, 0, 60, 60, 2), C(17, 19, 9), C(43, 19, 9), C(17, 42, 7), C(43, 42, 7), S(L(10, 55, 50, 55))],
    ['Lavaplatos', 'cocina fregadero 80x50', R(0, 0, 80, 50, 3), R(6, 12, 42, 32, 5), C(27, 28, 3), L(27, 4, 27, 17), [56, 62, 68, 74].map((x) => S(L(x, 12, x, 44)))],
    ['Encimera', 'cocina mesón esquina', P(0, 0, 200, 0, 200, 60, 60, 60, 60, 160, 0, 160), S(L(0, 4, 196, 4)), S(L(4, 0, 4, 160))],
    ['Sanitario', 'baño inodoro 38x70', R(0, 0, 40, 18, 4), 'M6 18C0 36 2 68 20 68C38 68 40 36 34 18', S(E(20, 43, 11, 17))],
    ['Lavamanos', 'baño lavabo 55x45', R(0, 0, 56, 45, 8), E(28, 27, 20, 13), L(28, 5, 28, 18), C(28, 29, 2.5)],
    ['Ducha', 'baño 90x90', R(0, 0, 90, 90), S(L(0, 0, 90, 90)), S(L(90, 0, 0, 90)), C(45, 45, 7), 'M8 30A22 22 0 0 0 30 8'],
    ['Bañera', 'baño tina 170x75', R(0, 0, 170, 75, 4), 'M28 9H130A28.5 28.5 0 0 1 130 66H28A18 18 0 0 1 10 48V27A18 18 0 0 1 28 9Z', C(26, 37.5, 4), L(0, 37.5, 15, 37.5)],
    ['Lavadora', 'ropa 60x60', R(0, 0, 60, 60, 3), L(0, 12, 60, 12), C(30, 36, 18), S(C(30, 36, 11)), S(C(9, 6, 2.5))],
    ['Puerta', 'plano abertura 80', R(-8, 80, 8, 12), R(80, 80, 8, 12), R(0, 0, 4, 80), S('M4 0A80 80 0 0 1 80 80')],
    ['Puerta doble', 'plano abertura 160', R(-8, 80, 8, 12), R(160, 80, 8, 12), R(0, 0, 4, 80), R(156, 0, 4, 80), S('M4 0A76 80 0 0 1 80 80A76 80 0 0 1 156 0')],
    ['Ventana', 'plano muro 120', R(0, 0, 120, 15), L(0, 7.5, 120, 7.5), L(60, 0, 60, 15)],
    ['Escalera', 'plano peldaños 90x250', R(0, 0, 90, 250), Array.from({ length: 9 }, (_, i) => S(L(0, 25 * (i + 1), 90, 25 * (i + 1)))), L(45, 240, 45, 14), L(33, 28, 45, 14, 57, 28)],
    ['Planta', 'maceta decoración', C(35, 35, 15), Array.from({ length: 7 }, (_, i) => {
      const a = (i * 2 * Math.PI) / 7 - 1.57, p = (r, t) => `${(35 + r * Math.cos(a + t)).toFixed(1)} ${(35 + r * Math.sin(a + t)).toFixed(1)}`;
      return `M${p(8, 0)}Q${p(26, 0.5)} ${p(38, 0)}Q${p(26, -0.5)} ${p(8, 0)}Z`;
    })],
  ],
};
