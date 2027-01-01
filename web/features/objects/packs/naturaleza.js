import { L, C, S, N } from '../path.js';

const petals = (cx, cy, count, inner, outer, width) => Array.from({ length: count }, (_, i) => {
  const a = (i * 2 * Math.PI) / count - Math.PI / 2, p = (r, s) => `${(cx + r * Math.cos(a) - s * Math.sin(a)).toFixed(1)} ${(cy + r * Math.sin(a) + s * Math.cos(a)).toFixed(1)}`;
  const m = (inner + outer) * 0.58;
  return `M${p(inner, -width * 0.25)}C${p(m, -width)} ${p(outer, -width * 0.8)} ${p(outer, 0)}C${p(outer, width * 0.8)} ${p(m, width)} ${p(inner, width * 0.25)}`;
});
const rays = (cx, cy, count, r0, r1) => Array.from({ length: count }, (_, i) => {
  const a = (i * 2 * Math.PI) / count, c = Math.cos(a), s = Math.sin(a);
  return L(cx + r0 * c, cy + r0 * s, cx + r1 * c, cy + r1 * s);
});

export const naturaleza = {
  id: 'naturaleza', name: 'Naturaleza', description: 'Siluetas sencillas, cómodas para acuarela', size: 1.8, ref: 100,
  objects: [
    ['Hoja', 'planta verde', 'M15 86C4 44 36 10 92 8C94 64 58 98 15 86Z', 'M4 98C24 76 46 50 74 28', S(L(36, 60, 36, 40)), S(L(52, 45, 54, 27)), S(L(34, 62, 56, 64)), S(L(50, 47, 72, 48))],
    ['Rama', 'hojas planta tallo', 'M50 98C48 70 50 40 54 14', 'M54 16C44 10 46 2 56 0C64 6 62 12 54 16Z', ...[[50, 78, 1], [49, 62, -1], [50, 46, 1], [51, 32, -1]].map(([x, y, s]) => `M${x} ${y}C${x + s * 8} ${y - 18} ${x + s * 24} ${y - 22} ${x + s * 36} ${y - 18}C${x + s * 32} ${y - 4} ${x + s * 18} ${y + 4} ${x} ${y}Z`)],
    ['Flor', 'margarita pétalos jardín', petals(50, 36, 8, 9, 34, 9), C(50, 36, 9), 'M50 71C52 80 50 90 48 99', 'M50 88C56 76 66 74 76 76C72 86 62 92 50 88Z'],
    ['Tulipán', 'flor jardín', 'M50 56C32 56 26 42 30 12C38 16 42 20 44 26C46 16 48 10 50 6C52 10 54 16 56 26C58 20 62 16 70 12C74 42 68 56 50 56Z', 'M50 56V98', 'M50 96C34 92 26 78 26 62C40 68 48 80 50 96Z', 'M50 96C64 90 72 80 74 68C60 72 52 82 50 96Z'],
    ['Árbol', 'copa tronco bosque', 'M42 70C22 74 8 62 12 46C4 34 14 20 28 20C34 6 62 4 70 18C86 18 96 32 88 46C94 62 78 74 58 70', 'M42 98C45 86 45 78 42 66M58 98C55 86 55 78 58 66', 'M36 98H64', S('M50 74V54M50 62L62 50')],
    ['Pino', 'árbol bosque navidad', 'M50 2L70 30H60L80 56H68L90 84H10L32 56H20L40 30H30Z', L(43, 84, 43, 98, 57, 98, 57, 84)],
    ['Cactus', 'desierto planta', 'M38 96V22A12 12 0 0 1 62 22V54H68A6 6 0 0 0 74 48V38A7 7 0 0 1 88 38V50A18 18 0 0 1 70 68H62V96', 'M38 76H30A18 18 0 0 1 12 58V46A7 7 0 0 1 26 46V56A6 6 0 0 0 32 62H38', L(22, 96, 78, 96), S(L(50, 24, 50, 34)), S(L(50, 46, 50, 56)), S(L(50, 68, 50, 78))],
    ['Montañas', 'paisaje cima nieve', L(0, 84, 36, 20, 56, 56, 68, 38, 100, 84, 0, 84), L(24, 41.5, 32, 46, 37, 38, 43, 45, 49, 43)],
    ['Sol', 'día clima luz', C(50, 50, 22), rays(50, 50, 12, 31, 46)],
    ['Luna', 'noche estrellas', 'M60 10A42 42 0 1 0 92 66A36 36 0 0 1 60 10Z', N(80, 26, 10, 4, { r2: 3.5 }), N(94, 46, 5, 4, { r2: 2 })],
    ['Nube con lluvia', 'clima agua tormenta', 'M26 58C12 58 4 50 4 39C4 28 13 21 23 21C26 10 36 4 47 4C59 4 69 11 72 23C86 22 96 30 96 41C96 51 87 58 75 58Z', ...[[26, 70], [48, 76], [70, 70]].map(([x, y]) => `M${x} ${y}C${x + 8} ${y + 11} ${x + 7} ${y + 20} ${x} ${y + 20}C${x - 7} ${y + 20} ${x - 8} ${y + 11} ${x} ${y}Z`)],
    ['Olas', 'mar agua onda', ...[28, 50, 72].map((y) => `M0 ${y}C8 ${y - 14} 18 ${y - 14} 25 ${y}C32 ${y + 10} 42 ${y + 10} 50 ${y}C58 ${y - 14} 68 ${y - 14} 75 ${y}C82 ${y + 10} 92 ${y + 10} 100 ${y}`)],
    ['Gota', 'agua líquido', 'M50 4C70 34 84 50 84 66A34 32 0 0 1 16 66C16 50 30 34 50 4Z', S('M28 66A22 20 0 0 0 46 86')],
    ['Seta', 'hongo bosque', 'M6 50C6 22 26 6 50 6C74 6 94 22 94 50C80 58 20 58 6 50Z', 'M37 55C40 70 38 82 34 94C44 98 56 98 66 94C62 82 60 70 63 55', C(34, 32, 7), C(62, 24, 5.5), C(74, 42, 5)],
    ['Pájaro', 'ave animal', 'M6 44L20 36C22 22 32 14 44 16C56 18 60 28 64 38C74 46 88 46 98 42C92 64 74 78 52 76C32 74 20 62 20 46Z', 'M40 48C50 62 66 62 76 52', C(33, 30, 2.2), L(44, 76, 40, 94), L(56, 76, 54, 94)],
    ['Pez', 'mar animal', 'M4 50C20 24 50 20 72 46C80 38 88 32 98 30C92 44 92 58 98 72C88 70 80 62 72 54C50 80 20 76 4 50Z', C(22, 44, 3), 'M36 36C42 46 42 56 36 64'],
    ['Piedras', 'roca suelo', 'M4 84C2 62 14 44 34 44C52 44 62 60 62 84Z', 'M54 58C58 40 84 42 92 60C98 72 98 80 96 84H62', L(0, 84, 100, 84), S('M20 62C24 56 30 54 36 55')],
  ],
};
