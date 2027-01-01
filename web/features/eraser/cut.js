// Corte de trazos por la línea central. Puro: puntos planos con STRIDE valores.
// Cápsula = { ax, ay, bx, by }: el recorrido de la cuchilla entre dos posiciones.

import { STRIDE } from '../../core/geom.js';
import { lerp } from '../../core/util.js';

const TAU = Math.PI * 2;

/** Punto interpolado entre los índices i y j (de punto) con parámetro t. El rumbo va por el arco corto. */
export function between(pts, i, j, t) {
  const a = i * STRIDE, b = j * STRIDE, out = [];
  for (let k = 0; k < STRIDE; k++) out.push(lerp(pts[a + k], pts[b + k], t));
  let turn = (pts[b + 4] - pts[a + 4]) % TAU;
  if (turn > Math.PI) turn -= TAU; else if (turn < -Math.PI) turn += TAU;
  out[4] = pts[a + 4] + turn * t;
  return out;
}

// Tramo [t0, t1] del segmento p→q dentro de un círculo, o null.
function inCircle(px, py, qx, qy, cx, cy, r) {
  const dx = qx - px, dy = qy - py, fx = px - cx, fy = py - cy;
  const a = dx * dx + dy * dy, b = fx * dx + fy * dy, c = fx * fx + fy * fy - r * r;
  if (a < 1e-18) return c < 0 ? [0, 1] : null;
  const disc = b * b - a * c;
  if (disc <= 0) return null;
  const s = Math.sqrt(disc);
  return [(-b - s) / a, (-b + s) / a];
}

/** Parte del segmento p→q a menos de r de la cápsula, como [t0, t1] en 0..1, o null. Es un único tramo: la cápsula es convexa. */
export function insideCapsule(px, py, qx, qy, { ax, ay, bx, by }, r) {
  let lo = Infinity, hi = -Infinity;
  const add = (s) => { if (s) { lo = Math.min(lo, s[0]); hi = Math.max(hi, s[1]); } };
  add(inCircle(px, py, qx, qy, ax, ay, r));
  const ux = bx - ax, uy = by - ay, len = Math.hypot(ux, uy);
  if (len > 1e-12) {
    add(inCircle(px, py, qx, qy, bx, by, r));
    const ex = ux / len, ey = uy / len;               // rectángulo central: 0 < s < len, |n| < r
    const s0 = (px - ax) * ex + (py - ay) * ey, s1 = (qx - ax) * ex + (qy - ay) * ey;
    const n0 = (py - ay) * ex - (px - ax) * ey, n1 = (qy - ay) * ex - (qx - ax) * ey;
    let t0 = -Infinity, t1 = Infinity;
    for (const [v0, v1, min, max] of [[s0, s1, 0, len], [n0, n1, -r, r]]) {
      const d = v1 - v0;
      if (Math.abs(d) < 1e-15) { if (v0 <= min || v0 >= max) t1 = -Infinity; continue; }
      const u = (min - v0) / d, w = (max - v0) / d;
      t0 = Math.max(t0, Math.min(u, w)); t1 = Math.min(t1, Math.max(u, w));
    }
    if (t0 < t1) add([t0, t1]);
  }
  lo = Math.max(lo, 0); hi = Math.min(hi, 1);
  return lo < hi ? [lo, hi] : null;
}

/** Cuánto se separa la línea central: el hueco visible mide lo que la cuchilla, y con cuchilla mínima los remates lo tapan. */
export const reach = (r, half) => r + Math.min(half, r);

export const lengthOf = (pts) => {
  let sum = 0;
  for (let i = STRIDE; i < pts.length; i += STRIDE) sum += Math.hypot(pts[i] - pts[i - STRIDE], pts[i + 1] - pts[i - STRIDE + 1]);
  return sum;
};

/**
 * Quita de pts lo que barre la cápsula. half(i) = medio grosor en el punto i.
 * Devuelve null si no toca; si toca, la lista de trozos que quedan (quizá vacía).
 */
export function cutPoints(pts, capsule, r, half = () => 0) {
  const n = pts.length / STRIDE;
  if (!n) return null;
  if (n === 1) return insideCapsule(pts[0], pts[1], pts[0], pts[1], capsule, r + half(0)) ? [] : null;
  const pieces = [];
  // reach nunca supera 2r. Evita calcular presiones y cruces en los segmentos
  // lejanos de un trazo cuya caja sí toca la goma.
  const { ax, ay, bx, by } = capsule;
  const left = Math.min(ax, bx) - 2 * r, right = Math.max(ax, bx) + 2 * r;
  const top = Math.min(ay, by) - 2 * r, bottom = Math.max(ay, by) + 2 * r;
  // Copiar solo cuando haya un corte. Cada trozo se forma con un rango del
  // original y, si el corte no cayó justo sobre un vértice, sus extremos nuevos.
  let from = 0, head = null, touched = false;
  function close(end, tail) {
    if (!head && !tail && end - from <= STRIDE) return;
    const piece = pts.slice(from, end);
    if (head) piece.unshift(...head);
    if (tail) piece.push(...tail);
    pieces.push(piece);
  }
  for (let i = 1; i < n; i++) {
    const a = (i - 1) * STRIDE, b = i * STRIDE;
    if ((pts[a] < left && pts[b] < left) || (pts[a] > right && pts[b] > right)
      || (pts[a + 1] < top && pts[b + 1] < top) || (pts[a + 1] > bottom && pts[b + 1] > bottom)) continue;
    const h = reach(r, Math.max(half(i - 1), half(i)));
    const gap = insideCapsule(pts[a], pts[a + 1], pts[b], pts[b + 1], capsule, h);
    if (!gap) continue;
    touched = true;
    close(b, gap[0] > 0 ? between(pts, i - 1, i, gap[0]) : null);
    from = b;
    head = gap[1] < 1 ? between(pts, i - 1, i, gap[1]) : null;
  }
  if (!touched) return null;
  close(pts.length, null);
  const l = (n - 1) * STRIDE;                        // trazo cerrado: el final sigue por el principio
  const first = pieces[0], last = pieces[pieces.length - 1];
  if (pieces.length > 1 && Math.hypot(pts[0] - pts[l], pts[1] - pts[l + 1]) < 1e-6
    && same(first, 0, pts, 0) && same(last, last.length - STRIDE, pts, l)) {
    pieces.pop(); pieces[0] = [...last, ...first.slice(STRIDE)];
  }
  return pieces.filter((p) => p.length > STRIDE && lengthOf(p) > r * 1e-3 + half(0) * 0.1);
}
const same = (p, i, q, j) => p[i] === q[j] && p[i + 1] === q[j + 1];
