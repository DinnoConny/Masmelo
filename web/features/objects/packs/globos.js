import { L, P, C, R, F, S } from '../path.js';

const line = (x, y, w) => S(L(x, y, x + w, y));

export const globos = {
  id: 'globos', name: 'Globos y notas', description: 'Diálogo, avisos y llamadas de atención', size: 2, ref: 100,
  objects: [
    ['Globo de diálogo', 'hablar bocadillo chat', 'M14 8H86A12 12 0 0 1 98 20V58A12 12 0 0 1 86 70H42L22 92V70H14A12 12 0 0 1 2 58V20A12 12 0 0 1 14 8Z'],
    ['Globo ovalado', 'hablar bocadillo cómic', 'M34 74C14 69 2 57 2 41C2 21 23 8 50 8C77 8 98 21 98 41C98 61 77 75 50 75L26 95C32 87 34 81 34 74Z'],
    ['Pensamiento', 'idea nube bocadillo', 'M24 66C10 66 2 57 2 46C2 36 9 29 19 28C21 14 33 6 47 6C59 6 69 12 73 23C88 23 98 32 98 44C98 57 88 66 74 66Z', C(26, 80, 7), C(13, 93, 4)],
    ['Grito', 'explosión cómic sorpresa', P(50, 2, 58, 22, 76, 8, 76, 28, 98, 26, 84, 43, 100, 56, 80, 60, 86, 82, 65, 71, 54, 98, 45, 73, 22, 88, 27, 65, 2, 64, 18, 48, 2, 30, 24, 30, 22, 10, 41, 23)],
    ['Conversación', 'chat mensajes dos', 'M12 6H58A10 10 0 0 1 68 16V34A10 10 0 0 1 58 44H26L12 56V44A10 10 0 0 1 2 34V16A10 10 0 0 1 12 6Z', 'M78 36H88A10 10 0 0 1 98 46V68A10 10 0 0 1 88 78V92L72 78H42A10 10 0 0 1 32 68V54', line(16, 20, 38), line(16, 30, 24)],
    ['Nota adhesiva', 'post-it papel recordatorio', 'M6 6H94V68L68 94H6Z', 'M94 68H74A6 6 0 0 0 68 74V94'],
    ['Nota con cinta', 'papel pegada recordatorio', R(8, 16, 84, 80), P(33, 8, 66, 5, 67, 20, 34, 23), line(22, 42, 56), line(22, 56, 56), line(22, 70, 34)],
    ['Libreta', 'cuaderno apuntes espiral', R(14, 6, 78, 90, 6), L(30, 6, 30, 96), [20, 38, 56, 74].map((y) => L(6, y + 4, 21, y + 4)), line(42, 28, 38), line(42, 42, 38), line(42, 56, 24)],
    ['Cinta', 'banner título listón', P(18, 28, 82, 28, 82, 68, 18, 68), L(18, 38, 0, 38, 10, 58, 0, 78, 32, 78, 32, 68), L(82, 38, 100, 38, 90, 58, 100, 78, 68, 78, 68, 68), L(18, 68, 32, 78), L(82, 68, 68, 78)],
    ['Etiqueta', 'precio marca tag', 'M4 50L34 18H90A6 6 0 0 1 96 24V76A6 6 0 0 1 90 82H34Z', C(33, 50, 6)],
    ['Alfiler', 'ubicación mapa lugar pin', 'M50 97C32 70 16 54 16 36A34 34 0 0 1 84 36C84 54 68 70 50 97Z', C(50, 36, 12)],
    ['Aviso', 'advertencia alerta peligro', 'M43 11A8 8 0 0 1 57 11L97 82A8 8 0 0 1 90 94H10A8 8 0 0 1 3 82Z', L(50, 36, 50, 62), F(C(50, 77, 4))],
    ['Información', 'ayuda dato', C(50, 50, 45), L(50, 45, 50, 73), F(C(50, 28, 4))],
    ['Llave de cierre', 'agrupar corchete nota', 'M30 4C48 4 44 20 44 32C44 44 48 50 60 50C48 50 44 56 44 68C44 80 48 96 30 96', line(70, 42, 28), line(70, 54, 20)],
    ['Idea', 'bombilla luz ocurrencia', 'M37 74C37 62 22 56 22 36A28 28 0 0 1 78 36C78 56 63 62 63 74Z', L(38, 83, 62, 83), L(43, 92, 57, 92), S('M44 74L40 46C40 39 50 39 50 46C50 39 60 39 60 46L56 74')],
  ],
};
