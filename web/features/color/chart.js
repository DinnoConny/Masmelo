// Carta de color como un muestrario de rotuladores: un anillo de vivos con negro y blanco, otro de grises
// y, por fuera, columnas de largos distintos que van de lo más oscuro a lo más claro.
// Todo en múltiplos de una unidad (el radio de la rueda de herramientas). Colores y claves propios.

import { oklchToHex, maxChroma, hexToOklch, luminance } from './convert.js';
import { lerp } from '../../core/util.js';

const TAU = Math.PI * 2, RAD = Math.PI / 180;
export const VIVID = [2.62, 2.96], GREY = [3.02, 3.35], FIRST = 3.42, DEPTH = 0.33;

// Bloques del anillo interior: [clave, [[tono, luz, croma] | '#color' …]].
const BLOCKS = [
  ['Ne', [[352, 0.68, 0.25], [20, 0.66, 0.24], [45, 0.72, 0.2], [70, 0.8, 0.18], [100, 0.92, 0.2], [122, 0.9, 0.24], [145, 0.85, 0.26]]],
  ['', ['#000000'], 'Negro'], ['', ['#ffffff'], 'Blanco'],
  ['Ne', [[165, 0.86, 0.2], [195, 0.88, 0.16], [225, 0.76, 0.16], [255, 0.62, 0.21], [280, 0.54, 0.26], [305, 0.6, 0.27], [330, 0.67, 0.28]], null, 7],
  ['Tt', [[55, 0.27, 0.05], [25, 0.3, 0.1], [350, 0.28, 0.09], [295, 0.25, 0.09], [262, 0.26, 0.08], [220, 0.28, 0.05], [160, 0.27, 0.05]]],
  ['Ps', [[15, 0.9, 0.06], [55, 0.92, 0.06], [95, 0.96, 0.08], [140, 0.94, 0.08], [185, 0.94, 0.06], [245, 0.91, 0.05], [305, 0.89, 0.06]]],
];
const GREYS = [['Gn', 0, 0], ['Gc', 62, 0.018], ['Gf', 240, 0.022], ['Gp', 105, 0.014]];

// Familias en el orden del círculo de tonos. Columna: [tono dentro, tono fuera, croma, luz dentro, luz fuera, celdas].
const FAMILIES = [
  ['Rs', [5, 2, 0.19, 0.58, 0.93, 4], [2, 8, 0.12, 0.48, 0.96, 7], [12, 14, 0.065, 0.46, 0.9, 4]],
  ['Ro', [20, 16, 0.2, 0.48, 0.8, 4], [27, 22, 0.235, 0.57, 0.95, 7], [30, 28, 0.1, 0.35, 0.74, 4]],
  ['Sa', [34, 38, 0.2, 0.64, 0.95, 5], [32, 42, 0.13, 0.58, 0.95, 4]],
  ['Na', [45, 55, 0.2, 0.64, 0.93, 5], [55, 68, 0.18, 0.7, 0.97, 6], [60, 68, 0.13, 0.56, 0.84, 4]],
  ['Pi', [46, 62, 0.085, 0.64, 0.97, 8], [40, 52, 0.065, 0.56, 0.95, 5], [62, 72, 0.07, 0.66, 0.96, 5]],
  ['Ti', [44, 60, 0.1, 0.36, 0.84, 6], [34, 48, 0.07, 0.3, 0.74, 5], [66, 76, 0.1, 0.42, 0.88, 6], [60, 72, 0.035, 0.32, 0.82, 5]],
  ['Am', [74, 86, 0.17, 0.74, 0.96, 4], [84, 94, 0.18, 0.79, 0.97, 6], [94, 102, 0.19, 0.87, 0.98, 5], [90, 98, 0.1, 0.6, 0.93, 3]],
  ['Li', [110, 110, 0.2, 0.84, 0.97, 4], [120, 116, 0.21, 0.74, 0.97, 7], [126, 122, 0.15, 0.6, 0.9, 4]],
  ['Ol', [110, 108, 0.085, 0.4, 0.87, 5], [122, 116, 0.06, 0.35, 0.8, 4], [100, 98, 0.045, 0.45, 0.88, 5]],
  ['Ve', [140, 134, 0.2, 0.6, 0.94, 5], [147, 142, 0.18, 0.48, 0.95, 8], [152, 148, 0.09, 0.34, 0.82, 5], [156, 152, 0.05, 0.5, 0.93, 4]],
  ['Me', [162, 162, 0.16, 0.64, 0.96, 6], [168, 168, 0.09, 0.44, 0.9, 4]],
  ['Tu', [182, 180, 0.13, 0.58, 0.96, 5], [192, 188, 0.12, 0.5, 0.97, 7], [198, 194, 0.06, 0.36, 0.84, 4]],
  ['Ci', [215, 208, 0.14, 0.64, 0.97, 7], [226, 218, 0.15, 0.57, 0.84, 3]],
  ['Az', [240, 230, 0.16, 0.52, 0.97, 8], [250, 242, 0.18, 0.47, 0.9, 5], [260, 254, 0.21, 0.42, 0.84, 5], [266, 262, 0.12, 0.3, 0.72, 4]],
  ['Pz', [252, 246, 0.05, 0.34, 0.92, 6], [232, 230, 0.035, 0.42, 0.88, 4], [268, 262, 0.055, 0.4, 0.84, 5]],
  ['Vi', [278, 276, 0.2, 0.4, 0.8, 4], [290, 288, 0.2, 0.46, 0.95, 8], [298, 296, 0.13, 0.34, 0.8, 4], [288, 288, 0.055, 0.38, 0.9, 5]],
  ['Ma', [312, 308, 0.15, 0.48, 0.94, 5], [320, 318, 0.07, 0.4, 0.86, 4]],
  ['Mg', [332, 328, 0.23, 0.54, 0.93, 6], [345, 342, 0.21, 0.5, 0.95, 7], [350, 350, 0.11, 0.36, 0.72, 4]],
];
const GAP_AFTER = { Ro: 2, Pi: 2, Am: 2, Ol: 2, Me: 2, Az: 2, Vi: 2, Mg: 2 };

