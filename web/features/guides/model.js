// Guías de forma: datos, medidas, asas y recorrido. Puro, en coordenadas del mundo.
//
// Guía = { type, x, y, rot (rad), lock, …medidas }. En su sistema propio, x va a la derecha e y hacia abajo.
//   line: len · arc: w (cuerda), h (flecha, con signo) · angle: open (rad, con signo), a, b (lados)
//   ellipse: rx, ry · rect: w, h · polygon: sides, r, pts (vértices propios, o null si es regular)
// (x, y) es el centro; en el ángulo, el vértice; en el arco, el centro de la cuerda.

import { polyPath, ovalPath } from './path.js';

export const TYPES = [
  ['line', 'Línea'], ['arc', 'Arco'], ['angle', 'Ángulo'], ['ellipse', 'Elipse'], ['rect', 'Rectángulo'], ['polygon', 'Polígono'],
];
/** Nombre de la restricción de cada tipo. */
export const LOCKS = { line: 'Solo entre los extremos', arc: 'Semicírculo', angle: 'Ángulo recto', ellipse: 'Círculo', rect: 'Cuadrado', polygon: 'Regular' };

const OUT = 34, CROSS = 50, TURN = 100;      // px entre la guía y sus asas: así se puede empezar a dibujar en los extremos
const FAR = 1e6, DEG = 180 / Math.PI;
const sign = (v) => (v < 0 ? -1 : 1);

export function createGuide(type, x, y, size, rot = 0) {
  const base = { type, x, y, rot, lock: false }, s = size;
  if (type === 'line') return { ...base, len: s * 1.4 };
  if (type === 'arc') return { ...base, y: y + s * 0.2, w: s * 1.3, h: s * 0.4 };
  if (type === 'angle') return { ...base, x: x - s * 0.5, y: y + s * 0.35, open: -Math.PI / 4, a: s, b: s };
  if (type === 'ellipse') return { ...base, rx: s * 0.7, ry: s * 0.45 };
  if (type === 'rect') return { ...base, w: s * 1.3, h: s * 0.85 };
  return { ...base, type: 'polygon', lock: true, sides: 6, r: s * 0.55, pts: null };
}
export const isGuide = (g) => !!g && TYPES.some(([t]) => t === g.type)
  && Object.entries(g).every(([k, v]) => ['type', 'lock', 'pts'].includes(k) || Number.isFinite(v));

export const toWorld = (g, [x, y]) => { const c = Math.cos(g.rot), s = Math.sin(g.rot); return [g.x + x * c - y * s, g.y + x * s + y * c]; };
export const toLocal = (g, [x, y]) => { const c = Math.cos(g.rot), s = Math.sin(g.rot), dx = x - g.x, dy = y - g.y; return [dx * c + dy * s, -dx * s + dy * c]; };
const spin = (g, [x, y]) => { const c = Math.cos(g.rot), s = Math.sin(g.rot); return [x * c - y * s, x * s + y * c]; };

const regular = (n, r) => Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [r * Math.cos(a), r * Math.sin(a)]; });
const polygonPoints = (g) => g.pts ?? regular(g.sides, g.r);
/** Círculo del arco en su sistema propio. */
export function arcCircle(g) {
  const h = Math.abs(g.h) < g.w * 1e-3 ? sign(g.h) * g.w * 1e-3 : g.h, r = (g.w * g.w / 4 + h * h) / (2 * Math.abs(h));
  const cy = -h + sign(h) * r;
  return { cy, r, start: Math.atan2(-cy, -g.w / 2), sweep: 4 * Math.atan((2 * h) / g.w) };
}

