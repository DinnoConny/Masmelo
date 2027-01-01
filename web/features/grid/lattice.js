// Geometría pura de las cuadrículas: líneas visibles, nodos y direcciones. Sin DOM.
// Todo en coordenadas del mundo; `scale` son píxeles CSS por unidad.

const DEG = Math.PI / 180, R3 = Math.sqrt(3) / 2;
export const MIN_PX = 7;             // por debajo, un nivel de líneas no se pinta
const FULL_PX = 24;                  // a partir de aquí, con toda su intensidad

export const TYPES = [
  ['dot', 'Puntos'], ['graph', 'Cuadros'], ['lined', 'Renglones'], ['isometric', 'Isométrica'],
  ['triangle', 'Triángulos'], ['persp1', '1 punto de fuga'], ['persp2', '2 puntos de fuga'], ['persp3', '3 puntos de fuga'],
];
export const vanishing = (type) => ({ persp1: 1, persp2: 2, persp3: 3 })[type] ?? 0;

export const DEFAULTS = {
  on: false, type: 'graph', spacing: 96, divisions: 4, weight: 1, color: null, opacity: 0.35, angle: 0, x: 0, y: 0,
  confine: false, vp: [], density: 36,
  snap: { on: false, grid: true, align: false, keyPoints: false, activeLayerOnly: false, traceback: true, turns: true, autocomplete: true },
};
/** Completa y acota unos ajustes guardados. */
export function normalize(g) {
  const num = (v, d, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const out = { ...DEFAULTS, ...(g ?? {}) };
  if (!TYPES.some(([id]) => id === out.type)) out.type = DEFAULTS.type;
  out.spacing = num(out.spacing, 96, 0.01, 1e6);
  out.divisions = Math.round(num(out.divisions, 4, 1, 20));
  out.weight = num(out.weight, 1, 0.25, 12);
  out.opacity = num(out.opacity, 0.35, 0, 1);
  out.density = Math.round(num(out.density, 36, 4, 180));
  out.angle = num(out.angle, 0, -360, 360);
  out.x = num(out.x, 0, -1e9, 1e9); out.y = num(out.y, 0, -1e9, 1e9);
  out.vp = (Array.isArray(out.vp) ? out.vp : []).filter((p) => p?.every?.(Number.isFinite));
  out.snap = { ...DEFAULTS.snap, ...(g?.snap ?? {}) };
  return out;
}

/** Puntos de fuga de partida para una vista { x, y, w, h } del mundo. */
export const defaultVps = (r) => {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return [[cx - r.w * 0.42, cy], [cx + r.w * 0.42, cy], [cx, cy + r.h * 1.3]];
};

const ANGLES = { dot: [0, 90], graph: [0, 90], lined: [0], isometric: [30, 90, 150], triangle: [0, 60, 120] };
const isTri = (type) => type === 'isometric' || type === 'triangle';
// Exacto en los múltiplos de 90°: las líneas rectas salen limpias.
const unit = (deg) => (deg % 90 ? [Math.cos(deg * DEG), Math.sin(deg * DEG)] : [[1, 0], [0, 1], [-1, 0], [0, -1]][(((deg / 90) % 4) + 4) % 4]);

/**
 * Niveles de paso, de fino a grueso: divisiones, separación y múltiplos.
 * Al alejar se apagan los finos, así que nunca se forma una mancha.
 */
export function levels(cfg, scale) {
  const k = cfg.divisions > 1 ? cfg.divisions : 4, out = [];
  const fade = (px) => Math.min(1, Math.max(0, (px - MIN_PX) / (FULL_PX - MIN_PX)));
  const min = cfg.type === 'dot' ? 1.4 : 1;          // los puntos cansan antes que las líneas
  if (cfg.divisions > 1) {
    const step = cfg.spacing / cfg.divisions, f = fade((step * scale) / min);
    if (f > 0) out.push({ step, strength: f * 0.45 });
  }
  let step = cfg.spacing;
  for (let i = 0; i < 40; i++, step *= k) {
    const f = fade((step * scale) / min);
    if (f > 0) out.push({ step, strength: f });
    if (f >= 1) break;
  }
  return out;
}
/** Paso al que se ajusta: el más fino que se ve con claridad. */
export function snapStep(cfg, scale) {
  const l = levels(cfg, scale);
  return (l.find((v) => v.step * scale >= 11) ?? l[l.length - 1]).step;
}

/** Recorta la recta p + t·d al rect; null si no lo toca. */
export function clipLine(px, py, dx, dy, r, t0 = -Infinity, t1 = Infinity) {
  for (const [p, q] of [[-dx, px - r.x], [dx, r.x + r.w - px], [-dy, py - r.y], [dy, r.y + r.h - py]]) {
    if (Math.abs(p) < 1e-15) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t0) t0 = t; } else if (t < t1) t1 = t;
  }
  return t0 < t1 ? [px + dx * t0, py + dy * t0, px + dx * t1, py + dy * t1] : null;
}

