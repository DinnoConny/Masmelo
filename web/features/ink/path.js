// Curva que une puntos lejanos: los trazos rápidos llegan con uno cada 50 a 150 px y sin esto serían polígonos.
// Catmull-Rom centrípeta (no hace bucles) con presión monótona. Los puntos seguidos pasan tal cual, sin esperar.

import { STRIDE } from '../../core/geom.js';

const NEAR = 4;             // px: más cerca de esto no hace falta curva
const STEP = 3;
const LOOK = 6;             // px hacia atrás para saber el rumbo sin el temblor de los puntos muy juntos
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const gap = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Punto i sin valores imposibles (NaN, null): lo que falte sale del anterior. */
export function sane(points, i, prev) {
  const out = new Array(STRIDE);
  for (let k = 0; k < STRIDE; k++) { const v = points[i + k]; out[k] = Number.isFinite(v) ? v : prev ? prev[k] : k === 2 ? 0.5 : 0; }
  return out;
}

export class Path {
  constructor(unit) { this.unit = unit; this.knots = []; this.laid = 0; }   // laid: nudos ya entregados
  save() { return [this.knots.length, this.laid]; }
  restore([n, laid]) { this.knots.length = n; this.laid = laid; }
  add(p, put) { this.knots.push(p); this.#lay(put, false); }
  flush(put) { this.#lay(put, true); }

  #lay(put, final) {
    const K = this.knots, n = K.length;
    if (!this.laid && n) { put(K[0]); this.laid = 1; }
    for (; this.laid < n; this.laid++) {
      const j = this.laid - 1, a = K[j], b = K[j + 1], d = gap(a, b);
      if (d <= NEAR * this.unit) { put(b); continue; }
      if (!final && n < j + 4) return;
      this.#curve(j, a, b, d, put);
    }
  }
  /** Giro en el nudo i, o null si falta un vecino. */
  #turn(i) {
    const K = this.knots;
    if (i < 1 || i >= K.length - 1) return null;
    const [a, b, c] = [K[i - 1], K[i], K[i + 1]], ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
  }
  /** Un giro fuerte entre dos tramos rectos es una esquina: se redondea poco. 1 = curva. */
  #round(i) {
    const own = this.#turn(i), before = this.#turn(i - 1), after = this.#turn(i + 1);
    if (!own || own < 0.6 || before == null || after == null) return 1;
    return 0.2 + 0.8 * clamp01((Math.max(before, after) / own - 0.15) / 0.3);
  }
  /** Velocidad en el nudo i por unidad de parámetro centrípeto; null en los extremos. */
  #speed(i) {
    const K = this.knots, b = K[i], c = K[i + 1];
    let h = i - 1;
    while (h > 0 && i - h < 8 && gap(K[h], b) < LOOK * this.unit && gap(K[h - 1], b) < 3 * LOOK * this.unit) h--;
    const a = K[h];
    if (!a || !c) return null;
    const s = Math.sqrt(gap(a, b)), t = Math.sqrt(gap(b, c));
    if (!s || !t) return null;
    const k = this.#round(i), at = (q) => k * ((b[q] - a[q]) / s - (c[q] - a[q]) / (s + t) + (c[q] - b[q]) / t);
    return [at(0), at(1)];
  }
  /** Pendiente monótona de la presión en el nudo i, por longitud. */
  #ramp(i) {
    const K = this.knots, a = K[i - 1], b = K[i], c = K[i + 1];
    if (!a || !c) return null;
    const p = (b[2] - a[2]) / (gap(a, b) || 1), q = (c[2] - b[2]) / (gap(b, c) || 1);
    return p * q > 0 ? (2 * p * q) / (p + q) : 0;
  }
  /** Milisegundos del tramo j. Las marcas de tiempo pueden venir agrupadas o con una pausa antes de arrancar. */
  #time(j, a, b, d) {
    const K = this.knots, c = K[j + 2];
    let all = d, h = j;
    while (h > 0 && j - h < 16 && a[5] - K[h - 1][5] < 1) { all += gap(K[h - 1], K[h]); h--; }       // varios puntos con la misma marca
    const pace = c && c[5] > b[5] ? ((c[5] - b[5]) * d) / (gap(b, c) || d) : Infinity;            // una pausa no es ir despacio
    return Math.max(0, Math.min(((b[5] - a[5]) * d) / all, pace));
  }
  /** Tangentes de Hermite en los extremos del tramo j. */
  #ends(j, d, cx, cy) {
    const w = Math.sqrt(d);
    let m = this.#speed(j)?.map((v) => v * w), q = this.#speed(j + 1)?.map((v) => v * w);
    m ??= q ? [1.5 * cx - 0.5 * q[0], 1.5 * cy - 0.5 * q[1]] : [cx, cy];      // extremo libre: sigue la curvatura del vecino
    q ??= [1.5 * cx - 0.5 * m[0], 1.5 * cy - 0.5 * m[1]];
    return [m, q];
  }
  /** Caja { x, y, w, h } del recorrido con sus curvas, sin calcularlas. */
  static box(points, unit) {
    const path = new Path(unit), K = path.knots, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (let i = 0; i < points.length; i += STRIDE) K.push(sane(points, i, K.at(-1)));
    for (let j = 0; j < K.length; j++) {
      const a = K[j], b = K[j + 1], d = b ? gap(a, b) : 0, ends = d > NEAR * unit ? path.#ends(j, d, b[0] - a[0], b[1] - a[1]) : null;
      for (const k of [0, 1]) {
        lo[k] = Math.min(lo[k], a[k]); hi[k] = Math.max(hi[k], a[k]);
        if (!ends) continue;
        const c = a[k] + ends[0][k] / 3, e = b[k] - ends[1][k] / 3, top = Math.max(a[k], b[k]), low = Math.min(a[k], b[k]);      // puntos de control de Bézier
        hi[k] = Math.max(hi[k], 0.25 * top + 0.75 * Math.max(c, e)); lo[k] = Math.min(lo[k], 0.25 * low + 0.75 * Math.min(c, e));
      }
    }
    return K.length ? { x: lo[0], y: lo[1], w: hi[0] - lo[0], h: hi[1] - lo[1] } : null;
  }
  #curve(j, a, b, d, put) {
    const cx = b[0] - a[0], cy = b[1] - a[1], [m, q] = this.#ends(j, d, cx, cy);
    const dp = b[2] - a[2], r0 = (this.#ramp(j) ?? dp / d) * d, r1 = (this.#ramp(j + 1) ?? dp / d) * d;
    const n = Math.min(64, Math.max(2, Math.ceil(d / (STEP * this.unit)))), thin = a[3] < 0 || b[3] < 0;
    const ms = this.#time(j, a, b, d);
    const da = b[4] - a[4], turn = da - 2 * Math.PI * Math.round(da / (2 * Math.PI));
    for (let i = 1; i < n; i++) {
      const t = i / n, t2 = t * t, t3 = t2 * t, h = 3 * t2 - 2 * t3, g0 = t3 - 2 * t2 + t, g1 = t3 - t2;
      put([a[0] + h * cx + g0 * m[0] + g1 * q[0], a[1] + h * cy + g0 * m[1] + g1 * q[1], clamp01(a[2] + h * dp + g0 * r0 + g1 * r1),
        thin ? (t < 0.5 ? a[3] : b[3]) : a[3] + (b[3] - a[3]) * t, a[4] + turn * t, b[5] - ms * (1 - t)]);
    }
    put(b);
  }
}
