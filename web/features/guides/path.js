// Recorridos de las guías: proyectar un punto y seguir un trazo por encima. Todo puro, en unidades del mundo.
//
// Recorrido = { period (0 si es abierto), at(t) → [x, y], project(x, y, near?, reach?) → { t, x, y, d }, stops(t0, t1, tol) → [t] }
// near y reach limitan la búsqueda alrededor de un parámetro para no saltar al lado opuesto de la forma.

import { STRIDE } from '../../core/geom.js';

/** Recorrido por vértices. t es la longitud recorrida. */
export function polyPath(vertices, closed = false) {
  const v = closed ? [...vertices, vertices[0]] : vertices, at0 = [0];
  for (let i = 1; i < v.length; i++) at0.push(at0[i - 1] + Math.hypot(v[i][0] - v[i - 1][0], v[i][1] - v[i - 1][1]));
  const total = at0[at0.length - 1], period = closed ? total : 0;
  const wrap = (t) => (closed ? ((t % total) + total) % total : Math.min(total, Math.max(0, t)));
  function at(t) {
    const s = wrap(t);
    let i = 1;
    while (i < v.length - 1 && at0[i] < s) i++;
    const len = at0[i] - at0[i - 1] || 1, k = (s - at0[i - 1]) / len;
    return [v[i - 1][0] + (v[i][0] - v[i - 1][0]) * k, v[i - 1][1] + (v[i][1] - v[i - 1][1]) * k];
  }
  function project(x, y, near = null, reach = Infinity) {
    let best = null;
    const local = near != null && reach < (closed ? total / 2 : Infinity);
    const base = local && closed ? Math.floor(near / total) * total : 0;
    for (const shift of local && closed ? [base - total, base, base + total] : [0]) {
      for (let i = 1; i < v.length; i++) {
        const len = at0[i] - at0[i - 1];
        if (!len) continue;
        let lo = 0, hi = len;
        if (local) { lo = Math.max(0, near - reach - shift - at0[i - 1]); hi = Math.min(len, near + reach - shift - at0[i - 1]); if (lo > hi) continue; }
        const ux = (v[i][0] - v[i - 1][0]) / len, uy = (v[i][1] - v[i - 1][1]) / len;
        const s = Math.min(hi, Math.max(lo, (x - v[i - 1][0]) * ux + (y - v[i - 1][1]) * uy));
        const px = v[i - 1][0] + ux * s, py = v[i - 1][1] + uy * s, d = Math.hypot(px - x, py - y);
        if (!best || d < best.d - 1e-9) best = { t: shift + at0[i - 1] + s, x: px, y: py, d };
      }
    }
    if (closed && near != null && !local && best) best.t += Math.round((near - best.t) / total) * total;
    return best;
  }
  function stops(t0, t1) {
    const lo = Math.min(t0, t1), hi = Math.max(t0, t1), out = [];
    for (let k = closed ? Math.floor(lo / total) * total : 0; k <= hi; k += total) {
      for (let i = closed ? 0 : 1; i < at0.length - 1; i++) { const t = k + at0[i]; if (t > lo + 1e-6 && t < hi - 1e-6) out.push(t); }
      if (!closed) break;
    }
    return t0 <= t1 ? out : out.reverse();
  }
  return { period, at, project, stops };
}