/** Líneas visibles en `region`: [{ strength, segs: [x0, y0, x1, y1, …] }]. */
export function gridLines(cfg, region, scale) {
  const n = vanishing(cfg.type);
  if (n) return rayLines(cfg, region, scale, n);
  const lv = levels(cfg, scale), f = isTri(cfg.type) ? R3 : 1;
  const cs = [[region.x, region.y], [region.x + region.w, region.y], [region.x + region.w, region.y + region.h], [region.x, region.y + region.h]];
  return lv.map(({ step, strength }, i) => {
    const segs = [], next = lv[i + 1] && Math.round(lv[i + 1].step / step);
    for (const a of ANGLES[cfg.type]) {
      const [dx, dy] = unit(a + cfg.angle), nx = -dy, ny = dx, gap = step * f;
      const o = cs.map(([x, y]) => (x - cfg.x) * nx + (y - cfg.y) * ny);
      const k1 = Math.floor(Math.max(...o) / gap);
      for (let k = Math.ceil(Math.min(...o) / gap); k <= k1; k++) {
        if (next && k % next === 0) continue;            // ya la pinta el nivel más grueso
        const s = clipLine(cfg.x + nx * k * gap, cfg.y + ny * k * gap, dx, dy, region);
        if (s) segs.push(...s);
      }
    }
    return { strength, segs };
  });
}

// Rayos desde cada punto de fuga. Cerca del punto se van saltando rayos para que no se empaste.
function rayLines(cfg, region, scale, n) {
  const soft = [], horizon = [], step = Math.PI / cfg.density, count = cfg.density * 2, near = (MIN_PX + 1) / scale;
  for (const [vx, vy] of cfg.vp.slice(0, n)) {
    for (let k = 0; k < count; k++) {
      let tz = 1;
      while (tz < count / 4 && k % (tz * 2) === 0) tz *= 2;
      const a = cfg.angle * DEG + k * step;
      const s = clipLine(vx, vy, Math.cos(a), Math.sin(a), region, near / (step * tz));
      if (s) soft.push(...s);
    }
  }
  const h = horizonLine(cfg), s = h && clipLine(...h, region);
  if (s) horizon.push(...s);
  return [{ strength: 0.6, segs: soft }, { strength: 1, segs: horizon }];
}
/** Horizonte como [x, y, dx, dy]. */
export function horizonLine(cfg) {
  const [a, b] = cfg.vp;
  if (!a) return null;
  if (vanishing(cfg.type) > 1 && b) { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 1e-9) return [a[0], a[1], (b[0] - a[0]) / l, (b[1] - a[1]) / l]; }
  return [a[0], a[1], ...unit(cfg.angle)];
}

const basis = (cfg, step) => {
  const [a, b] = cfg.type === 'isometric' ? [30, 90] : cfg.type === 'triangle' ? [0, 60] : [0, 90];
  const u = unit(a + cfg.angle), v = unit(b + cfg.angle);
  return [u[0] * step, u[1] * step, v[0] * step, v[1] * step];
};

/** Nodos visibles por nivel, para la cuadrícula de puntos: [{ strength, pts: [x, y, …] }]. */
export function gridNodes(cfg, region, scale) {
  const lv = levels(cfg, scale);
  return lv.map(({ step, strength }, i) => {
    const pts = [], next = lv[i + 1] && Math.round(lv[i + 1].step / step);
    const [ax, ay, bx, by] = basis(cfg, step), det = ax * by - ay * bx;
    const is = [], js = [];
    for (const [x, y] of [[0, 0], [region.w, 0], [region.w, region.h], [0, region.h]]) {
      const px = region.x + x - cfg.x, py = region.y + y - cfg.y;
      is.push((px * by - py * bx) / det); js.push((ax * py - ay * px) / det);
    }
    const i1 = Math.floor(Math.max(...is)), j0 = Math.ceil(Math.min(...js)), j1 = Math.floor(Math.max(...js));
    for (let a = Math.ceil(Math.min(...is)); a <= i1; a++) for (let b = j0; b <= j1; b++) {
      if (next && a % next === 0 && b % next === 0) continue;
      const x = cfg.x + a * ax + b * bx, y = cfg.y + a * ay + b * by;
      if (x >= region.x && x <= region.x + region.w && y >= region.y && y <= region.y + region.h) pts.push(x, y);
    }
    return { strength, pts };
  });
}

