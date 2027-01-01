// Reconocimiento de formas. Puro: trazo crudo → forma limpia, o null si no se parece lo bastante a ninguna.
//
// Formas: line { a, b } · curve { a, b, c } (Bézier cuadrática) · arrow { a, b, wings: [p, q] }
//         circle { x, y, r } · ellipse { x, y, rx, ry, rot } · triangle | square | rect | polygon { pts }

import { STRIDE, segmentDistance } from '../../core/geom.js';
import { normal, magnet } from './model.js';

const TAU = Math.PI * 2, DEG = 180 / Math.PI;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = (list) => list.reduce((s, v) => s + v, 0) / (list.length || 1);
const lengthOf = (p) => { let l = 0; for (let i = 1; i < p.length; i++) l += dist(p[i], p[i - 1]); return l; };
const angleAt = (a, b, c) => Math.abs(normal(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])));
const diagonal = (p) => {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
};
const area = (p) => { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return s / 2; };

/** Quita el temblor del final, remuestrea a n pasos iguales y suaviza un poco. */
function prepare(pairs, n) {
  const gap = diagonal(pairs) * 0.012, kept = [pairs[0]];
  for (const p of pairs) if (dist(p, kept[kept.length - 1]) > gap) kept.push(p);
  const total = lengthOf(kept), step = total / (n - 1), out = [kept[0]];
  let walked = 0;
  for (let i = 1; i < kept.length && out.length < n; i++) {
    const d = dist(kept[i], kept[i - 1]);
    while (walked + d >= step * out.length - 1e-9 && out.length < n) {
      const k = (step * out.length - walked) / d;
      out.push([kept[i - 1][0] + (kept[i][0] - kept[i - 1][0]) * k, kept[i - 1][1] + (kept[i][1] - kept[i - 1][1]) * k]);
    }
    walked += d;
  }
  return out.map((p, i) => (i && i < out.length - 1 ? [0, 1].map((c) => (out[i - 1][c] + 2 * p[c] + out[i + 1][c]) / 4) : p));
}

/** Douglas-Peucker: índices que se conservan entre i y j. */
function simplify(p, i, j, eps) {
  let far = -1, best = eps;
  for (let k = i + 1; k < j; k++) { const { d } = segmentDistance(...p[k], ...p[i], ...p[j]); if (d > best) { best = d; far = k; } }
  return far < 0 ? [i] : [...simplify(p, i, far, eps), ...simplify(p, far, j, eps)];
}

// ---- abiertas ----------------------------------------------------------------
function asLine(p) {
  const a = p[0], b = p[p.length - 1], c = dist(a, b);
  if (!c || lengthOf(p) > c * 1.12) return null;
  let sum = 0;
  for (const q of p) { const d = segmentDistance(...q, ...a, ...b).d / c; if (d > 0.055) return null; sum += d; }
  return sum / p.length < 0.028 ? { type: 'line', a, b } : null;
}

/** Curva simple, sin inflexión ni esquinas: Bézier cuadrática por mínimos cuadrados. */
function asCurve(p) {
  const a = p[0], b = p[p.length - 1], len = lengthOf(p), D = diagonal(p);
  if (dist(a, b) < len * 0.5) return null;
  let t = p.map((_, i) => i / (p.length - 1)), c;
  for (let pass = 0; pass < 6; pass++) {
    let num = [0, 0], den = 0;
    t.forEach((u, i) => {
      const w = 2 * u * (1 - u), k0 = (1 - u) ** 2, k1 = u * u;
      for (const n of [0, 1]) num[n] += w * (p[i][n] - k0 * a[n] - k1 * b[n]);
      den += w * w;
    });
    c = [num[0] / den, num[1] / den];
    t = p.map((q) => nearestOn(a, c, b, q));
  }
  const errors = p.map((q, i) => dist(bezier(a, c, b, t[i]), q) / D);
  if (Math.max(...errors) > 0.05 || mean(errors) > 0.02) return null;
  return angleAt(a, c, b) > 2.75 ? null : { type: 'curve', a, b, c };
}
export const bezier = (a, c, b, t) => [0, 1].map((n) => (1 - t) ** 2 * a[n] + 2 * t * (1 - t) * c[n] + t * t * b[n]);
function nearestOn(a, c, b, q) {
  let best = 0, bd = Infinity;
  for (let i = 0; i <= 80; i++) { const d = dist(bezier(a, c, b, i / 80), q); if (d < bd) { bd = d; best = i / 80; } }
  return best;
}

