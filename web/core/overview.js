// Vistas de lejos: dos imágenes opacas de poca resolución que van debajo del dibujo nítido. Solo se
// ven cuando un gesto enseña una zona que aún no está pintada: así nunca asoma un borde vacío.
//   far  alrededores de la pantalla        map  el dibujo entero
// Se pintan en reposo, por trozos, y los trazos nuevos se añaden sin rehacerlas.

import { containsRect, inflate, intersects, invert, transformRect, union } from './geom.js';

const AROUND = 0.8;                       // pantallas de más a cada lado en far
const FAR_PIXELS = 3e6, MAP_PIXELS = 1.5e6, MAX_SIDE = 4096;

const meet = (a, b) => {
  if (!a || !b || !intersects(a, b)) return null;
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
};

/**
 * parent: dónde van los lienzos · paint(ctx, { m, region, clip }): generador que pinta elementos ·
 * ground(ctx, m, region, k): pinta el papel; k = densidad · draw(ctx, item, m) · bounds(): caja de todo lo visible
 */
export function createOverview({ parent, view, scale, paint, ground, draw, bounds }) {
  const make = (name) => {
    const ctx = document.createElement('canvas').getContext('2d', { alpha: false });
    ctx.canvas.className = `cv cv-${name}`; ctx.canvas.style.cssText = 'inset:auto;left:0;top:0;width:auto;height:auto;transform-origin:0 0;visibility:hidden';
    parent.append(ctx.canvas);
    return { ctx, el: ctx.canvas, m: null, rect: null, ready: false, old: false, dirty: null, adds: [], zoom: 0 };
  };
  const map = make('map'), far = make('far'), tiers = [far, map];
  let gen = null;

  function drop(t) { t.ready = false; t.el.style.visibility = 'hidden'; t.m = t.rect = t.dirty = null; t.adds = []; t.old = false; }

  /** Zona y escala que necesita cada imagen ahora, o null si la que hay sirve. */
  function wanted(t, all) {
    const v = view.visible();
    if (t === far) {
      const zoom = view.zoom, same = t.ready && zoom < t.zoom * 1.8 && zoom > t.zoom * 0.55, near = meet(inflate(v, 0.35 * Math.max(v.w, v.h)), all);
      if (same && !t.old && (!near || containsRect(t.rect, near))) return null;
      const x = AROUND * v.w, y = AROUND * v.h;
      return { rect: { x: v.x - x, y: v.y - y, w: v.w + 2 * x, h: v.h + 2 * y }, pixels: FAR_PIXELS };
    }
    if (containsRect(far.rect, all)) { if (t.m) drop(t); return null; }
    if (t.ready && !t.old && containsRect(t.rect, all) && t.rect.w * t.rect.h < 9 * all.w * all.h) return null;
    return { rect: inflate(all, 0.08 * Math.max(all.w, all.h)), pixels: MAP_PIXELS };
  }
  function* render(t, { rect, pixels }) {
    const k = Math.min(0.6 * scale() * view.zoom, Math.sqrt(pixels / (rect.w * rect.h)), MAX_SIDE / Math.max(rect.w, rect.h));
    const w = Math.max(1, Math.round(rect.w * k)), h = Math.max(1, Math.round(rect.h * k));
    t.ready = false; t.el.style.visibility = 'hidden';
    if (t.el.width !== w || t.el.height !== h) { t.el.width = w; t.el.height = h; }
    t.m = [k, 0, 0, k, -rect.x * k, -rect.y * k]; t.rect = rect; t.zoom = view.zoom; t.old = false; t.dirty = null; t.adds = [];
    yield;                                                   // reservar el lienzo ya cuesta lo suyo
    yield* fill(t, { x: 0, y: 0, w, h });
    t.ready = true;
  }
  function* fill(t, clip) {
    const { ctx, m } = t, region = transformRect(invert(m), clip);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath(); ctx.rect(clip.x, clip.y, clip.w, clip.h); ctx.clip();
    ground(ctx, m, region, m[0] / view.zoom);
    ctx.restore();
    yield;
    yield* paint(ctx, { m, region, clip });
  }
  function* work() {
    const all = bounds();
    if (!all) { tiers.forEach(drop); return; }
    for (const t of tiers) {
      const want = wanted(t, all);
      if (want) yield* render(t, want);
      while (t.ready && t.adds.length) { yield* draw(t.ctx, t.adds.shift(), t.m); yield; }
      if (!t.ready || !t.dirty) continue;
      const r = meet(transformRect(t.m, t.dirty), { x: 0, y: 0, w: t.el.width, h: t.el.height });
      t.dirty = null;
      if (!r) continue;
      const x = Math.max(0, Math.floor(r.x) - 2), y = Math.max(0, Math.floor(r.y) - 2);
      yield* fill(t, { x, y, w: Math.min(t.el.width, Math.ceil(r.x + r.w) + 2) - x, h: Math.min(t.el.height, Math.ceil(r.y + r.h) + 2) - y });
    }
  }
  function halt() { gen?.return(); gen = null; }

  return {
    /** Las que se pueden enseñar; quién y cuándo lo decide la escena. */
    get tiers() { return tiers.filter((t) => t.ready); },
    /** Avanza hasta end (performance.now). → true si queda trabajo. */
    step(end) {
      gen ??= work();
      try { while (!gen.next().done) if (performance.now() >= end) return true; }
      catch (err) { console.error('[vista de lejos]', err); tiers.forEach(drop); }
      gen = null;
      return false;
    },
    /** Elemento nuevo encima de todo. */
    append(item, box) {
      for (const t of tiers) {
        if (!t.m) continue;
        if (gen || !t.ready) t.dirty = union(t.dirty, box); else if (intersects(t.rect, box)) t.adds.push(item);
      }
    },
    touch(box) { if (box) for (const t of tiers) if (t.m) t.dirty = union(t.dirty, box); },
    /** Cambió el papel o el aspecto de todo: se rehacen en el próximo reposo. */
    age() { halt(); for (const t of tiers) { if (t.ready) t.old = true; else drop(t); } },
    clear() { halt(); for (const t of tiers) { drop(t); t.el.width = t.el.height = 1; } },
  };
}