const cross = (ax, ay, adx, ady, bx, by, bdx, bdy) => {
  const det = adx * bdy - ady * bdx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((bx - ax) * bdy - (by - ay) * bdx) / det;
  return [ax + adx * t, ay + ady * t];
};
export const intersectLines = cross;

// Los dos rayos del punto de fuga que encierran (x, y), como direcciones.
function raysAround(cfg, [vx, vy], x, y) {
  const step = Math.PI / cfg.density, off = cfg.angle * DEG;
  const k = (Math.atan2(y - vy, x - vx) - off) / step;
  return [Math.floor(k), Math.floor(k) + 1].map((i) => [Math.cos(off + i * step), Math.sin(off + i * step)]);
}

/** Nodo más cercano: intersección de la red, o el punto más próximo sobre una línea si no hay cruces. */
export function nearestNode(cfg, x, y, step) {
  const n = vanishing(cfg.type);
  let best = null, bd = Infinity;
  const take = (p) => { if (!p) return; const d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; best = p; } };
  if (n) {
    const vps = cfg.vp.slice(0, n);
    if (!vps.length) return [x, y];
    const rays = vps.map((v) => raysAround(cfg, v, x, y));
    if (n === 1) for (const [dx, dy] of rays[0]) { const [vx, vy] = vps[0], t = (x - vx) * dx + (y - vy) * dy; take([vx + dx * t, vy + dy * t]); }
    for (let i = 0; i < vps.length; i++) for (let j = i + 1; j < vps.length; j++)
      for (const a of rays[i]) for (const b of rays[j]) take(cross(...vps[i], ...a, ...vps[j], ...b));
    return best ?? [x, y];
  }
  if (cfg.type === 'lined') {
    const [dx, dy] = unit(cfg.angle), o = -(x - cfg.x) * dy + (y - cfg.y) * dx, k = Math.round(o / step) * step - o;
    return [x - dy * k, y + dx * k];
  }
  const [ax, ay, bx, by] = basis(cfg, step), det = ax * by - ay * bx, px = x - cfg.x, py = y - cfg.y;
  const i = Math.floor((px * by - py * bx) / det), j = Math.floor((ax * py - ay * px) / det);
  for (const a of [i, i + 1]) for (const b of [j, j + 1]) take([cfg.x + a * ax + b * bx, cfg.y + a * ay + b * by]);
  return best;
}

/** Direcciones de la cuadrícula en un punto: vectores unitarios sin sentido. */
export function directions(cfg, x, y, diagonals = true) {
  const n = vanishing(cfg.type);
  if (!n) {
    const list = isTri(cfg.type) ? ANGLES[cfg.type] : diagonals ? [0, 45, 90, 135] : [0, 90];
    return list.map((a) => unit(a + cfg.angle));
  }
  const out = n === 1 ? [unit(cfg.angle), unit(cfg.angle + 90)] : n === 2 ? [unit(cfg.angle + 90)] : [];
  for (const [vx, vy] of cfg.vp.slice(0, n)) {
    const d = Math.hypot(vx - x, vy - y);
    if (d > 1e-6) out.push([(vx - x) / d, (vy - y) / d]);
  }
  return out;
}

/** Lleva un punto de la recta (p, d) al cruce más próximo de la red sobre esa recta. */
export function nodeOnLine(cfg, p, d, step) {
  const n = vanishing(cfg.type);
  if (!n) {
    const node = nearestNode(cfg, p[0], p[1], step), t = (node[0] - p[0]) * d[0] + (node[1] - p[1]) * d[1];
    const q = [p[0] + d[0] * t, p[1] + d[1] * t];
    return Math.hypot(q[0] - node[0], q[1] - node[1]) < step * 0.02 ? node : p;
  }
  let best = p, bd = Infinity;
  for (const v of cfg.vp.slice(0, n)) for (const r of raysAround(cfg, v, ...p)) {
    if (Math.abs(r[0] * d[1] - r[1] * d[0]) < 0.05) continue;
    const q = cross(...p, ...d, ...v, ...r), dist = q && Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (q && dist < bd) { bd = dist; best = q; }
  }
  return best;
}