/** Flecha de un solo trazo: asta y punta, empezando por cualquiera de los dos extremos. */
function asArrow(p) {
  return arrowFrom(p) ?? arrowFrom([...p].reverse());
}
function arrowFrom(p) {
  const D = diagonal(p);
  let idx = [...simplify(p, 0, p.length - 1, D * 0.035), p.length - 1];
  for (let i = 1; i < idx.length - 1;) {
    const turn = angleAt(p[idx[i - 1]], p[idx[i]], p[idx[i + 1]]);
    if (turn < 0.45 || (i > 1 && dist(p[idx[i]], p[idx[i - 1]]) < D * 0.05)) { idx.splice(i, 1); i = Math.max(1, i - 1); } else i++;
  }
  const v = idx.map((i) => p[i]);
  if (v.length < 4 || v.length > 6) return null;
  const [a, b] = v, shaft = dist(a, b), near = shaft * 0.16;
  if (shaft < D * 0.7) return null;
  // Del asta a la primera aleta, y a la segunda volviendo por la punta o cruzando el asta.
  const rest = v.slice(2), back = (q) => dist(q, b) < near;
  let wings = null;
  if (rest.length === 2 && !back(rest[1])) wings = back(rest[0]) ? null : rest;
  else if (rest.length === 3 && back(rest[1]) && !back(rest[0]) && !back(rest[2])) wings = [rest[0], rest[2]];
  else if (rest.length === 3 && back(rest[2]) && !back(rest[0]) && !back(rest[1])) wings = rest.slice(0, 2);
  if (!wings) return null;
  for (let i = 1; i < idx.length; i++) for (let k = idx[i - 1]; k <= idx[i]; k++) if (segmentDistance(...p[k], ...v[i - 1], ...v[i]).d > D * 0.055) return null;
  const dir = Math.atan2(a[1] - b[1], a[0] - b[0]);
  const open = wings.map((w) => normal(Math.atan2(w[1] - b[1], w[0] - b[0]) - dir)), size = wings.map((w) => dist(w, b));
  if (open[0] * open[1] >= 0 || open.some((o) => Math.abs(o) < 0.2 || Math.abs(o) > 1.35)) return null;
  if (Math.max(...size) > shaft * 0.7 || Math.min(...size) < shaft * 0.06 || Math.max(...size) > Math.min(...size) * 2.6) return null;
  const o = mean(open.map(Math.abs)), s = mean(size);
  return { type: 'arrow', a, b, wings: [1, -1].map((k) => [b[0] + s * Math.cos(dir + k * o), b[1] + s * Math.sin(dir + k * o)]) };
}

