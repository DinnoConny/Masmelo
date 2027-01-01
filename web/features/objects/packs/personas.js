import { L, C, R, S } from '../path.js';

/**
 * Figura de palo: cabeza, torso curvo y extremidades con articulación.
 * { head: [x, y], neck, hip, arms: [[codo, mano]…], legs: [[rodilla, pie]…], bend } con pares [x, y].
 */
const figure = ({ head, r = 9, neck, hip, arms, legs, bend = 0 }) => {
  const limb = ([ax, ay], [jx, jy], [ex, ey]) => `M${ax} ${ay}L${jx} ${jy}L${ex} ${ey}`;
  const shoulder = [neck[0] + (hip[0] - neck[0]) * 0.16, neck[1] + (hip[1] - neck[1]) * 0.16];
  return [
    C(...head, r),
    `M${neck[0]} ${neck[1]}Q${(neck[0] + hip[0]) / 2 + bend} ${(neck[1] + hip[1]) / 2} ${hip[0]} ${hip[1]}`,
    ...arms.map(([j, e]) => limb(shoulder, j, e)), ...legs.map(([j, e]) => limb(hip, j, e)),
  ];
};
const standing = (x) => ({ head: [x, 12], neck: [x, 21], hip: [x, 56] });

export const personas = {
  id: 'personas', name: 'Personas', description: 'Figuras de palo en varias posturas', size: 2.6, ref: 100,
  objects: [
    ['De pie', 'persona quieta', figure({ ...standing(50), arms: [[[40, 40], [36, 56]], [[60, 40], [64, 56]]], legs: [[[45, 76], [42, 98]], [[55, 76], [58, 98]]] })],
    ['Caminando', 'persona andar paso', figure({ head: [52, 12], neck: [51, 21], hip: [49, 56], arms: [[[40, 38], [34, 52]], [[60, 40], [70, 48]]], legs: [[[59, 74], [66, 97]], [[46, 76], [30, 95]]] })],
    ['Corriendo', 'persona correr prisa deporte', figure({ head: [66, 14], neck: [61, 22], hip: [47, 54], bend: 3, arms: [[[44, 30], [34, 42]], [[66, 42], [80, 36]]], legs: [[[67, 62], [62, 86]], [[38, 74], [14, 74]]] })],
    ['Saltando', 'persona salto alegría', figure({ head: [50, 14], neck: [50, 23], hip: [50, 54], arms: [[[34, 22], [26, 6]], [[66, 22], [74, 6]]], legs: [[[36, 64], [28, 84]], [[64, 64], [72, 84]]] }), S(L(30, 97, 70, 97))],
    ['Sentada', 'persona silla descansar', figure({ head: [40, 12], neck: [40, 21], hip: [38, 58], arms: [[[46, 42], [60, 48]]], legs: [[[64, 60], [64, 96]]] }), L(26, 34, 26, 98), L(26, 66, 56, 66, 56, 98)],
    ['En el escritorio', 'persona trabajar ordenador computador', figure({ head: [26, 20], neck: [26, 29], hip: [24, 64], arms: [[[36, 48], [52, 49]]], legs: [[[46, 66], [46, 96]]] }), L(12, 44, 12, 98), L(12, 71, 38, 71, 38, 98), L(44, 56, 98, 56), L(92, 56, 92, 98), L(64, 52, 74, 30), L(54, 54, 72, 54)],
    ['Señalando', 'persona apuntar mostrar', figure({ ...standing(40), arms: [[[56, 30], [78, 22]], [[30, 40], [34, 54]]], legs: [[[35, 76], [32, 98]], [[45, 76], [48, 98]]] })],
    ['Pensando', 'persona duda reflexionar', figure({ ...standing(46), arms: [[[60, 42], [51, 25]], [[36, 42], [56, 45]]], legs: [[[41, 76], [38, 98]], [[51, 76], [54, 98]]] }), S('M68 12A7 7 0 1 1 77 18C75 20 75 21 75 24'), S(C(75, 30, 0.9))],
    ['Hablando', 'persona conversar decir', figure({ ...standing(30), arms: [[[42, 38], [54, 30]], [[20, 40], [18, 55]]], legs: [[[25, 76], [22, 98]], [[35, 76], [38, 98]]] }), S('M60 2H92A6 6 0 0 1 98 8V22A6 6 0 0 1 92 28H66L54 34L57 24A6 6 0 0 1 54 20V8A6 6 0 0 1 60 2Z'), S(L(64, 11, 88, 11)), S(L(64, 19, 80, 19))],
    ['Celebrando', 'persona victoria feliz', figure({ head: [50, 20], neck: [50, 29], hip: [50, 62], arms: [[[36, 26], [28, 8]], [[64, 26], [72, 8]]], legs: [[[44, 80], [36, 98]], [[56, 80], [64, 98]]] }), S(L(14, 12, 20, 18)), S(L(86, 12, 80, 18)), S(L(50, 2, 50, 6)), S(L(12, 30, 19, 30)), S(L(88, 30, 81, 30))],
    ['Saludando', 'persona hola mano', figure({ ...standing(46), arms: [[[62, 32], [68, 12]], [[36, 40], [32, 56]]], legs: [[[41, 76], [38, 98]], [[51, 76], [54, 98]]] }), S('M76 4A12 12 0 0 1 79 14'), S('M83 1A18 18 0 0 1 86 15')],
    ['Cargando una caja', 'persona llevar mover paquete', figure({ head: [34, 12], neck: [33, 21], hip: [30, 56], arms: [[[40, 48], [58, 52]]], legs: [[[40, 75], [40, 98]], [[26, 76], [14, 96]]] }), R(52, 24, 32, 28), S(L(52, 33, 84, 33))],
    ['Con portátil', 'persona leer tableta mostrar', figure({ ...standing(42), arms: [[[48, 44], [62, 44]], [[38, 46], [56, 47]]], legs: [[[37, 76], [34, 98]], [[47, 76], [50, 98]]] }), L(54, 48, 72, 48, 80, 32)],
    ['Presentando', 'persona pizarra explicar reunión', figure({ head: [18, 24], neck: [18, 33], hip: [18, 64], arms: [[[28, 46], [42, 38]], [[10, 48], [10, 60]]], legs: [[[14, 82], [11, 99]], [[22, 82], [25, 99]]] }), R(46, 12, 54, 46), L(60, 58, 54, 84), L(86, 58, 92, 84), S(L(54, 46, 66, 34, 76, 40, 90, 24))],
    ['Sentada en el suelo', 'persona meditar calma', figure({ head: [50, 24], neck: [50, 33], hip: [50, 74], arms: [[[34, 56], [26, 72]], [[66, 56], [74, 72]]], legs: [] }), L(50, 74, 20, 80, 58, 92), L(50, 74, 80, 80, 42, 92)],
    ['Acostada', 'persona dormir descansar', C(11, 68, 9), L(20, 72, 56, 76), L(26, 73, 36, 62, 48, 68), L(56, 76, 74, 62, 84, 78, 98, 78), S(L(0, 84, 100, 84)), S(L(22, 40, 32, 40, 22, 52, 32, 52)), S(L(38, 24, 45, 24, 38, 33, 45, 33))],
    ['Pareja', 'personas dos mano juntos', figure({ ...standing(26), arms: [[[36, 40], [50, 52]], [[16, 40], [13, 56]]], legs: [[[21, 76], [18, 98]], [[31, 76], [34, 98]]] }), figure({ ...standing(74), arms: [[[64, 40], [50, 52]], [[84, 40], [87, 56]]], legs: [[[69, 76], [66, 98]], [[79, 76], [82, 98]]] })],
    ['Apretón de manos', 'personas acuerdo trato reunión', figure({ ...standing(20), arms: [[[32, 42], [50, 40]], [[12, 42], [12, 57]]], legs: [[[16, 76], [12, 98]], [[25, 76], [29, 98]]] }), figure({ ...standing(80), arms: [[[68, 42], [50, 40]], [[88, 42], [88, 57]]], legs: [[[84, 76], [88, 98]], [[75, 76], [71, 98]]] })],
    ['Equipo', 'personas grupo tres', C(50, 24, 12), 'M26 84C26 58 34 46 50 46C66 46 74 58 74 84Z', C(18, 36, 9), 'M21 84H2C2 64 7 54 18 54C23 54 27 56 29 59', C(82, 36, 9), 'M79 84H98C98 64 93 54 82 54C77 54 73 56 71 59'],
  ],
};
