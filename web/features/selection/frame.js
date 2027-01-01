// Caja de selección: geometría pura. Una caja es { cx, cy, w, h, angle } en coordenadas del mundo.

import { multiply, rotation, scaling, translation, applyMatrix, boundsOfPairs, union } from '../../core/geom.js';
import { clamp } from '../../core/util.js';

export const rotate = (x, y, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * x - s * y, s * x + c * y]; };
export const toLocal = (f, x, y) => rotate(x - f.cx, y - f.cy, -f.angle);
export const toWorld = (f, x, y) => { const [u, v] = rotate(x, y, f.angle); return [u + f.cx, v + f.cy]; };

/** Esquinas en el mundo: arriba-izquierda, arriba-derecha, abajo-derecha, abajo-izquierda. */
export const frameCorners = (f) =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => toWorld(f, (x * f.w) / 2, (y * f.h) / 2));

export const rectFrame = (r) => ({ cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h, angle: 0 });

/** Caja mínima con un ángulo dado. parts: [{ outline: [[x, y]], bounds: Rect }]; el grosor sale de bounds. */
export function orientedFrame(parts, angle) {
  let all = null;
  for (const { outline, bounds } of parts) {
    if (Math.abs(angle) < 1e-9 || !outline.length) { all = union(all, rotatedBox(bounds, angle)); continue; }
    const raw = boundsOfPairs(outline), pad = Math.max(0, Math.min(bounds.w - raw.w, bounds.h - raw.h) / 2);
    const b = boundsOfPairs(outline.map(([x, y]) => rotate(x, y, -angle)));
    all = union(all, { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad });
  }
  if (!all) return null;
  const [cx, cy] = rotate(all.x + all.w / 2, all.y + all.h / 2, angle);
  return { cx, cy, w: all.w, h: all.h, angle };
}
const rotatedBox = (r, a) => (Math.abs(a) < 1e-9 ? r : boundsOfPairs([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(([x, y]) => rotate(x, y, -a))));

/** Ángulo propio de un elemento con matriz, si no está inclinado. */
export function matrixAngle(m) {
  const la = Math.hypot(m[0], m[1]), lb = Math.hypot(m[2], m[3]);
  if (!la || !lb || Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-3 * la * lb) return 0;
  return Math.atan2(m[1], m[0]);
}
export const normalizeAngle = (a) => { const t = (a + Math.PI) % (2 * Math.PI); return (t < 0 ? t + 2 * Math.PI : t) - Math.PI; };

/** Escala (sx, sy) en los ejes de la caja, dejando fijo el punto del mundo (ax, ay). */
export const scaleAbout = (f, sx, sy, ax, ay) =>
  [translation(ax, ay), rotation(f.angle), scaling(sx, sy), rotation(-f.angle), translation(-ax, -ay)].reduce(multiply);

/**
 * Matriz al arrastrar un tirador. handle = [hx, hy] con -1, 0 o 1; (x, y) es el sitio del mundo al que se
 * lleva el tirador; anchor, el punto fijo (por defecto, el lado opuesto).
 */
export function resizeMatrix(f, [hx, hy], x, y, { ratio = false, anchor = null, minSize = 1e-3 } = {}) {
  const grip = [(hx * f.w) / 2, (hy * f.h) / 2];
  const a = anchor ? toLocal(f, ...anchor) : [-grip[0], -grip[1]];
  const p = toLocal(f, x, y), d = [grip[0] - a[0], grip[1] - a[1]];
  const axis = (i, h, size) => {
    if (!h || size <= minSize || Math.abs(d[i]) < 1e-9) return 1;
    const s = (p[i] - a[i]) / d[i], low = Math.max(0.01, minSize / size);
    return Math.abs(s) < low ? (s < 0 ? -low : low) : s;
  };
  let sx = axis(0, hx, f.w), sy = axis(1, hy, f.h);
  if (ratio) {
    if (hx && hy) {
      const len2 = d[0] ** 2 + d[1] ** 2;
      sx = sy = Math.max(0.01, len2 ? ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len2 : 1);
    } else sx = sy = Math.max(0.01, hx ? sx : sy);
  }
  return scaleAbout(f, sx, sy, ...toWorld(f, ...a));
}

/** Imanta un ángulo a múltiplos de step. strict: siempre al múltiplo. */
export function magnetAngle(angle, { step = Math.PI / 12, tol = Math.PI / 60, strict = false } = {}) {
  const near = Math.round(angle / step) * step;
  return strict || Math.abs(angle - near) <= tol ? near : angle;
}

/** Caja tras una matriz. Con inclinación se conserva el ángulo del eje horizontal. */
export function transformFrame(f, m) {
  const [cx, cy] = applyMatrix(m, f.cx, f.cy), c = Math.cos(f.angle), s = Math.sin(f.angle);
  const u = [m[0] * c + m[2] * s, m[1] * c + m[3] * s], v = [-m[0] * s + m[2] * c, -m[1] * s + m[3] * c];
  const flip = u[0] * c + u[1] * s < 0 && m[0] * m[3] - m[1] * m[2] < 0;   // volteo horizontal: no gira media vuelta
  return { cx, cy, w: f.w * Math.hypot(...u), h: f.h * Math.hypot(...v), angle: normalizeAngle(Math.atan2(flip ? -u[1] : u[1], flip ? -u[0] : u[0])) };
}

/** Ajuste más corto que lleva alguno de los puntos a un sitio imantado. snap(x, y) → [x, y]. */
export function snapDelta(points, dx, dy, snap) {
  let best = null, len = Infinity;
  for (const [x, y] of points) {
    const px = x + dx, py = y + dy, [sx, sy] = snap(px, py), d = Math.hypot(sx - px, sy - py);
    if (d > 1e-9 && d < len) { len = d; best = [dx + sx - px, dy + sy - py]; }
  }
  return best ?? [dx, dy];
}

// --- Deformación -------------------------------------------------------------------------------

/** ¿Cuadrilátero convexo y sin aristas nulas? */
export function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], [cx, cy] = q[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 1e-6 || (sign && Math.sign(z) !== sign)) return false;
    sign = Math.sign(z);
  }
  return true;
}
/** Matriz afín que lleva tres puntos a otros tres, o null si están alineados. */
export function affineFrom([a, b, c], [p, q, r]) {
  const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - a[0], vy = c[1] - a[1], det = ux * vy - uy * vx;
  if (Math.abs(det) < 1e-12) return null;
  const row = (k) => {
    const du = q[k] - p[k], dv = r[k] - p[k];
    return [(du * vy - dv * uy) / det, (dv * ux - du * vx) / det];
  };
  const [m0, m2] = row(0), [m1, m3] = row(1);
  return [m0, m1, m2, m3, p[0] - m0 * a[0] - m2 * a[1], p[1] - m1 * a[0] - m3 * a[1]];
}
export const isParallelogram = (q, tol = 1e-6) =>
  Math.hypot(q[0][0] + q[2][0] - q[1][0] - q[3][0], q[0][1] + q[2][1] - q[1][1] - q[3][1]) <= tol;

