// Medidas de los elementos y colocación de las cotas. Puro: recibe kinds, no toca el DOM.

import { STRIDE, multiply, rotation, scaling, distance, segmentDistance, boundsOfPairs, union, corners as rectCorners } from '../../core/geom.js';

/** Medidas de un trazo plano: longitud, área, si se cierra y si es una recta. */
export function measureStroke(points, { fill = false, size = 0, stride = STRIDE } = {}) {
  const n = Math.floor(points.length / stride);
  const out = { length: 0, area: 0, closed: false, straight: null, box: null };
  if (!n) return out;
  const x0 = points[0], y0 = points[1], x1 = points[(n - 1) * stride], y1 = points[(n - 1) * stride + 1];
  const pairs = [[x0, y0]];
  let twice = 0;
  for (let i = 1; i < n; i++) {
    const [px, py] = pairs[i - 1], x = points[i * stride], y = points[i * stride + 1];
    out.length += Math.hypot(x - px, y - py);
    twice += (px - x0) * (y - y0) - (x - x0) * (py - y0);      // relativo al inicio: exacto lejos del origen
    pairs.push([x, y]);
  }
  out.box = boundsOfPairs(pairs);
  const gap = distance(x0, y0, x1, y1);
  out.closed = n > 3 && (fill || gap <= Math.max(size * 1.5, out.length * 0.03));
  if (out.closed) { out.area = Math.abs(twice) / 2; out.length += gap; }
  else if (gap > 0 && pairs.every(([x, y]) => segmentDistance(x, y, x0, y0, x1, y1).d <= gap * 0.015)) {
    out.straight = [[x0, y0], [x1, y1]];
    out.length = gap;
  }
  return out;
}

const cache = new WeakMap();
/** Medidas de un elemento: { box, quad?, length, area, closed, straight }. */
export function measureItem(item, kinds) {
  let m = cache.get(item);
  if (m) return m;
  if (Array.isArray(item.points) && item.points.length >= STRIDE) m = measureStroke(item.points, { fill: item.brush === 'fill', size: item.size });
  else {
    const outline = kinds.outline(item);
    m = { box: boundsOfPairs(outline), quad: item.m && outline.length === 4 ? outline : null, length: 0, area: 0, closed: false, straight: null };
  }
  cache.set(item, m);
  return m;
}
const pairsOf = (item, kinds) => {
  if (!Array.isArray(item.points)) return kinds.outline(item);
  const out = [];
  for (let i = 0; i + 1 < item.points.length; i += STRIDE) out.push([item.points[i], item.points[i + 1]]);
  return out;
};
/** Giro en radianes con el que before pasó a ser after, o 0 si no fue un giro (admite escala uniforme). */
export function turnBetween(before, after) {
  const p = before?.points, q = after?.points;
  if (!p || !q || p === q || p.length !== q.length || p.length < STRIDE * 2) return 0;
  let far = 0, best = 0;
  for (let i = STRIDE; i < p.length; i += STRIDE) { const d = distance(p[0], p[1], p[i], p[i + 1]); if (d > best) { best = d; far = i; } }
  const u = [p[far] - p[0], p[far + 1] - p[1]], v = [q[far] - q[0], q[far + 1] - q[1]], k = Math.hypot(...v) / best;
  if (!(k > 0)) return 0;
  const ang = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]), c = Math.cos(ang) * k, s = Math.sin(ang) * k;
  for (let i = 0; i < p.length; i += STRIDE) {
    const x = p[i] - p[0], y = p[i + 1] - p[1];
    if (Math.hypot(q[0] + c * x - s * y - q[i], q[1] + s * x + c * y - q[i + 1]) > best * k * 1e-3) return 0;
  }
  return Math.abs(ang) < 1e-9 ? 0 : ang;
}
export const measurable = (item) => item && item.type !== 'label' && !item.brush?.startsWith('mask');

/**
 * Marco de medida de uno o varios elementos, con la caja girada angle radianes:
 * { corners: 4 esquinas, w, h, ang, center, length, area, closed, straight }. null si no hay nada que medir.
 */
export function frameOf(items, kinds, angle = 0) {
  const chosen = items.filter(measurable), list = chosen.map((it) => measureItem(it, kinds)).filter((m) => m.box);
  if (!list.length) return null;
  const one = list.length === 1 ? list[0] : null;
  const corners = one?.quad ?? (Math.abs(angle) < 1e-9 ? rectCorners(list.reduce((r, m) => union(r, m.box), null)) : turnedBox(chosen, kinds, angle));
  const [a, b, c, d] = corners;
  return {
    corners, w: distance(...a, ...b), h: distance(...a, ...d), ang: Math.atan2(b[1] - a[1], b[0] - a[0]),
    center: [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2],
    length: list.reduce((s, m) => s + m.length, 0),
    area: list.every((m) => m.closed) ? list.reduce((s, m) => s + m.area, 0) : 0,
    closed: list.every((m) => m.closed), straight: one?.straight ?? null,
  };
}