const inGamut = (L, C, H) => oklchToHex(L, Math.min(C, maxChroma(L, H) * 0.97), H);
function columnCells([h0, h1, C, L0, L1, n]) {
  return Array.from({ length: n }, (_, k) => {
    const t = k / (n - 1), L = lerp(L0, L1, t), H = lerp(h0, h1 < h0 - 180 ? h1 + 360 : h1, t);
    return inGamut(L, C * (1 - 0.62 * Math.max(0, t - 0.25) ** 1.4), (H + 360) % 360);
  });
}

/** Celdas: [{ hex, code, a0, a1 en radianes, r0, r1 en unidades, group }]. Giran todas juntas. */
export function buildChart() {
  const cells = [], ring = (blocks, [r0, r1], gap, group) => {
    const count = blocks.reduce((s, b) => s + b.length, 0), step = (360 - gap * blocks.length) / count;
    let a = gap / 2;
    for (const block of blocks) { for (const c of block) { cells.push({ ...c, a0: a * RAD, a1: (a + step) * RAD, r0, r1, group }); a += step; } a += gap; }
  };
  ring(BLOCKS.map(([key, list, name, from = 0]) => list.map((c, i) => ({ hex: typeof c === 'string' ? c : inGamut(c[1], c[2], c[0]), code: name ?? `${key}${from + i + 1}` }))), VIVID, 7, 'vivid');
  ring(GREYS.map(([key, h, c]) => Array.from({ length: 11 }, (_, i) => ({ hex: oklchToHex(0.95 - i * 0.068, c * (0.5 + i / 20), h), code: `${key}${i}` }))), GREY, 7, 'grey');
  const total = FAMILIES.reduce((s, [, ...cols]) => s + cols.length, 0), gaps = FAMILIES.reduce((s, [key]) => s + (GAP_AFTER[key] ?? 0), 0), step = (360 - gaps) / total;
  let a = 0;
  for (const [key, ...columns] of FAMILIES) {
    columns.forEach((col, i) => {
      const list = columnCells(col);
      list.forEach((hex, k) => cells.push({ hex, code: `${key}${i + 1}${list.length - k}`, a0: a * RAD, a1: (a + step) * RAD, r0: FIRST + k * DEPTH, r1: FIRST + (k + 1) * DEPTH, group: 'column' }));
      a += step;
    });
    a += GAP_AFTER[key] ?? 0;
  }
  return cells;
}
export const outer = (cells) => cells.reduce((m, c) => Math.max(m, c.r1), 0);