/** Vértices o puntos visibles de la guía, en el mundo. */
export function corners(g) {
  const local = {
    line: () => [[-g.len / 2, 0], [g.len / 2, 0]],
    angle: () => [[g.a, 0], [0, 0], [g.b * Math.cos(g.open), g.b * Math.sin(g.open)]],
    rect: () => [[-g.w / 2, -g.h / 2], [g.w / 2, -g.h / 2], [g.w / 2, g.h / 2], [-g.w / 2, g.h / 2]],
    polygon: () => polygonPoints(g),
    ellipse: () => [[g.rx, 0], [0, g.ry], [-g.rx, 0], [0, -g.ry]],
    arc: () => [[-g.w / 2, 0], [0, -g.h], [g.w / 2, 0]],
  }[g.type]();
  return local.map((p) => toWorld(g, p));
}
/** Recorrido que siguen los trazos. La línea libre y los lados del ángulo continúan sin fin. */
export function pathOf(g) {
  if (g.type === 'ellipse') return ovalPath(g.x, g.y, g.rx, g.ry, g.rot);
  if (g.type === 'arc') {
    const { cy, r, start, sweep } = arcCircle(g), [x, y] = toWorld(g, [0, cy]);
    return ovalPath(x, y, r, r, g.rot, [start, start + sweep]);
  }
  const v = corners(g);
  if (g.type === 'line') return polyPath(g.lock ? v : [extend(v[1], v[0]), extend(v[0], v[1])]);
  if (g.type === 'angle') return polyPath([extend(v[1], v[0]), v[1], extend(v[1], v[2])]);
  return polyPath(v, true);
}
const extend = ([x0, y0], [x1, y1], far = FAR) => { const l = Math.hypot(x1 - x0, y1 - y0) || 1; return [x1 + ((x1 - x0) / l) * far, y1 + ((y1 - y0) / l) * far]; };
/** Prolongaciones a trazos: pares [desde, sentido unitario]. */
export function tails(g) {
  const v = corners(g), ray = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [b, [(b[0] - a[0]) / l, (b[1] - a[1]) / l]]; };
  if (g.type === 'line' && !g.lock) return [ray(v[1], v[0]), ray(v[0], v[1])];
  if (g.type === 'angle') return [ray(v[1], v[0]), ray(v[1], v[2])];
  return [];
}

/**
 * Asas: [{ id, kind: 'size' | 'move' | 'turn', at: punto de la guía, x, y: sitio del asa }].
 * px = unidades del mundo por píxel de pantalla.
 */
export function handles(g, px) {
  const out = [], put = (id, kind, p, dir, off = OUT) => {
    const l = Math.hypot(...dir) || 1, at = toWorld(g, p), d = spin(g, [dir[0] / l, dir[1] / l]);
    out.push({ id, kind, at, x: at[0] + d[0] * off * px, y: at[1] + d[1] * off * px });
  };
  /** Mover y girar apilados a un lado, para no tapar la guía. */
  const beside = (dir) => { put('turn', 'turn', [0, 0], dir, TURN); put('move', 'move', [0, 0], dir, CROSS); };
  const centred = (half, top) => {
    const small = half < 44 * px;
    put('turn', 'turn', [0, -top], [0, -1], small ? TURN : OUT + 8);
    put('move', 'move', small ? [0, -top] : [0, 0], [0, -1], small ? CROSS : 0);
  };
  if (g.type === 'line') {
    put('a', 'size', [-g.len / 2, 0], [-1, 0]); put('b', 'size', [g.len / 2, 0], [1, 0]); beside([0, 1]);
  } else if (g.type === 'arc') {
    const { cy } = arcCircle(g), k = sign(g.h), side = [-k * cy, -k * g.w / 2];     // tangente hacia fuera en A
    put('a', 'size', [-g.w / 2, 0], [side[0], -side[1]]); put('b', 'size', [g.w / 2, 0], [-side[0], -side[1]]);
    put('mid', 'size', [0, -g.h], [0, -k]); beside([0, k]);
  } else if (g.type === 'angle') {
    put('a', 'size', [g.a, 0], [1, 0]); put('b', 'size', [g.b * Math.cos(g.open), g.b * Math.sin(g.open)], [Math.cos(g.open), Math.sin(g.open)]);
    beside([-Math.cos(g.open / 2), -Math.sin(g.open / 2)]);
  } else if (g.type === 'ellipse') {
    put('right', 'size', [g.rx, 0], [1, 0]); put('left', 'size', [-g.rx, 0], [-1, 0]); put('bottom', 'size', [0, g.ry], [0, 1]);
    centred(Math.min(g.rx, g.ry), g.ry);
  } else if (g.type === 'rect') {
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([i, j], n) => put(`c${n}`, 'size', [(i * g.w) / 2, (j * g.h) / 2], [i, j]));
    centred(Math.min(g.w, g.h) / 2, g.h / 2);
  } else {
    const v = polygonPoints(g);
    v.forEach((p, i) => put(`v${i}`, 'size', p, p));
    const m = [(v[0][0] + v[1][0]) / 2, (v[0][1] + v[1][1]) / 2], r = Math.min(...v.map((p) => Math.hypot(...p))), small = r < 60 * px;
    put('turn', 'turn', m, m, small ? TURN : OUT + 8);
    put('move', 'move', small ? m : [0, 0], m, small ? CROSS : 0);
  }
  return out;
}

