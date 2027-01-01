// Geometría pura.
// Rect  = { x, y, w, h }
// Matrix = [a, b, c, d, e, f] con x' = a·x + c·y + e, y' = b·x + d·y + f (orden de canvas)
// Puntos de trazo = array plano con STRIDE valores por punto: x, y, presión 0..1, inclinación 0..1, rumbo rad, ms

export const STRIDE = 6;

export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const invert = (m) => {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return [...IDENTITY];
  return [
    m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det,
  ];
};
export const applyMatrix = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const translation = (dx, dy) => [1, 0, 0, 1, dx, dy];
export const scaling = (sx, sy = sx, cx = 0, cy = 0) => [sx, 0, 0, sy, cx - sx * cx, cy - sy * cy];
export const rotation = (ang, cx = 0, cy = 0) => {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
};
/** Escala media de una matriz (para grosores). */
export const matrixScale = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

export const rect = (x, y, w, h) => ({ x, y, w, h });
export const rectFromPoints = (x0, y0, x1, y1) =>
  ({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
export const inflate = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
export const union = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
export const intersects = (a, b) =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export const containsPoint = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
export const containsRect = (a, b) =>
  b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
export const corners = (r) => [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
/** Caja que envuelve una lista de pares [x, y]. */
export function boundsOfPairs(pairs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pairs) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export const transformRect = (m, r) => boundsOfPairs(corners(r).map(([x, y]) => applyMatrix(m, x, y)));

/** Caja de un array plano de puntos de trazo. */
export function boundsOfPoints(pts, stride = STRIDE) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += stride) {
    const x = pts[i], y = pts[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** Aplica fn(x, y) → [x, y] a cada punto y conserva presión, inclinación, rumbo y tiempo. */
export function mapPoints(pts, fn, stride = STRIDE) {
  const out = pts.slice();
  for (let i = 0; i < out.length; i += stride) {
    const [x, y] = fn(out[i], out[i + 1]);
    out[i] = x; out[i + 1] = y;
  }
  return out;
}
export const distance = (x0, y0, x1, y1) => Math.hypot(x1 - x0, y1 - y0);
/** Distancia de (px, py) al segmento a-b, con el parámetro t del punto más cercano. */
export function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return { d: Math.hypot(px - ax - t * dx, py - ay - t * dy), t };
}
/** Distancia de un punto a la polilínea plana pts. */
export function polylineDistance(pts, x, y, stride = STRIDE) {
  if (pts.length <= stride) return Math.hypot(pts[0] - x, pts[1] - y);
  let best = Infinity;
  for (let i = stride; i < pts.length; i += stride) {
    const { d } = segmentDistance(x, y, pts[i - stride], pts[i - stride + 1], pts[i], pts[i + 1]);
    if (d < best) best = d;
  }
  return best;
}
/** ¿Está (x, y) dentro del polígono [[x, y], …]? (par-impar) */
export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Construye puntos de trazo desde pares [x, y] con presión constante. */
export const strokePoints = (pairs, pressure = 0.5) =>
  pairs.flatMap(([x, y], i) => [x, y, pressure, 0, 0, i * 8]);