/** Coeficientes de la perspectiva que lleva el cuadrado unidad al cuadrilátero q (Heckbert). */
function unitToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = det ? (dx3 * dy2 - dx2 * dy3) / det : 0, h = det ? (dx1 * dy3 - dx3 * dy1) / det : 0;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}
/** Función fn(x, y) → [x, y] que deforma la caja f en el cuadrilátero q con perspectiva. */
export function perspective(f, q) {
  const [a, b, c, d, e, k, g, h] = unitToQuad(q);
  return (x, y) => {
    const [lx, ly] = toLocal(f, x, y), u = lx / f.w + 0.5, v = ly / f.h + 0.5, w = g * u + h * v + 1;
    const s = 1 / (Math.abs(w) < 1e-4 ? (w < 0 ? -1e-4 : 1e-4) : w);
    return [(a * u + b * v + c) * s, (d * u + e * v + k) * s];
  };
}
/** Aproximación afín de fn alrededor de un punto: para elementos que no se pueden deformar. */
export function linearize(fn, x, y, eps = 0.5) {
  return affineFrom([[x, y], [x + eps, y], [x, y + eps]], [fn(x, y), fn(x + eps, y), fn(x, y + eps)]) ?? [1, 0, 0, 1, 0, 0];
}

// --- Tiradores en pantalla ---------------------------------------------------------------------

const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

/**
 * Sitio de los tiradores. corners: las cuatro esquinas en pantalla. Una caja pequeña se agranda para que
 * quede sitio donde agarrarla sin tocar los tiradores.
 */
