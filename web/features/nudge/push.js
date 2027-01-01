// Deformación con pincel de caída suave. Puro: puntos planos con STRIDE valores.

import { STRIDE, segmentDistance } from '../../core/geom.js';
import { lerp } from '../../core/util.js';

/** 1 en el centro, 0 en el borde, sin escalón en ninguno de los dos. */
export const falloff = (d, r) => (d >= r ? 0 : (1 - (d / r) ** 2) ** 2);

/** Campo de desplazamiento fn(x, y) → [x, y]. mode: 'push' | 'pull' (atraer) | 'repel'. */
export function field(mode, { x: cx, y: cy, r, dx = 0, dy = 0, force = 1 }) {
  if (mode === 'push') return (x, y) => { const f = falloff(Math.hypot(x - cx, y - cy), r) * force; return [x + dx * f, y + dy * f]; };
  const sign = mode === 'pull' ? -1 : 1;
  return (x, y) => {
    const ox = x - cx, oy = y - cy, d = Math.hypot(ox, oy), f = falloff(d, r) * force * 0.12 * sign;
    if (!f || d < 1e-9) return [x, y];
    const k = sign < 0 ? f : Math.min(f * (r / d), (r - d) / d);   // repeler nunca saca puntos del pincel
    return [x + ox * k, y + oy * k];
  };
}

/** Mueve en el sitio los puntos dentro del pincel. Devuelve si alguno cambió. */
export function displace(pts, fn) {
  let moved = false;
  for (let i = 0; i < pts.length; i += STRIDE) {
    const [x, y] = fn(pts[i], pts[i + 1]);
    if (x !== pts[i] || y !== pts[i + 1]) { pts[i] = x; pts[i + 1] = y; moved = true; }
  }
  return moved;
}

/** Acerca cada punto a la media de sus vecinos. Los extremos de un trazo abierto no se mueven. */
export function smooth(pts, { x: cx, y: cy, r, force = 1 }) {
  const n = pts.length / STRIDE, l = (n - 1) * STRIDE, src = pts.slice();
  if (n < 3) return false;
  const closed = Math.hypot(src[0] - src[l], src[1] - src[l + 1]) < 1e-6;
  let moved = false;
  for (let i = closed ? 0 : 1; i < n - 1; i++) {
    const k = i * STRIDE, a = i ? k - STRIDE : l - STRIDE, b = k + STRIDE;
    const f = falloff(Math.hypot(src[k] - cx, src[k + 1] - cy), r) * force * 0.5;   // más de la mitad haría rebotar el zigzag
    if (!f) continue;
    pts[k] += ((src[a] + src[b]) / 2 - src[k]) * f; pts[k + 1] += ((src[a + 1] + src[b + 1]) / 2 - src[k + 1]) * f;
    moved = true;
  }
  if (closed) { pts[l] = pts[0]; pts[l + 1] = pts[1]; }
  return moved;
}

/** Añade puntos en los segmentos largos que pasan bajo el pincel, para que se curven. Devuelve pts si no hace falta. */
export function resample(pts, { x, y, r }, longest) {
  let out = null;
  for (let i = STRIDE; i < pts.length; i += STRIDE) {
    const a = i - STRIDE, len = Math.hypot(pts[i] - pts[a], pts[i + 1] - pts[a + 1]);
    if (len > longest && segmentDistance(x, y, pts[a], pts[a + 1], pts[i], pts[i + 1]).d < r) {
      out ??= pts.slice(0, i);
      const n = Math.min(2000, Math.ceil(len / longest));
      for (let k = 1; k < n; k++) for (let j = 0; j < STRIDE; j++) out.push(j === 4 ? pts[a + 4] : lerp(pts[a + j], pts[i + j], k / n));
    }
    if (out) for (let j = 0; j < STRIDE; j++) out.push(pts[i + j]);
  }
  return out ?? pts;
}
