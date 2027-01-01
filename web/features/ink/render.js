// Dibujo de trazos: geometría en caché por elemento y pintado por tipo de pincel.

import { union, intersects, inflate, invert, multiply, matrixScale, transformRect, applyMatrix } from '../../core/geom.js';
import { Tracer } from './tracer.js';
import { center, strip, nib, beads, dots, area } from './outline.js';
import { specFor, lawOf } from './brushes.js';
import { createTextures, COVER, STAMP_GAP } from './textures.js';

const STEP_MS = 3;          // lo que pinta un trazo largo antes de ceder el control
const DOT_GAP = 2.1;        // separación de la línea de puntos, en tamaños
const hash = (s = '') => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const styleOf = (item) => ({ size: item.size, smoothing: item.smoothing ?? 0, unit: item.unit ?? 1, law: lawOf(item) });

/** Escribe un tramo en un lápiz con la interfaz de Path2D. */
export function trace(path, spec, V, range, g, inset = 0) {
  const o = { unit: g.unit, raw: g.raw };
  switch (spec.mode) {
    case 'line': center(path, V, range, o); break;
    case 'nib': nib(path, V, range); break;
    case 'area': area(path, V, range, o); break;
    case 'dots': dots(path, beads(V, range, g.size * DOT_GAP)); break;
    default: strip(path, V, range, o, { inset, joint: spec.mode !== 'pencil' });
  }
  return path;
}

/** Tramo con su caja y sus Path2D. */
class Chunk {
  constructor(spec, V, range, g) {
    Object.assign(this, { spec, V, range, g, level: range.level, paths: new Map() });
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = Math.max(0, range.a - 1); i <= range.b; i++) {
      const r = V.r[i] * 1.03;
      x0 = Math.min(x0, V.x[i] - r); x1 = Math.max(x1, V.x[i] + r); y0 = Math.min(y0, V.y[i] - r); y1 = Math.max(y1, V.y[i] + r);
    }
    this.box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  path(inset = 0) {
    let p = this.paths.get(inset);
    if (!p) this.paths.set(inset, (p = trace(new Path2D(), this.spec, this.V, this.range, this.g, inset)));
    return p;
  }
  get stamps() { return this.list ??= beads(this.V, this.range, (this.g.size / 2) * STAMP_GAP); }
  /** Calcula ya lo que hará falta: los vértices de la cola no se conservan. */
  freeze(insets) { if (this.spec.mode === 'soft') this.stamps; else for (const i of insets) this.path(i); return this; }
}

export const rimOf = (size, unit) => Math.min(Math.max(size * 0.11, 1.2 * unit), 9 * unit);
const insetsOf = (spec, g) => (spec.mode === 'water' ? [0, 0.3, 0.65, 1].map((k) => k * rimOf(g.size, g.unit)) : [0]);