export function layoutHandles(corners, { pad = 8, minSide = 52, arm = 34, viewport = null } = {}) {
  const [a, b, c, d] = corners;
  const mid = [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4];
  const unit = (p, q, other) => {
    const x = q[0] - p[0], y = q[1] - p[1], l = Math.hypot(x, y);
    return l > 1e-6 ? [x / l, y / l, l] : [...other, 0];
  };
  const u = unit(a, b, [1, 0]), v = unit(a, d, [-u[1], u[0]]);
  const grow = (l) => Math.max(pad, (minSide - l) / 2), gu = grow(u[2]), gv = grow(v[2]);
  const quad = corners.map((p, i) => {
    const [hx, hy] = CORNERS[i];
    return [p[0] + u[0] * gu * hx + v[0] * gv * hy, p[1] + u[1] * gu * hx + v[1] * gv * hy];
  });
  const at = (i, j) => [(quad[i][0] + quad[j][0]) / 2, (quad[i][1] + quad[j][1]) / 2];
  const handles = quad.map((p, i) => ({ type: 'corner', index: i, dir: CORNERS[i], x: p[0], y: p[1] }));
  const long = [u[2] + 2 * gu, v[2] + 2 * gv];
  SIDES.forEach((dir, i) => {
    if (long[i % 2] < 84) return;
    const p = at(i, (i + 1) % 4);
    handles.push({ type: 'side', index: i, dir, x: p[0], y: p[1] });
  });
  const spot = (from, s) => [from[0] - v[0] * arm * s, from[1] - v[1] * arm * s];
  let stem = at(0, 1), knob = spot(stem, 1);
  const inside = ([x, y]) => !viewport || (x > 14 && y > viewport.top + 14 && x < viewport.w - 14 && y < viewport.h - 14);
  if (!inside(knob)) { const s2 = at(2, 3), k2 = spot(s2, -1); if (inside(k2)) { stem = s2; knob = k2; } }
  handles.push({ type: 'rotate', x: knob[0], y: knob[1], stem });
  return { quad, handles, mid, roomy: u[2] >= 140 && v[2] >= 140 };
}
/** Tirador más cercano a (x, y) dentro del radio, o null. */
export function pickHandle(handles, x, y, radius) {
  let best = null, len = radius;
  for (const it of handles) {
    const d = Math.hypot(it.x - x, it.y - y) * (it.type === 'side' ? 1.15 : 1);
    if (d <= len) { len = d; best = it; }
  }
  return best;
}

/**
 * Sitio de la barra junto a la selección: encima, debajo, a un lado o, si no cabe, pegada al borde
 * inferior. box: Rect en pantalla; area: { x, y, w, h } libre; avoid: rects de paneles que no debe tapar.
 */
export function placeBar(box, size, area, gap = 12, avoid = []) {
  const first = sidesFor(box, size, area, gap), right = area.x + area.w, bottom = area.y + area.h;
  const cover = (p) => avoid.reduce((sum, r) => sum + Math.max(0, Math.min(p.x + size.w, r.x + r.w) - Math.max(p.x, r.x)) * Math.max(0, Math.min(p.y + size.h, r.y + r.h) - Math.max(p.y, r.y)), 0);
  let best = null, least = Infinity;
  for (const p of first) {
    const slide = p.side === 'top' || p.side === 'bottom' || p.side === 'dock';
    const spots = [p, ...(slide ? avoid.flatMap((r) => [{ ...p, x: r.x + r.w + 8 }, { ...p, x: r.x - size.w - 8 }]) : avoid.flatMap((r) => [{ ...p, y: r.y + r.h + 8 }, { ...p, y: r.y - size.h - 8 }]))]
      .filter((q) => q === p || (q.x >= area.x && q.x + size.w <= right && q.y >= area.y && q.y + size.h <= bottom))
      .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    for (const q of spots) { const c = cover(q); if (c < least) { best = q; least = c; } if (!c) return q; }
  }
  return best;
}
/** Sitios posibles por orden de preferencia. */
function sidesFor(box, size, area, gap) {
  const right = area.x + area.w, bottom = area.y + area.h;
  const midX = clamp(box.x + box.w / 2 - size.w / 2, area.x, Math.max(area.x, right - size.w));
  const midY = clamp(box.y + box.h / 2 - size.h / 2, area.y, Math.max(area.y, bottom - size.h));
  const above = box.y - gap - size.h, below = box.y + box.h + gap;
  const out = [];
  if (above >= area.y && above + size.h <= bottom) out.push({ x: midX, y: above, side: 'top' });
  if (below + size.h <= bottom && below >= area.y) out.push({ x: midX, y: below, side: 'bottom' });
  const r = box.x + box.w + gap, l = box.x - gap - size.w;
  if (r + size.w <= right && r >= area.x) out.push({ x: r, y: midY, side: 'right' });
  if (l >= area.x && l + size.w <= right) out.push({ x: l, y: midY, side: 'left' });
  // No hay hueco: o la selección llena la pantalla, o está fuera de ella.
  const low = { x: midX, y: bottom - size.h, side: 'dock' }, high = { x: midX, y: area.y, side: 'dock' };
  out.push(...(box.y > bottom || box.y + box.h >= area.y + area.h / 2 ? [low, high] : [high, low]));
  return out;
}