/** Recorrido de elipse o arco. t es el ángulo paramétrico; range limita un arco: [t0, t1]. */
export function ovalPath(cx, cy, rx, ry, rot = 0, range = null) {
  const c = Math.cos(rot), s = Math.sin(rot), TAU = Math.PI * 2;
  const at = (t) => { const x = rx * Math.cos(t), y = ry * Math.sin(t); return [cx + x * c - y * s, cy + x * s + y * c]; };
  const speed = (t) => Math.hypot(rx * Math.sin(t), ry * Math.cos(t));
  function search(x, y, lo, hi, n) {
    const dist = (t) => { const [px, py] = at(t); return Math.hypot(px - x, py - y); };
    let best = lo, bd = Infinity;
    for (let i = 0; i <= n; i++) { const t = lo + ((hi - lo) * i) / n, d = dist(t); if (d < bd) { bd = d; best = t; } }
    let a = Math.max(lo, best - (hi - lo) / n), b = Math.min(hi, best + (hi - lo) / n);
    for (let i = 0; i < 50; i++) { const p = a + (b - a) / 3, q = b - (b - a) / 3; if (dist(p) <= dist(q)) b = q; else a = p; }
    const t = (a + b) / 2, [px, py] = at(t);
    return { t, x: px, y: py, d: dist(t) };
  }
  function project(x, y, near = null, reach = Infinity) {
    let lo = range ? Math.min(...range) : 0, hi = range ? Math.max(...range) : TAU, n = 96;
    if (near != null && reach < Infinity) {
      const w = Math.min(Math.PI / 2, reach / Math.max(speed(near), Math.min(rx, ry), 1e-9));
      if (range) { lo = Math.max(lo, near - w); hi = Math.min(hi, near + w); } else { lo = near - w; hi = near + w; }
      n = 16;
    }
    return search(x, y, lo, hi, n);
  }
  function stops(t0, t1, tol) {
    const r = Math.max(rx, ry), step = 2 * Math.acos(Math.max(0.5, 1 - tol / Math.max(r, tol))), n = Math.ceil(Math.abs(t1 - t0) / step);
    return Array.from({ length: Math.max(0, n - 1) }, (_, i) => t0 + ((t1 - t0) * (i + 1)) / n);
  }
  return { period: range ? 0 : TAU, at, project, stops };
}

/** Seguidor de un trazo en curso. px = unidades del mundo por píxel de pantalla. */
export function createFollower(path, px) {
  let last = null;
  const trace = [];                 // [x, y, t] de cada punto entregado
  return {
    move(x, y) {
      const hit = last ? path.project(x, y, last.t, 4 * Math.hypot(x - last.px, y - last.py) + 6 * px) : path.project(x, y);
      last = { t: hit.t, px: x, py: y };
      trace.push([hit.x, hit.y, hit.t]);
      return [hit.x, hit.y];
    },
    /** Rellena esquinas y curvas entre puntos y cierra la vuelta si casi se ha completado. */
    finish(points) {
      const out = [], tol = 0.1 * px;
      let prev = null, first = null, n = 0;
      /** Los puntos llegan redondeados y cribados, pero en orden. */
      const recall = (x, y) => {
        for (let i = n; i < trace.length; i++) if (Math.abs(trace[i][0] - x) < tol && Math.abs(trace[i][1] - y) < tol) { n = i; return trace[i][2]; }
        return null;
      };
      const put = (t, [x, y], i, j, k) => {
        const e = out.length - STRIDE;
        if (e >= 0 && Math.hypot(out[e] - x, out[e + 1] - y) < 1e-6) return;
        out.push(x, y);
        for (let c = 2; c < STRIDE; c++) out.push(points[i + c] + (points[j + c] - points[i + c]) * k);
      };
      const walk = (t, i, j) => {
        const mids = path.stops(prev, t, 0.08 * px);
        mids.forEach((m) => put(m, path.at(m), i, j, (m - prev) / (t - prev)));
      };
      for (let i = 0; i < points.length; i += STRIDE) {
        const x = points[i], y = points[i + 1];
        let t = recall(x, y);
        if (t == null) t = prev == null ? path.project(x, y).t : path.project(x, y, prev, 6 * px + 4 * Math.hypot(x - points[i - STRIDE], y - points[i - STRIDE + 1])).t;
        if (prev != null) walk(t, i - STRIDE, i); else first = t;
        put(t, path.at(t), i, i, 0);
        prev = t;
      }
      const turned = prev - first;
      if (path.period && Math.abs(turned) > path.period * 0.9 && Math.abs(turned) < path.period) {
        const end = first + Math.sign(turned) * path.period, a = path.at(prev), b = path.at(end), i = points.length - STRIDE;
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 14 * px) { walk(end, i, i); put(end, b, i, i, 0); }
      }
      return out;
    },
  };
}