export function createRenderer({ dpr = () => 1 } = {}) {
  const cache = new WeakMap(), textures = createTextures();
  const pads = [];                                         // lienzos auxiliares libres: un trazo a medias se queda el suyo
  /** Lienzo auxiliar de al menos w × h, ya limpio en esa zona. */
  function pad(w, h) {
    const ctx = pads.pop() ?? document.createElement('canvas').getContext('2d'), c = ctx.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    if (c.width < w || c.height < h) { c.width = Math.max(c.width, Math.ceil(w / 256) * 256); c.height = Math.max(c.height, Math.ceil(h / 256) * 256); }
    else ctx.clearRect(0, 0, w, h);
    return ctx;
  }

  const wrap = (spec, V, g) => (range) => new Chunk(spec, V, range, g);
  function fromTracer(t) {
    const g = { V: t.V, size: t.size, unit: t.unit, raw: t.s === 0, m: null };
    g.chunks = t.ranges.map(wrap(t.spec, t.V, g));
    return g;
  }
  /** Aprovecha el cálculo del trazo vivo para el elemento guardado con los mismos puntos. */
  function adopt(item, t, chunks) {
    const g = { V: t.V, size: t.size, unit: t.unit, raw: t.s === 0, m: null };
    g.chunks = [...chunks, ...t.ranges.slice(chunks.length).map(wrap(t.spec, t.V, g))];
    cache.set(item, g);
  }
  function geometry(item) {
    let g = cache.get(item);
    if (!g) {
      const t = new Tracer(specFor(item), styleOf(item));
      t.push(item.points); t.finish();
      cache.set(item, (g = fromTracer(t)));
    }
    return g;
  }
  const boxOf = (g) => { let b = null; for (const c of g.chunks) b = union(b, c.box); return b && g.m ? transformRect(g.m, b) : b; };

  /** Tramos que caen en el lienzo y, si el trazo sigue vivo, en la zona que cambió. */
  function near(g, ctx, margin) {
    const m = ctx.getTransform(), { width: w, height: h } = ctx.canvas;
    const back = invert([m.a, m.b, m.c, m.d, m.e, m.f]), seen = back && inflate(transformRect(back, { x: 0, y: 0, w, h }), margin);
    return g.chunks.filter((c) => (!g.dirty || intersects(c.box, g.dirty)) && (!seen || intersects(c.box, seen)));
  }
  function joined(chunks, inset = 0) {
    if (chunks.length === 1) return chunks[0].path(inset);
    const p = new Path2D();
    for (const c of chunks) p.addPath(c.path(inset));
    return p;
  }
  function whole(g, inset = 0) {
    if (g.live) return joined(g.chunks, inset);
    return (g.whole ??= new Map()).get(inset) ?? (g.whole.set(inset, joined(g.chunks, inset)), g.whole.get(inset));
  }

  const wireWidth = (item, g, env) => (env.exporting ? g.size * g.unit : (g.size * (env.dpr ?? dpr())) / env.zoom);
  /** Color pleno, sin opacidad: lo que llena la máscara de un trazo. */
  function* fillSolid(ctx, item, spec, g, chunks, path, env) {
    if (spec.mode === 'soft') {
      const img = textures.stamp(item.color);
      for (const c of chunks) { const s = c.stamps; for (let i = 0; i < s.length; i += 3) { if (spec.flow) ctx.globalAlpha = spec.flow((2 * s[i + 2]) / g.size); ctx.drawImage(img, s[i] - s[i + 2], s[i + 1] - s[i + 2], 2 * s[i + 2], 2 * s[i + 2]); } yield; }
      ctx.globalAlpha = 1;
      return;
    }
    if (spec.mode === 'line') {
      ctx.strokeStyle = item.color; ctx.lineCap = ctx.lineJoin = 'round';
      ctx.lineWidth = spec.wire ? wireWidth(item, g, env) : g.size;
      ctx.stroke(path);
    } else { ctx.fillStyle = item.color; ctx.fill(path); }
  }
  /** Tramos de lápiz: grano anclado al propio trazo, no a la pantalla. */
  function* fillPencil(ctx, item, spec, g, chunks, env, origin) {
    const s0 = g.unit * spec.scale, q = env.zoom * s0, flat = q < 0.16, lod = q < 0.34 ? 2 : q < 0.7 ? 1 : 0, s = s0 * (1 << lod);
    const seed = hash(item.id), ox = origin[0] + (seed % 251) * s0, oy = origin[1] + ((seed >>> 8) % 241) * s0;
    const m = flat ? null : new DOMMatrix([s, 0, 0, s, ox, oy]);
    for (const c of chunks) {
      if (flat) { ctx.globalAlpha = item.opacity * COVER[spec.grain][c.level]; ctx.fillStyle = item.color; }
      else { const p = textures.grain(spec.grain, c.level, lod, item.color); p.setTransform(m); ctx.globalAlpha = item.opacity; ctx.fillStyle = p; }
      ctx.fill(c.path());
      yield;
    }
  }
  const run = (gen) => { while (!gen.next().done); };
  const solid = (...a) => run(fillSolid(...a)), pencil = (...a) => run(fillPencil(...a));
  /** Pinta en un lienzo aparte la zona visible del trazo y la vuelca con la mezcla que tuviera ctx. */
  function* aside(ctx, box, alpha, paint) {
    const m = ctx.getTransform(), a = [m.a, m.b, m.c, m.d, m.e, m.f], r = transformRect(a, box), c = ctx.canvas;
    const x = Math.max(0, Math.floor(r.x) - 1), y = Math.max(0, Math.floor(r.y) - 1);
    const w = Math.min(c.width, Math.ceil(r.x + r.w) + 1) - x, h = Math.min(c.height, Math.ceil(r.y + r.h) + 1) - y;
    if (w <= 0 || h <= 0) return;
    const t = pad(w, h);
    t.save();
    try {
      t.setTransform(a[0], a[1], a[2], a[3], a[4] - x, a[5] - y);
      yield* paint(t);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = alpha;
      ctx.drawImage(t.canvas, 0, 0, w, h, x, y, w, h);
    } finally { t.restore(); pads.push(t); }
  }
  function* water(t, item, g, chunks, env) {
    const shape = (inset) => (chunks.length === g.chunks.length ? whole(g, inset) : joined(chunks, inset));
    const [, ...inner] = insetsOf({ mode: 'water' }, g);
    t.fillStyle = item.color; t.fill(shape(0)); yield;
    t.globalCompositeOperation = 'destination-out'; t.fillStyle = '#000';
    t.globalAlpha = 0.2;                                            // tres pasos: borde cargado, centro aguado
    for (const d of inner) { t.fill(shape(d)); yield; }
    const s0 = g.unit * 1.6, q = env.zoom * s0;
    if (q < 0.16) return;
    const lod = q < 0.34 ? 2 : q < 0.7 ? 1 : 0, p = textures.grain('soft', 1, lod, '#000000'), s = s0 * (1 << lod);
    p.setTransform(new DOMMatrix([s, 0, 0, s, g.V.x[0], g.V.y[0]]));
    t.globalAlpha = 0.14; t.fillStyle = p; t.fill(shape(0));
  }

  const draw = (ctx, item, env) => run(parts(ctx, item, env));
  /** Lo mismo, cediendo el control cada pocos ms. */
  function* steps(ctx, item, env) {
    let t = performance.now();
    for (const _ of parts(ctx, item, env)) if (performance.now() - t > STEP_MS) { yield; t = performance.now(); }
  }
  function* parts(ctx, item, env) {
    const spec = specFor(item), g = geometry(item);
    if (!g.chunks.length) return;
    const origin = [g.V.x[0], g.V.y[0]];
    if (g.m) { ctx.transform(...g.m); env = { ...env, zoom: env.zoom * matrixScale(g.m) }; }
    const chunks = near(g, ctx, spec.wire ? wireWidth(item, g, env) : g.unit), box = chunks.reduce((b, c) => union(b, c.box), null);
    if (!box) return;
    if (Math.max(box.w, box.h) * env.zoom < 0.7 && !spec.composite) {
      const s = 0.8 / env.zoom;
      ctx.globalAlpha = item.opacity * 0.6; ctx.fillStyle = item.color; ctx.fillRect(box.x, box.y, s, s);
      return;
    }
    if (spec.mode === 'pencil') return yield* fillPencil(ctx, item, spec, g, chunks, env, origin);
    if (spec.mode === 'water') return yield* aside(ctx, box, item.opacity, (t) => water(t, item, g, chunks, env));
    if (spec.mode === 'soft') {
      if (item.opacity >= 1) return yield* fillSolid(ctx, item, spec, g, chunks, null, env);
      return yield* aside(ctx, box, item.opacity, (t) => fillSolid(t, item, spec, g, chunks, null, env));
    }
    ctx.globalAlpha = item.opacity;
    yield* fillSolid(ctx, item, spec, g, chunks, chunks.length === g.chunks.length ? whole(g) : joined(chunks), env);
  }

  /** La versión transformada reutiliza la geometría: arrastrar miles de trazos no recalcula nada. */
  function derive(from, to, m) {
    const g = cache.get(from);
    if (!g || g.live) return;
    cache.set(to, { ...g, m: g.m ? multiply(m, g.m) : m });
  }
  /** Vértices en el mundo: [x, y, radio, índice]. */
  function vertices(item) {
    const g = geometry(item), { V } = g, k = g.m ? matrixScale(g.m) : 1;
    return V.x.map((x, i) => { const [a, b] = g.m ? applyMatrix(g.m, x, V.y[i]) : [x, V.y[i]]; return [a, b, V.r[i] * k, i]; });
  }

  return {
    draw, steps, geometry, adopt, boxOf, derive, vertices, whole, wrap, fromTracer, solid, pencil, insetsOf,
    bounds: (item) => boxOf(geometry(item)),
    cached: (item) => cache.get(item) ?? null,
    set: (item, g) => cache.set(item, g),
    outlinePath(item) {
      const g = geometry(item), p = whole(g);
      if (!g.m) return p;
      const out = new Path2D(); out.addPath(p, new DOMMatrix(g.m)); return out;
    },
    /** Datos de trazado SVG en coordenadas del mundo: inset por índice de borde. */
    write(item, pen, inset = 0) {
      const g = geometry(item), spec = specFor(item);
      if (spec.mode === 'line' || spec.mode === 'soft') center(pen, g.V, { a: 0, b: g.V.x.length - 1, first: true, last: true }, g);
      else for (const c of g.chunks) trace(pen, spec, g.V, c.range, g, insetsOf(spec, g)[inset]);
      return pen;
    },
  };
}