function turnedBox(items, kinds, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const box = boundsOfPairs(items.flatMap((it) => pairsOf(it, kinds).map(([x, y]) => [x * c + y * s, y * c - x * s])));
  return rectCorners(box).map(([x, y]) => [x * c - y * s, x * s + y * c]);
}

/** Medidas que merece la pena mostrar. En una recta horizontal o vertical sobra la caja. */
export function measuresOf(frame) {
  const out = [], big = Math.max(frame.w, frame.h);
  if (!big) return out;
  const flat = Math.min(frame.w, frame.h) < big * 0.01;
  if (!(flat && frame.straight)) {
    if (frame.w >= big * 0.01) out.push('w');
    if (frame.h >= big * 0.01) out.push('h');
  }
  if (frame.length > 0) out.push('length');
  if (frame.area > 0) out.push('area');
  return out;
}
export const valueOf = (frame, measure) => frame[measure];

/**
 * Borde donde se apoya una medida: { p, q, mid, t (a lo largo), n (hacia fuera), dim: admite flechas }.
 * edge 0 | 1 elige entre los dos bordes opuestos.
 */
export function edgeOf(frame, measure, edge = 0) {
  const [a, b, c, d] = frame.corners;
  const straight = measure === 'length' && frame.straight;
  const [p, q] = straight || (measure === 'h' ? (edge ? [a, d] : [b, c]) : edge ? [a, b] : [d, c]);
  const len = distance(...p, ...q);
  const t = len ? [(q[0] - p[0]) / len, (q[1] - p[1]) / len] : [Math.cos(frame.ang), Math.sin(frame.ang)];
  const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  let n = [-t[1], t[0]];
  const away = straight ? (Math.abs(n[1]) > 1e-6 ? n[1] : n[0])             // recta: por debajo
    : n[0] * (mid[0] - frame.center[0]) + n[1] * (mid[1] - frame.center[1]) || (edge ? -1 : 1) * (measure === 'h' ? n[0] : n[1]);
  if (away < 0) n = [-n[0], -n[1]];
  return { p, q, mid, t, n, dim: !!straight || measure === 'w' || measure === 'h' };
}

/** Cota de una etiqueta ligada: extremos desplazados, centro y líneas de referencia. */
export function placeOn(edge, along, out) {
  const move = ([x, y]) => [x + edge.t[0] * along + edge.n[0] * out, y + edge.t[1] * along + edge.n[1] * out];
  return { a: move(edge.p), b: move(edge.q), at: move(edge.mid), ext: [[edge.p, move(edge.p)], [edge.q, move(edge.q)]] };
}

/**
 * Matriz que lleva una medida a un valor nuevo desde el centro del marco.
 * keep: ancho y alto cambian a la vez. Longitud y área siempre conservan la proporción.
 */
export function resizeMatrix(frame, measure, value, keep = true) {
  const from = frame[measure];
  if (!(from > 0) || !(value > 0)) return null;
  const k = measure === 'area' ? Math.sqrt(value / from) : value / from;
  const [cx, cy] = frame.center;
  if (keep || (measure !== 'w' && measure !== 'h')) return scaling(k, k, cx, cy);
  const local = measure === 'w' ? scaling(k, 1, cx, cy) : scaling(1, k, cx, cy);
  return multiply(rotation(frame.ang, cx, cy), multiply(local, rotation(-frame.ang, cx, cy)));
}

/** Ángulo de a hacia b en grados, 0..360, positivo en sentido contrario al reloj. */
export function angleOf([x0, y0], [x1, y1]) {
  const deg = (Math.atan2(y0 - y1, x1 - x0) * 180) / Math.PI;
  return deg < -1e-9 ? deg + 360 : Math.abs(deg);
}
/** Lleva b al múltiplo de step grados más cercano visto desde a. */
export function snapAngle([x0, y0], [x1, y1], step = 15) {
  const r = Math.hypot(x1 - x0, y1 - y0), k = (step * Math.PI) / 180, ang = Math.round(Math.atan2(y1 - y0, x1 - x0) / k) * k;
  return [x0 + r * Math.cos(ang), y0 + r * Math.sin(ang)];
}
