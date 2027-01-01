// Cuentas de la rueda: piezas anulares, escalas de valores y colocación. Sin DOM.

import { clamp, hexToRgb } from '../../core/util.js';

export const DISC = 116;                 // radio exterior del anillo con escala 1
export const R1 = 71, R0 = 25;           // ranuras: R1..DISC · valores: R0..R1 · punto de color: R0
export const HALF = DISC + 8;            // media caja del SVG; la ranura elegida sobresale un poco
export const STEP = 36;                  // ocho ranuras y, a la izquierda, Deshacer y Rehacer
/** Ángulo del centro de cada ranura, en grados: desde arriba a la izquierda, en el sentido del reloj. */
export const slotAngle = (i) => -126 + i * STEP;
export const TOP = 72;                   // borde inferior de la barra superior
export const EDGE = 14;
export const MIN_SCALE = 0.95, MAX_SCALE = 1.7;      // por debajo, las piezas no llegan a 40 px
const MAGNET = 40;                       // a esta distancia del borde, la rueda se arrima
const STRIP_H = 32, STRIP_W = 232;

const RAD = Math.PI / 180;
export const polar = (r, deg) => [r * Math.cos(deg * RAD), r * Math.sin(deg * RAD)];
const n = (v) => Math.round(v * 100) / 100;
const pt = (r, deg) => polar(r, deg).map(n).join(' ');

/** Pieza anular con esquinas redondeadas. El hueco entre piezas es paralelo: mide lo mismo dentro y fuera. */
export function sector(r0, r1, a0, a1, corner = 9, gap = 4) {
  const inset = (r) => (gap / 2 / r) / RAD, turn = (r) => (corner / r) / RAD;
  const i0 = a0 + inset(r0), i1 = a1 - inset(r0), o0 = a0 + inset(r1), o1 = a1 - inset(r1);
  const big = (x, y) => (y - x > 180 ? 1 : 0);
  const os = o0 + turn(r1), oe = o1 - turn(r1), is = i0 + turn(r0), ie = i1 - turn(r0);
  return `M${pt(r1, os)}A${r1} ${r1} 0 ${big(os, oe)} 1 ${pt(r1, oe)}Q${pt(r1, o1)} ${pt(r1 - corner, o1)}`
    + `L${pt(r0 + corner, i1)}Q${pt(r0, i1)} ${pt(r0, ie)}A${r0} ${r0} 0 ${big(is, ie)} 0 ${pt(r0, is)}Q${pt(r0, i0)} ${pt(r0 + corner, i0)}`
    + `L${pt(r1 - corner, o0)}Q${pt(r1, o0)} ${pt(r1, os)}Z`;
}
export const arc = (r, a0, a1) => `M${pt(r, a0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${pt(r, a1)}`;

// ---- valores ----
const MIN = 0.3, MAX = 600, SPAN = Math.log(MAX / MIN);
const nice = (v) => (v < 20 ? Math.round(v * 10) / 10 : v < 100 ? Math.round(v * 2) / 2 : Math.round(v));
const number = (t) => parseFloat(String(t).replace(',', '.'));
const percent = {
  toT: (v) => clamp(v, 0, 1), fromT: (t) => Math.round(clamp(t, 0, 1) * 100) / 100,
  format: (v) => `${Math.round(v * 100)} %`, parse: (t) => number(t) / 100,
};
/** Cada valor: posición 0..1 del deslizador (el grosor, en escala logarítmica), texto y valores rápidos. */
export const VALUES = {
  size: {
    label: 'Grosor', icon: 'wheel-size', presets: [2, 8, 24, 60],
    toT: (v) => clamp(Math.log(Math.max(v, MIN) / MIN) / SPAN, 0, 1), fromT: (t) => nice(MIN * Math.exp(clamp(t, 0, 1) * SPAN)),
    format: (v) => String(v < 100 ? Math.round(v * 10) / 10 : Math.round(v)).replace('.', ','), parse: number,
    limit: (v) => clamp(v, MIN, MAX),
  },
  opacity: { label: 'Opacidad', icon: 'wheel-opacity', presets: [0.25, 0.5, 0.75, 1], ...percent, fromT: (t) => Math.max(0.01, percent.fromT(t)), limit: (v) => clamp(v, 0.01, 1) },
  smoothing: { label: 'Suavizado', icon: 'wheel-smoothing', presets: [0, 0.25, 0.5, 1], ...percent, limit: (v) => clamp(v, 0, 1) },
};
/** Siguiente grosor con las teclas: sube o baja alrededor de un 15 %, y siempre cambia. */
export function stepSize(v, dir) {
  const next = nice(v * 1.15 ** dir);
  return VALUES.size.limit(Math.abs(next - v) < 0.1 ? Math.round((v + dir * 0.1) * 10) / 10 : next);
}
/** Ancho del trazo de muestra de una ranura, en px: real hasta 4 y comprimido después. */
export const sampleWidth = (size) => (size <= 4 ? Math.max(1.1, size) : Math.min(20, 4 + 2.6 * Math.log2(size / 4)));
/** Lo mismo en una casilla pequeña, donde un trazo ancho se empasta. */
export const cellWidth = (size) => sampleWidth(size) * (size > 4 ? 0.66 : 1);