// ---- cerradas ----------------------------------------------------------------
/** Recorta el cruce o el hueco del final. Devuelve el lazo o null si no cierra. */
function closeLoop(p) {
  const n = p.length, D = diagonal(p);
  let best = null;
  for (let j = 0; j < n * 0.16; j++) for (let i = Math.floor(n * 0.7); i < n; i++) {
    const cut = j + n - 1 - i, score = dist(p[i], p[j]) / D + cut * 0.0015;
    if (!best || score < best.score) best = { i, j, score, gap: dist(p[i], p[j]) / D };
  }
  return best && best.gap < 0.24 ? p.slice(best.j, best.i + 1) : null;
}
function hullArea(p) {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]), cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const h = []; for (const q of list) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } return h.slice(0, -1); };
  return Math.abs(area([...half(s), ...half(s.reverse())]));
}
/** Centro y segundos momentos del área encerrada. */
function moments(p) {
  let A = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0;
  const [ox, oy] = p[0];
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const x0 = p[j][0] - ox, y0 = p[j][1] - oy, x1 = p[i][0] - ox, y1 = p[i][1] - oy, c = x0 * y1 - x1 * y0;
    A += c / 2; x += ((x0 + x1) * c) / 6; y += ((y0 + y1) * c) / 6;
    xx += ((x0 * x0 + x0 * x1 + x1 * x1) * c) / 12; yy += ((y0 * y0 + y0 * y1 + y1 * y1) * c) / 12;
    xy += ((x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c) / 24;
  }
  x /= A; y /= A;
  return { x: x + ox, y: y + oy, xx: xx / A - x * x, yy: yy / A - y * y, xy: xy / A - x * y };
}
/** Una sola vuelta alrededor del centro, sin retrocesos. */
function oneTurn(loop, c) {
  let total = 0, back = 0;
  for (let i = 1; i < loop.length; i++) {
    const d = normal(Math.atan2(loop[i][1] - c.y, loop[i][0] - c.x) - Math.atan2(loop[i - 1][1] - c.y, loop[i - 1][0] - c.x));
    total += d; back += Math.abs(d);
  }
  return Math.abs(total) > TAU * 0.8 && Math.abs(total) < TAU * 1.12 && back - Math.abs(total) < 0.5;
}
function asEllipse(loop, all, m) {
  const mid = (m.xx + m.yy) / 2, k = Math.hypot((m.xx - m.yy) / 2, m.xy), rx = 2 * Math.sqrt(mid + k), ry = 2 * Math.sqrt(Math.max(0, mid - k));
  if (!(ry > rx * 0.06)) return null;
  const rot = 0.5 * Math.atan2(2 * m.xy, m.xx - m.yy), c = Math.cos(rot), s = Math.sin(rot);
  const off = (q) => {                              // separación relativa al tamaño, sin inflar los lados cortos
    const dx = q[0] - m.x, dy = q[1] - m.y, u = dx * c + dy * s, v = -dx * s + dy * c, rho = Math.hypot(u / rx, v / ry);
    return (Math.abs(rho - 1) * Math.hypot(u, v)) / Math.sqrt(rx * ry);
  };
  const e = loop.map(off), rms = Math.sqrt(mean(e.map((v) => v * v)));
  if (rms > 0.07 || Math.max(...e) > 0.2 || Math.max(...all.map(off)) > 0.34) return null;
  return { type: 'ellipse', x: m.x, y: m.y, rx, ry, rot, error: (rms * Math.sqrt(rx * ry)) / diagonal(loop) };
}