const MIN = 8;              // tamaño mínimo en px
const turnTo = (g, a) => ({ ...g, rot: normal(a) });
export const normal = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** Imán de ángulos: múltiplos de step con tolerancia tol, en grados. */
export function magnet(rad, step, tol) {
  const k = step / DEG, near = Math.round(rad / k) * k;
  return Math.abs(rad - near) * DEG <= tol ? near : rad;
}

/**
 * Lleva el asa id al punto p (el punto de la guía, no el centro del asa).
 * opts: { px, step: forzar múltiplos de 15° }
 */
export function dragHandle(g, id, p, { px = 1, step = false } = {}) {
  const min = MIN * px, mag = (a) => (step ? magnet(a, 15, 180) : magnet(a, 45, 1.6));
  const l = toLocal(g, p);
  if (g.type === 'line' || (g.type === 'arc' && id !== 'mid')) {
    const long = g.type === 'line' ? 'len' : 'w', dir = id === 'a' ? -1 : 1, fixed = toWorld(g, [(-dir * g[long]) / 2, 0]);
    const d = Math.max(min, Math.hypot(p[0] - fixed[0], p[1] - fixed[1]));
    const a = mag(Math.atan2(p[1] - fixed[1], p[0] - fixed[0])), mid = [fixed[0] + (Math.cos(a) * d) / 2, fixed[1] + (Math.sin(a) * d) / 2];
    const next = { ...turnTo(g, dir > 0 ? a : a + Math.PI), x: mid[0], y: mid[1], [long]: d };
    return g.type === 'arc' ? { ...next, h: (g.h / g.w) * d } : next;
  }
  if (g.type === 'arc') {
    const h = -l[1], k = Math.abs(h) < 2 * px ? sign(h) * 2 * px : h;
    return g.lock ? { ...g, h: sign(k) * Math.max(min, Math.abs(k)), w: 2 * Math.max(min, Math.abs(k)) } : { ...g, h: k };
  }
  if (g.type === 'angle') {
    const a = mag(Math.atan2(p[1] - g.y, p[0] - g.x)), d = Math.max(min, Math.hypot(p[0] - g.x, p[1] - g.y));
    const end = g.rot + g.open;
    if (id === 'a') return g.lock ? { ...turnTo(g, a), a: d } : openTo({ ...turnTo(g, a), a: d }, end - a);
    return g.lock ? { ...turnTo(g, a - g.open), b: d } : openTo({ ...g, b: d }, a - g.rot);
  }
  if (g.type === 'ellipse') {
    const r = Math.max(min, id === 'bottom' ? l[1] : id === 'left' ? -l[0] : l[0]);
    return g.lock ? { ...g, rx: r, ry: r } : { ...g, [id === 'bottom' ? 'ry' : 'rx']: r };
  }
  if (g.type === 'rect') {
    const [i, j] = [[-1, -1], [1, -1], [1, 1], [-1, 1]][+id[1]], far = [(-i * g.w) / 2, (-j * g.h) / 2];
    let w = Math.max(min, i * (l[0] - far[0])), h = Math.max(min, j * (l[1] - far[1]));
    if (g.lock) w = h = Math.max(min, (w + h) / 2);
    const [x, y] = toWorld(g, [far[0] + (i * w) / 2, far[1] + (j * h) / 2]);
    return { ...g, x, y, w, h };
  }
  const i = +id.slice(1);
  if (!g.pts) {
    const own = -Math.PI / 2 + (i * 2 * Math.PI) / g.sides;
    return { ...turnTo(g, mag(Math.atan2(p[1] - g.y, p[0] - g.x)) - own), r: Math.max(min, Math.hypot(...l)) };
  }
  return { ...g, pts: g.pts.map((q, n) => (n === i ? l : q)) };
}
const openTo = (g, a) => { const n = normal(a); return { ...g, open: Math.abs(n) < 0.01 ? sign(n) * 0.01 : n }; };

