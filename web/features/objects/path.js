// Trazados compactos (sintaxis de path SVG) → puntos de trazo. Puro.
// Las curvas se aplanan con paso corto y las rectas se subdividen: con smoothing 0 las
// esquinas quedan vivas y el trazo sigue siendo cómodo de deformar o cortar.

import { STRIDE } from '../../core/geom.js';

const n = (v) => +v.toFixed(2);

// --- Generadores de trazados ---
export const L = (...c) => { let s = ''; for (let i = 0; i < c.length; i += 2) s += `${i ? 'L' : 'M'}${n(c[i])} ${n(c[i + 1])}`; return s; };
export const P = (...c) => `${L(...c)}Z`;
export const E = (cx, cy, rx, ry = rx) => `M${n(cx)} ${n(cy - ry)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx)} ${n(cy + ry)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx)} ${n(cy - ry)}Z`;
export const C = E;
export const R = (x, y, w, h, r = 0) => (r
  ? `M${n(x + r)} ${n(y)}H${n(x + w - r)}A${r} ${r} 0 0 1 ${n(x + w)} ${n(y + r)}V${n(y + h - r)}A${r} ${r} 0 0 1 ${n(x + w - r)} ${n(y + h)}H${n(x + r)}A${r} ${r} 0 0 1 ${n(x)} ${n(y + h - r)}V${n(y + r)}A${r} ${r} 0 0 1 ${n(x + r)} ${n(y)}Z`
  : P(x, y, x + w, y, x + w, y + h, x, y + h));