const fitLine = (q) => {
  const x = mean(q.map((v) => v[0])), y = mean(q.map((v) => v[1]));
  let xx = 0, yy = 0, xy = 0;
  for (const [a, b] of q) { xx += (a - x) ** 2; yy += (b - y) ** 2; xy += (a - x) * (b - y); }
  const r = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { x, y, dx: Math.cos(r), dy: Math.sin(r) };
};
const cross = (l, m) => {
  const d = l.dx * m.dy - l.dy * m.dx;
  if (Math.abs(d) < 0.12) return null;
  const t = ((m.x - l.x) * m.dy - (m.y - l.y) * m.dx) / d;
  return [l.x + l.dx * t, l.y + l.dy * t];
};
function asPolygon(loop, all, m) {
  const D = diagonal(loop), L = lengthOf(loop) + dist(loop[0], loop[loop.length - 1]), A = Math.abs(area(loop)), n = loop.length;
  const eps = Math.min(0.045 * D, (0.5 * A) / L);
  const from = loop.reduce((b, q, i) => (dist(q, [m.x, m.y]) > dist(loop[b], [m.x, m.y]) ? i : b), 0);
  const ring = [...loop.slice(from), ...loop.slice(0, from), loop[from]];
  const far = ring.reduce((b, q, i) => (dist(q, ring[0]) > dist(ring[b], ring[0]) ? i : b), 0);
  const idx = [...simplify(ring, 0, far, eps), ...simplify(ring, far, n, eps)];
  const at = (i) => ring[idx[(i + idx.length) % idx.length]];
  for (let go = true; go && idx.length > 3;) {        // quita esquinas falsas, la más débil primero
    let worst = null;
    for (let i = 0; i < idx.length; i++) {
      const turn = angleAt(at(i - 1), at(i), at(i + 1)), short = Math.min(dist(at(i), at(i - 1)), dist(at(i), at(i + 1)));
      const score = Math.min(turn / 0.42, short / (3 * eps));
      if (score < 1 && (!worst || score < worst.score)) worst = { i, score };
    }
    if (worst) idx.splice(worst.i, 1); else go = false;
  }
  const k = idx.length;
  if (k < 3 || k > 8) return null;
  const edges = idx.map((s, i) => {
    const e = idx[(i + 1) % k], q = [];
    for (let j = s; j !== e; j = (j + 1) % n) q.push(ring[j]);
    q.push(ring[e]);
    return q;
  });
  const sense = Math.sign(area(loop)), third = (q, a, b) => q.slice(Math.floor(q.length * a), Math.ceil(q.length * b) || 1);
  const bulge = edges.map((q) => {                    // cuánto se abomba el centro del lado respecto a sus extremos
    const a = mean(third(q, 0.08, 0.25).map((v) => side(v, q))), b = mean(third(q, 0.75, 0.92).map((v) => side(v, q)));
    return (-sense * (mean(third(q, 0.35, 0.65).map((v) => side(v, q))) - (a + b) / 2)) / dist(q[0], q[q.length - 1]);
  });
  const lines = edges.map((q) => fitLine(q.length > 6 ? third(q, 0.15, 0.85) : q));
  const pts = lines.map((l, i) => cross(lines[(i + k - 1) % k], l) ?? ring[idx[i]]);
  if (pts.some((q, i) => dist(q, ring[idx[i]]) > 0.16 * D)) return null;
  const off = (q) => Math.min(...pts.map((a, i) => segmentDistance(...q, ...a, ...pts[(i + 1) % k]).d)) / D, e = loop.map(off);
  const weights = edges.map((q) => dist(q[0], q[q.length - 1])), flat = bulge.reduce((s, v, i) => s + v * weights[i], 0) / weights.reduce((s, v) => s + v, 0);
  const worst = Math.max(...bulge.map((v, i) => (weights[i] > 0.2 * D ? Math.abs(v) : 0)));
  if (mean(e) > 0.022 || Math.max(...e) > 0.08 || Math.max(...all.map(off)) > 0.13) return null;
  return { pts, flat, worst, error: Math.sqrt(mean(e.map((v) => v * v))) };
}
const side = (v, q) => { const a = q[0], b = q[q.length - 1], l = dist(a, b) || 1; return ((b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (v[0] - a[0])) / l; };

const spinAll = (pts, a) => { const x = mean(pts.map((p) => p[0])), y = mean(pts.map((p) => p[1])), c = Math.cos(a), s = Math.sin(a); return pts.map(([px, py]) => [x + (px - x) * c - (py - y) * s, y + (px - x) * s + (py - y) * c]); };
/** Nombre y limpieza del polígono: rectángulos exactos, regulares exactos y un lado a nivel si casi lo está. */
function tidy(pts) {
  const k = pts.length, edge = pts.map((p, i) => dist(p, pts[(i + 1) % k])), dir = pts.map((p, i) => Math.atan2(pts[(i + 1) % k][1] - p[1], pts[(i + 1) % k][0] - p[0]));
  const inner = pts.map((p, i) => Math.PI - angleAt(pts[(i + k - 1) % k], p, pts[(i + 1) % k]));
  const c = [mean(pts.map((p) => p[0])), mean(pts.map((p) => p[1]))];
  // En un rectángulo fino, el ángulo de los lados cortos tiembla más.
  const slack = 13 + 12 * (1 - Math.min(...edge) / Math.max(...edge));
  if (k === 4 && inner.every((a) => Math.abs(a * DEG - 90) < slack)) {
    let sx = 0, sy = 0;
    dir.forEach((d, i) => { sx += edge[i] * Math.cos(4 * d); sy += edge[i] * Math.sin(4 * d); });
    let rot = Math.atan2(sy, sx) / 4;
    while (Math.abs(normal(rot - dir[0])) > Math.PI / 4) rot += Math.PI / 2;
    rot = magnet(rot, 90, 5);
    let w = (edge[0] + edge[2]) / 2, h = (edge[1] + edge[3]) / 2;
    const square = Math.min(w, h) / Math.max(w, h) > 0.87, sense = Math.sign(area(pts)) || 1;
    if (square) w = h = (w + h) / 2;
    const ux = [Math.cos(rot), Math.sin(rot)], uy = [-ux[1] * sense, ux[0] * sense];
    return { type: square ? 'square' : 'rect', pts: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [0, 1].map((n) => c[n] + (ux[n] * i * w + uy[n] * j * h) / 2)) };
  }
  const side = mean(edge), even = edge.every((e) => Math.abs(e / side - 1) < 0.2), want = Math.PI * (1 - 2 / k);
  if ((k !== 4) && even && inner.every((a) => Math.abs(a - want) * DEG < 13)) {
    const sense = Math.sign(area(pts)), r = side / (2 * Math.sin(Math.PI / k));
    let sx = 0, sy = 0;
    pts.forEach((p, i) => { const a = Math.atan2(p[1] - c[1], p[0] - c[0]) - (sense * i * TAU) / k; sx += Math.cos(a); sy += Math.sin(a); });
    const a0 = Math.atan2(sy, sx);
    pts = pts.map((_, i) => { const a = a0 + (sense * i * TAU) / k; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]; });
  }
  let best = Infinity;
  pts.forEach((p, i) => { const q = pts[(i + 1) % k], d = Math.atan2(q[1] - p[1], q[0] - p[0]), a = magnet(d, 90, 4.5) - d; if (a && Math.abs(a) < Math.abs(best)) best = a; });
  return { type: k === 3 ? 'triangle' : 'polygon', pts: Number.isFinite(best) ? spinAll(pts, best) : pts };
}