/** Activa o quita la restricción. */
export function setLock(g, lock) {
  const n = { ...g, lock };
  if (g.type === 'polygon') return lock ? { ...n, pts: null, r: g.pts ? g.pts.reduce((s, p) => s + Math.hypot(...p), 0) / g.pts.length : g.r } : { ...n, pts: polygonPoints(g) };
  if (!lock) return n;
  if (g.type === 'arc') return { ...n, h: (sign(g.h) * g.w) / 2 };
  if (g.type === 'angle') return { ...n, open: (sign(g.open) * Math.PI) / 2 };
  if (g.type === 'ellipse') { const r = (g.rx + g.ry) / 2; return { ...n, rx: r, ry: r }; }
  if (g.type === 'rect') { const s = (g.w + g.h) / 2; return { ...n, w: s, h: s }; }
  return n;
}

/** Medidas editables: [{ id, label, kind: 'length' | 'angle' | 'count', value }]. Los ángulos, en grados y antihorarios. */
export function readings(g) {
  const turn = -g.rot * DEG, angle = (v, period) => { const a = ((v % period) + period) % period; return a > period - 1e-6 || a < 1e-6 ? 0 : a; };
  const rot = (period) => ({ id: 'rot', label: 'Giro', kind: 'angle', value: angle(turn, period), period });
  const len = (id, label, value) => ({ id, label, kind: 'length', value });
  if (g.type === 'line') return [len('len', 'Longitud', g.len), { ...rot(180), label: 'Ángulo' }];
  if (g.type === 'arc') return [len('radius', 'Radio', arcCircle(g).r), { id: 'sweep', label: 'Abertura', kind: 'angle', value: Math.abs(arcCircle(g).sweep) * DEG }];
  if (g.type === 'angle') return [{ id: 'open', label: 'Ángulo', kind: 'angle', value: Math.abs(g.open) * DEG }, rot(360)];
  if (g.type === 'ellipse') return g.lock ? [len('w', 'Diámetro', 2 * g.rx)] : [len('w', 'Ancho', 2 * g.rx), len('h', 'Alto', 2 * g.ry), rot(180)];
  if (g.type === 'rect') return g.lock ? [len('w', 'Lado', g.w), rot(90)] : [len('w', 'Ancho', g.w), len('h', 'Alto', g.h), rot(180)];
  const sides = { id: 'sides', label: 'Lados', kind: 'count', value: g.sides };
  return g.pts ? [sides] : [sides, len('side', 'Lado', 2 * g.r * Math.sin(Math.PI / g.sides)), rot(360 / g.sides)];
}
/** Guía con la medida cambiada, o la misma si el valor no sirve. */
export function setReading(g, id, v) {
  if (!Number.isFinite(v) || (id !== 'rot' && v <= 0)) return g;
  if (id === 'rot') return turnTo(g, -v / DEG);
  if (id === 'radius') { const k = v / arcCircle(g).r; return { ...g, w: g.w * k, h: g.h * k }; }
  if (id === 'sweep') {
    const a = Math.min(350, v) / DEG, { r } = arcCircle(g), w = Math.max(1e-3, 2 * r * Math.sin(a / 2));
    return { ...g, lock: Math.abs(v - 180) < 1e-6 && g.lock, w, h: sign(g.h) * r * (1 - Math.cos(a / 2)) };
  }
  if (id === 'open') return v >= 360 ? g : { ...openTo(g, (sign(g.open) * v) / DEG), lock: g.lock && v === 90 };
  if (id === 'sides') { const n = Math.min(24, Math.max(3, Math.round(v))); return { ...g, sides: n, pts: null, lock: true }; }
  if (id === 'side') return { ...g, r: v / (2 * Math.sin(Math.PI / g.sides)) };
  if (id === 'len') return { ...g, len: v };
  const k = g.type === 'ellipse' ? { w: 'rx', h: 'ry' } : { w: 'w', h: 'h' }, n = g.type === 'ellipse' ? v / 2 : v;
  return g.lock ? { ...g, [k.w]: n, [k.h]: n } : { ...g, [k[id]]: n };
}
/** Radio aproximado, para saber si cabe o se ve en pantalla. */
export const reachOf = (g) => Math.max(...corners(g).map((p) => Math.hypot(p[0] - g.x, p[1] - g.y)));