// ---- deslizar sobre un valor ----
const NEAR = 50, FAR = 220;
/** Recorrido que cuenta según lo lejos que esté el dedo del eje: 1 cerca, 0,15 lejos. */
export const fineGain = (away) => 1 - 0.85 * clamp((Math.abs(away) - NEAR) / (FAR - NEAR), 0, 1);
/** Parada suave: cerca de un tope el valor se queda en él un momento y luego alcanza al dedo, sin saltos. */
export function detent(t, stops, width) {
  for (const s of stops) {
    const d = (t - s) / width;
    if (Math.abs(d) < 1) return s + Math.sign(d) * width * Math.max(0, (Math.abs(d) - 0.5) * 2);
  }
  return t;
}


const luma = (hex) => { const [r, g, b] = hexToRgb(hex ?? '#000000'); return 0.299 * r + 0.587 * g + 0.114 * b; };
/** Con esa opacidad, el color casi no se distingue del disco claro u oscuro. */
export const isFaint = (hex, opacity, light) => Math.abs(luma(hex) - (light ? 252 : 44)) * opacity < 30;
export const isLight = (hex) => luma(hex) > 186;

/** La tinta con más contraste sobre el color de una ranura. */
export function labelInk(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (y + 0.05) / 0.05 > 1.05 / (y + 0.05) ? '#000000' : '#ffffff';
}

// ---- colocación ----
export const fitScale = (scale, w, h) =>
  clamp(scale, MIN_SCALE, Math.max(MIN_SCALE, Math.min(MAX_SCALE, (w - 2 * EDGE) / (2 * DISC), (h - TOP - EDGE) / (2 * DISC))));

/** Centro de la rueda dentro de la ventana. */
export function placeWheel({ x, y, scale }, w, h) {
  const s = fitScale(scale, w, h), r = DISC * s;
  return {
    x: clamp(x ?? EDGE + r, EDGE + r, Math.max(EDGE + r, w - EDGE - r)),
    y: clamp(y ?? TOP + r, TOP + r, Math.max(TOP + r, h - EDGE - r)), scale: s,
  };
}
/** Dónde se queda la rueda al soltarla: dentro de la ventana y arrimada al borde si estaba cerca. */
export function settle(p, w, h) {
  const q = placeWheel(p, w, h), r = DISC * q.scale + EDGE;
  const pull = (v, lo, hi) => (v - lo < MAGNET ? lo : hi - v < MAGNET ? hi : v);
  return placeWheel({ x: pull(q.x, r, w - r), y: pull(q.y, DISC * q.scale + TOP, h - r), scale: q.scale }, w, h);
}
/** La tira de la paleta: debajo de la rueda, o encima si abajo no cabe. */
export function stripByWheel({ x, y, scale }, w, h) {
  const r = DISC * scale, width = Math.min(w - 2 * EDGE, Math.max(STRIP_W, 2 * r));
  const below = y + r + 12, above = y - r - 12 - STRIP_H;
  const top = below + STRIP_H <= h - EDGE || above < TOP ? Math.min(below, h - EDGE - STRIP_H) : above;
  return { left: clamp(x - width / 2, EDGE, Math.max(EDGE, w - EDGE - width)), top, width, upright: false };
}
/** Borde más cercano para la barra y posición (0..1) a lo largo de él. */
export function dockAt(px, py, w, h) {
  const d = { left: px, right: w - px, top: py - TOP, bottom: h - py };
  const edge = Object.keys(d).reduce((a, b) => (d[b] < d[a] ? b : a));
  const along = edge === 'left' || edge === 'right' ? (py - TOP) / (h - TOP) : px / w;
  return { edge, along: clamp(along, 0, 1) };
}
/** La barra mínima termina en una esquina o en el centro de su borde. */
export const toCorner = ({ edge, along }) => ({ edge, along: along < 0.34 ? 0 : along > 0.66 ? 1 : 0.5 });
/** La tira pegada a la barra por dentro; en los lados va en vertical. */
export function stripByBar({ edge, x, y, width, height }, w) {
  if (edge === 'left' || edge === 'right') return { left: edge === 'left' ? x + width + 8 : x - 8 - STRIP_H, top: y, height: Math.min(STRIP_W + 20, height), upright: true };
  const size = Math.min(w - 2 * EDGE, 340);
  return { left: clamp(x + width / 2 - size / 2, EDGE, w - EDGE - size), top: edge === 'top' ? y + height + 8 : y - 8 - STRIP_H, width: size, upright: false };
}
/** Casillas por línea para que la barra quepa, sin dejar una última línea casi vacía. */
export function barLines(count, available, cell) {
  const per = Math.max(1, Math.floor(available / cell)), lines = Math.ceil(count / per);
  return { lines, per: Math.ceil(count / lines) };
}
