import { L, P, C, F, D } from '../path.js';

// Punta rellena en (x, y) con dirección en grados.
const tip = (x, y, deg, s = 15) => {
  const a = (deg * Math.PI) / 180, p = (r, t) => [x + r * Math.cos(a + t), y + r * Math.sin(a + t)];
  return F(P(x, y, ...p(-s, 0.42), ...p(-s * 0.72, 0), ...p(-s, -0.42)));
};
const open = (x, y, deg, s = 18) => {
  const a = (deg * Math.PI) / 180, p = (t) => [x - s * Math.cos(a + t), y - s * Math.sin(a + t)];
  return L(...p(0.6), x, y, ...p(-0.6));
};

export const flechas = {
  id: 'flechas', name: 'Flechas', description: 'Rectas, en codo, curvas y de bloque', size: 2, ref: 100,
  objects: [
    ['Flecha', 'derecha recta conector', L(0, 50, 90, 50), tip(100, 50, 0)],
    ['Línea', 'recta conector segmento sin punta', L(0, 50, 100, 50)],
    ['Flecha abierta', 'derecha recta línea', L(0, 50, 100, 50), open(100, 50, 0)],
    ['Doble punta', 'ida vuelta bidireccional', L(10, 50, 90, 50), tip(100, 50, 0), tip(0, 50, 180)],
    ['Discontinua', 'punteada dependencia', D(0, 50, 88, 50), tip(100, 50, 0)],
    ['Con origen', 'punto inicio conector', F(C(6, 50, 6)), L(6, 50, 90, 50), tip(100, 50, 0)],
    ['Herencia', 'uml generalización triángulo', L(0, 50, 80, 50), P(100, 50, 80, 39, 80, 61)],
    ['Agregación', 'uml composición rombo', P(0, 50, 13, 41.5, 26, 50, 13, 58.5), L(26, 50, 100, 50), open(100, 50, 0, 15)],
    ['Codo', 'esquina ángulo conector', L(0, 20, 80, 20, 80, 74), tip(80, 84, 90)],
    ['Codo doble', 'escalón conector zeta', L(0, 20, 50, 20, 50, 80, 90, 80), tip(100, 80, 0)],
    ['Codo curvo', 'esquina redondeada conector', 'M0 20H56A24 24 0 0 1 80 44V74', tip(80, 84, 90)],
    ['Curva', 'arco salto', 'M4 76C18 24 66 14 90 56', tip(95, 67, 64)],
    ['Curva en S', 'onda conector', 'M0 78C50 78 42 22 89 22', tip(100, 22, 0)],
    ['Retorno', 'vuelta u', 'M16 88V44A30 30 0 0 1 76 44V76', tip(76, 88, 90)],
    ['Circular', 'ciclo repetir bucle', 'M82 29A39 39 0 1 0 89 55', tip(88, 38, 62, 17)],
    ['Ciclo', 'sincronizar repetir actualizar', 'M14 42A37 37 0 0 1 78 25', tip(85, 35, 54), 'M86 58A37 37 0 0 1 22 75', tip(15, 65, 234)],
    ['Bifurcación', 'dividir rama', L(0, 50, 42, 50), L(90, 20, 42, 20, 42, 80, 90, 80), tip(100, 20, 0), tip(100, 80, 0)],
    ['Bloque', 'gruesa derecha', P(0, 34, 58, 34, 58, 12, 100, 50, 58, 88, 58, 66, 0, 66)],
    ['Bloque doble', 'gruesa ida vuelta', P(0, 50, 30, 18, 30, 36, 70, 36, 70, 18, 100, 50, 70, 82, 70, 64, 30, 64, 30, 82)],
    ['Bloque curvo', 'gruesa giro', 'M4 92C4 48 26 30 60 30V10L98 44L60 78V58C36 58 24 66 4 92Z'],
    ['Cheurón', 'paso etapa proceso', P(0, 22, 72, 22, 100, 50, 72, 78, 0, 78, 24, 50)],
    ['A mano', 'suelta boceto bucle', 'M2 70C24 20 62 20 58 46C55 66 32 60 40 42C48 24 78 28 92 62', open(93, 65, 68, 20)],
  ],
};