/**
 * pairs: [[x, y], …]. px: unidades del mundo por píxel.
 * Lo que mide menos de 24 px en pantalla no se toca.
 */
export function classify(pairs, { px = 1 } = {}) {
  if (pairs.length < 3 || diagonal(pairs) < 24 * px) return null;
  const p = prepare(pairs, 128);
  if (p.length < 20) return null;
  const line = asLine(p);
  if (line) {
    const { a, b } = line, r = dist(a, b), t = magnet(Math.atan2(b[1] - a[1], b[0] - a[0]), 90, 2.5);
    return { type: 'line', a, b: [a[0] + r * Math.cos(t), a[1] + r * Math.sin(t)] };
  }
  const loop = closeLoop(p);
  if (loop) {
    const m = moments(loop), D = diagonal(loop);
    if (Math.abs(area(loop)) > D * D * 0.02 && Math.abs(area(loop)) > hullArea(loop) * 0.9 && oneTurn(loop, m)) {
      const poly = asPolygon(loop, p, m), oval = asEllipse(loop, p, m);
      if (poly && poly.worst < 0.1 && poly.flat < (oval ? 0.038 : 0.05) && !(oval && oval.error < poly.error * 1.5)) return tidy(poly.pts);
      if (oval) {
        const { x, y, rx, ry, rot } = oval;
        return ry / rx > 0.87 ? { type: 'circle', x, y, r: (rx + ry) / 2 } : { type: 'ellipse', x, y, rx, ry, rot: magnet(rot, 90, 6) };
      }
    }
    return null;
  }
  return asArrow(p) ?? asCurve(p);
}