const mod = (a) => ((a % TAU) + TAU) % TAU;
export const centreOf = (c) => ({ r: (c.r0 + c.r1) / 2, a: (c.a0 + c.a1) / 2 });
/** Celda bajo (x, y), en unidades desde el centro, con la carta girada `turn` radianes. null en los huecos. */
export function cellAt(cells, x, y, turn = 0) {
  const r = Math.hypot(x, y), a = mod(Math.atan2(y, x) - turn);
  return cells.find((c) => r >= c.r0 && r < c.r1 && a >= c.a0 && a < c.a1) ?? null;
}
export const findColor = (cells, hex) => cells.find((c) => c.hex === hex) ?? null;
const lab = (hex) => { const [L, C, h] = hexToOklch(hex), a = h * RAD; return [L, C * Math.cos(a), C * Math.sin(a)]; };
/** La celda más parecida a un color que no está en la carta. */
export function nearest(cells, hex) {
  const to = lab(hex), far = (c) => Math.hypot(...lab(c.hex).map((v, i) => v - to[i]));
  return cells.map((c) => [far(c), c]).reduce((a, b) => (b[0] < a[0] ? b : a))[1];
}
/** Celda vecina con las flechas: dx da la vuelta a la misma altura, dy va de dentro afuera. */
export function neighbour(cells, from, dx, dy) {
  const at = centreOf(from), turn = (c) => mod(centreOf(c).a - at.a);
  if (dx) {
    const row = cells.filter((c) => c !== from && at.r >= c.r0 && at.r < c.r1);
    return row.reduce((a, b) => ((dx > 0 ? turn(b) < turn(a) : turn(b) > turn(a)) ? b : a), row[0]) ?? from;
  }
  const off = (c) => Math.min(turn(c), TAU - turn(c)), side = cells.filter((c) => (dy > 0 ? c.r0 >= from.r1 - 1e-6 : c.r1 <= from.r0 + 1e-6) && off(c) < 0.16);
  return side.reduce((a, b) => { const d = (c) => Math.abs(centreOf(c).r - at.r) * 2 + off(c); return !a || d(b) < d(a) ? b : a; }, null) ?? from;
}

// Solo se perfila una muestra si apenas se distingue del papel.
function swatchEdge(paper) {
  const bg = luminance(paper), light = bg > 0.18;
  return (hex) => {
    const fg = luminance(hex);
    const contrast = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
    if (contrast >= 1.45) return null;
    const alpha = (1.45 - contrast) / 0.45 * (light ? 0.26 : 0.30);
    return light ? `rgba(53,45,39,${alpha})` : `rgba(255,248,236,${alpha})`;
  };
}

/** Dibuja la carta una vez, con `unit` px por unidad. Girarla después es mover la imagen. */
export function renderChart(cells, unit, dpr, paper = '#ffffff') {
  const edge = swatchEdge(paper);
  const canvas = document.createElement('canvas'), R = outer(cells) * unit + 1, k = Math.min(dpr, 1400 / R);
  canvas.width = canvas.height = Math.ceil(R * 2 * k);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(k, 0, 0, k, R * k, R * k);
  // El espacio entre muestras es solo visual. El área táctil conserva todo el sector.
  const inset = unit * 0.009, corner = unit * 0.038;
  for (const c of cells) {
    const inner = c.r0 * unit + inset, outer = c.r1 * unit - inset;
    const start = c.a0 + inset / inner, end = c.a1 - inset / inner;
    const point = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
    const mid = (inner + outer) / 2;
    ctx.beginPath();
    ctx.moveTo(...point(mid, start));
    ctx.arcTo(...point(outer, start), ...point(outer, start + corner * 2 / outer), corner);
    ctx.arc(0, 0, outer, start + corner / outer, end - corner / outer);
    ctx.arcTo(...point(outer, end), ...point(mid, end), corner);
    ctx.arcTo(...point(inner, end), ...point(inner, end - corner * 2 / inner), corner);
    ctx.arc(0, 0, inner, end - corner / inner, start + corner / inner, true);
    ctx.arcTo(...point(inner, start), ...point(mid, start), corner);
    ctx.closePath();
    ctx.fillStyle = c.hex;
    ctx.fill();
    const stroke = edge(c.hex);
    if (stroke) {
      // El recorte deja solo el píxel interior y conserva el hueco entre tonos.
      ctx.save(); ctx.clip();
      ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke();
      ctx.restore();
    }
  }
  return { canvas, R };
}