/** Polígono regular o estrella (r2 = radio interior). */
export const N = (cx, cy, r, sides, { r2 = 0, turn = -90 } = {}) => {
  const c = [], k = r2 ? sides * 2 : sides;
  for (let i = 0; i < k; i++) {
    const a = ((turn + (360 * i) / k) * Math.PI) / 180, q = r2 && i % 2 ? r2 : r;
    c.push(cx + q * Math.cos(a), cy + q * Math.sin(a));
  }
  return P(...c);
};
/** Relleno sólido. */
export const F = (d) => ({ d, fill: true });
/** Línea fina para detalles. */
export const S = (d) => ({ d, k: 0.6 });
/** Línea a trozos entre dos puntos. */
export const D = (x0, y0, x1, y1, dash = 7, gap = 5) => {
  const len = Math.hypot(x1 - x0, y1 - y0), out = [];
  for (let t = 0; t < len; t += dash + gap) {
    const a = t / len, b = Math.min(1, (t + dash) / len);
    out.push(L(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, x0 + (x1 - x0) * b, y0 + (y1 - y0) * b));
  }
  return out;
};

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function arcPoints(x0, y0, rx, ry, phi, large, sweep, x, y) {
  if (!rx || !ry || (x0 === x && y0 === y)) return [[x, y]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2, px = c * dx + s * dy, py = -s * dx + c * dy;
  const grow = Math.max(1, Math.sqrt((px * px) / (rx * rx) + (py * py) / (ry * ry)));
  rx *= grow; ry *= grow;
  const num = rx * rx * ry * ry - rx * rx * py * py - ry * ry * px * px, den = rx * rx * py * py + ry * ry * px * px;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const qx = (k * rx * py) / ry, qy = (-k * ry * px) / rx;
  const cx = c * qx - s * qy + (x0 + x) / 2, cy = s * qx + c * qy + (y0 + y) / 2;
  const a0 = Math.atan2((py - qy) / ry, (px - qx) / rx);
  let da = Math.atan2((-py - qy) / ry, (-px - qx) / rx) - a0;
  if (sweep && da < 0) da += 2 * Math.PI; if (!sweep && da > 0) da -= 2 * Math.PI;
  const steps = Math.max(3, Math.ceil(Math.abs(da) / 0.16)), out = [];
  for (let i = 1; i <= steps; i++) {
    const a = a0 + (da * i) / steps, u = rx * Math.cos(a), v = ry * Math.sin(a);
    out.push([c * u - s * v + cx, s * u + c * v + cy]);
  }
  out[out.length - 1] = [x, y];
  return out;
}

/** Trazado → lista de { pairs: [[x, y]…], closed }. */
export function parsePath(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const subs = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cur = null, px = 0, py = 0, prev = '';
  const line = (nx, ny) => {
    const steps = Math.max(1, Math.round(Math.hypot(nx - x, ny - y) / 9));
    for (let k = 1; k <= steps; k++) cur.pairs.push([x + ((nx - x) * k) / steps, y + ((ny - y) * k) / steps]);
  };
  const bezier = (x1, y1, x2, y2, nx, ny) => {
    const len = Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(nx - x2, ny - y2);
    const steps = Math.min(40, Math.max(6, Math.ceil(len / 3.5)));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
      cur.pairs.push([a * x + b * x1 + c * x2 + e * nx, a * y + b * y1 + c * y2 + e * ny]);
    }
  };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const up = cmd.toUpperCase(), rel = cmd !== up, count = ARGS[up];
    if (count == null) throw new Error(`Trazado no válido: ${cmd}`);
    if (up === 'Z') {
      if (Math.hypot(sx - x, sy - y) > 1e-6) line(sx, sy);
      cur.closed = true; x = sx; y = sy; prev = 'Z'; cur = null; cmd = 'L';
      continue;
    }
    const a = tokens.slice(i, i + count).map(Number); i += count;
    if (a.length < count || a.some(Number.isNaN)) throw new Error(`Trazado incompleto en ${cmd}`);
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (up === 'M') { x = a[0] + ox; y = a[1] + oy; sx = x; sy = y; cur = { pairs: [[x, y]], closed: false }; subs.push(cur); cmd = rel ? 'l' : 'L'; prev = 'M'; continue; }
    if (!cur) { cur = { pairs: [[x, y]], closed: false }; subs.push(cur); }
    let nx, ny;
    if (up === 'H') { nx = a[0] + ox; ny = y; line(nx, ny); }
    else if (up === 'V') { nx = x; ny = a[0] + oy; line(nx, ny); }
    else if (up === 'L') { nx = a[0] + ox; ny = a[1] + oy; line(nx, ny); }
    else if (up === 'A') { nx = a[5] + ox; ny = a[6] + oy; cur.pairs.push(...arcPoints(x, y, a[0], a[1], (a[2] * Math.PI) / 180, !!a[3], !!a[4], nx, ny)); }
    else if (up === 'C' || up === 'S') {
      const s = up === 'S', x1 = s ? ('CS'.includes(prev) ? 2 * x - px : x) : a[0] + ox, y1 = s ? ('CS'.includes(prev) ? 2 * y - py : y) : a[1] + oy, o = s ? 0 : 2;
      px = a[o] + ox; py = a[o + 1] + oy; nx = a[o + 2] + ox; ny = a[o + 3] + oy;
      bezier(x1, y1, px, py, nx, ny);
    } else {
      const t = up === 'T';
      px = t ? ('QT'.includes(prev) ? 2 * x - px : x) : a[0] + ox; py = t ? ('QT'.includes(prev) ? 2 * y - py : y) : a[1] + oy;
      nx = a[t ? 0 : 2] + ox; ny = a[t ? 1 : 3] + oy;
      bezier(x + (2 / 3) * (px - x), y + (2 / 3) * (py - y), nx + (2 / 3) * (px - nx), ny + (2 / 3) * (py - ny), nx, ny);
    }
    x = nx; y = ny; prev = up;
  }
  return subs;
}

/** Pares → puntos de trazo con presión 0.5 y una velocidad constante de mano tranquila: los pinceles que miran la velocidad dan su ancho nominal. */
export function toPoints(pairs, k = 1) {
  const out = new Array(pairs.length * STRIDE);
  let t = 0;
  pairs.forEach(([x, y], i) => {
    if (i) t += Math.hypot(x - pairs[i - 1][0], y - pairs[i - 1][1]) * 6;
    const o = i * STRIDE;
    out[o] = +(x * k).toFixed(3); out[o + 1] = +(y * k).toFixed(3); out[o + 2] = 0.5; out[o + 3] = 0; out[o + 4] = 0; out[o + 5] = Math.round(t);
  });
  return out;
}

export const INK = '#22201f';

/** Partes de un objeto incluido → elementos 'stroke' planos. unit: unidades del mundo por unidad de dibujo. */
export function partsToItems(parts, { size = 2, unit = 1 } = {}) {
  const items = [];
  for (const part of parts.flat(Infinity)) {
    const { d, fill = false, k = 1 } = typeof part === 'string' ? { d: part } : part;
    for (const sub of parsePath(d)) {
      if (sub.pairs.length < 2) continue;
      items.push({
        type: 'stroke', brush: fill ? 'fill' : 'pen', color: INK, opacity: 1,
        size: +(size * unit * (fill ? 0.5 : k)).toFixed(3), smoothing: 0, points: toPoints(sub.pairs, unit),
      });
    }
  }
  return items;
}