// ---- salida ------------------------------------------------------------------
/** Vértices de la forma limpia, empezando y girando como el trazo original. */
export function outline(shape, pairs, px = 1) {
  const start = pairs[0];
  if (shape.type === 'line') return [shape.a, shape.b];
  if (shape.type === 'curve') return Array.from({ length: 49 }, (_, i) => bezier(shape.a, shape.c, shape.b, i / 48));
  if (shape.type === 'arrow') return [shape.a, shape.b, shape.wings[0], shape.b, shape.wings[1]];
  const sense = Math.sign(area(pairs)) || 1;
  if (shape.pts) {
    const v = Math.sign(area(shape.pts)) === sense ? shape.pts : [...shape.pts].reverse();
    const i = v.reduce((b, p, n) => (dist(p, start) < dist(v[b], start) ? n : b), 0);
    return [...v.slice(i), ...v.slice(0, i), v[i]];
  }
  const { x, y, r, rx = r, ry = r, rot = 0 } = shape, c = Math.cos(rot), s = Math.sin(rot);
  const dx = start[0] - x, dy = start[1] - y, t0 = Math.atan2((-dx * s + dy * c) / ry, (dx * c + dy * s) / rx);
  const n = Math.min(360, Math.max(48, Math.ceil(Math.PI / Math.acos(1 - Math.min(0.5, (0.06 * px) / rx)))));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = t0 + (sense * (i % n) * TAU) / n, u = rx * Math.cos(t), v = ry * Math.sin(t);
    return [x + u * c - v * s, y + u * s + v * c];
  });
}

/** Vértices → puntos de trazo con la presión media y el tiempo repartido. */
export function toPoints(pairs, source) {
  let p = 0, tilt = 0, n = 0;
  for (let i = 0; i < source.length; i += STRIDE) if (source[i + 2] > 0) { p += source[i + 2]; tilt += source[i + 3]; n++; }
  const t0 = source[5] ?? 0, t1 = source[source.length - 1] ?? 0, last = pairs.length - 1 || 1;
  return pairs.flatMap(([x, y], i) => [x, y, n ? p / n : 0.5, n ? tilt / n : 0, source[4] ?? 0, t0 + ((t1 - t0) * i) / last]);
}

/**
 * Reconoce y devuelve { type, points, adjust(x, y) → points } o null.
 * Ajustar sin levantar: las abiertas giran y crecen desde su inicio; las cerradas, desde su centro.
 */
export function recognize(points, { px = 1 } = {}) {
  const pairs = [];
  for (let i = 0; i < points.length; i += STRIDE) pairs.push([points[i], points[i + 1]]);
  const shape = classify(pairs, { px });
  if (!shape) return null;
  const base = outline(shape, pairs, px), held = pairs[pairs.length - 1], open = ['line', 'curve', 'arrow'].includes(shape.type);
  const box = [0, 1].map((n) => { const v = base.map((p) => p[n]); return (Math.min(...v) + Math.max(...v)) / 2; });
  const pivot = open ? shape.a : shape.x != null ? [shape.x, shape.y] : [0, 1].map((n) => mean(shape.pts.map((p) => p[n])));
  // Una flecha se puede soltar en una aleta: lo que sigue al lápiz es la punta.
  const grip = open ? shape.b : dist(held, pivot) > 4 * px ? held : [box[0] + dist(base[0], pivot), box[1]];
  function adjust(x, y) {
    const dx = x - held[0], dy = y - held[1];
    if (Math.hypot(dx, dy) < 5 * px) return toPoints(base, points);
    const from = [grip[0] - pivot[0], grip[1] - pivot[1]], to = [from[0] + dx, from[1] + dy], a0 = Math.atan2(from[1], from[0]), a1 = Math.atan2(to[1], to[0]);
    const turn = shape.type === 'line' ? magnet(a1, 45, 2) - a0 : shape.type === 'circle' ? 0 : magnet(normal(a1 - a0), 360, 5);
    const k = Math.max(Math.hypot(...to), 2 * px) / Math.hypot(...from), c = k * Math.cos(turn), s = k * Math.sin(turn);
    return toPoints(base.map(([bx, by]) => { const u = bx - pivot[0], v = by - pivot[1]; return [pivot[0] + u * c - v * s, pivot[1] + u * s + v * c]; }), points);
  }
  return { type: shape.type, points: toPoints(base, points), adjust };
}
