// Miniaturas de capa: se pintan en ratos libres, solo las que cambiaron y solo si el panel se ve.

import { debounce } from '../../core/util.js';

export const THUMB = { w: 44, h: 36 };
const MAX_ITEMS = 900;

export function createThumbs(app, isVisible) {
  const { doc, scene, kinds, events, input } = app;
  const canvases = new Map(), dirty = new Set();
  const idle = window.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 800 }) : (fn) => setTimeout(fn, 30);

  function canvas(id) {
    let c = canvases.get(id);
    if (!c) {
      c = document.createElement('canvas');
      c.width = THUMB.w * 2; c.height = THUMB.h * 2;
      canvases.set(id, c); dirty.add(id); later();
    }
    return c;
  }
  function paint(id) {
    const layer = doc.layer(id), c = canvases.get(id);
    if (!layer || !c) return;
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
    const items = doc.list(id), b = kinds.boundsOf(items);
    const bg = doc.settings.background;
    if (bg !== 'transparent') { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
    if (!b) return;
    const scale = Math.min((c.width - 8) / Math.max(b.w, 1), (c.height - 8) / Math.max(b.h, 1), 2);
    const w = c.width / scale, hgt = c.height / scale;
    const rect = { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - hgt / 2, w, h: hgt };
    // En capas muy cargadas basta una muestra: a este tamaño no se nota.
    const every = Math.ceil(items.length / MAX_ITEMS);
    const only = every > 1 ? new Set(items.filter((_, i) => i % every === 0).map((i) => i.id)) : null;
    scene.renderTo(ctx, { rect, scale, background: false, layers: [{ ...layer, visible: true, opacity: 1 }], only });
  }
  function work() {
    if (!isVisible() || !dirty.size) return;
    if (input.busy) return later();
    const id = dirty.values().next().value;
    dirty.delete(id);
    try { paint(id); } catch (err) { console.error('[miniatura]', err); }
    if (dirty.size) idle(work);
  }
  const later = debounce(() => idle(work), 350);
  const all = () => { for (const l of doc.layers) dirty.add(l.id); later(); };

  let background = doc.settings.background;
  events.on('doc:change', ({ puts, removed, meta }) => {
    for (const it of puts) dirty.add(it.layer);
    for (const it of removed) dirty.add(it.layer);
    if (meta && doc.settings.background !== background) { background = doc.settings.background; all(); }
    if (meta) for (const id of [...canvases.keys()]) if (!doc.layer(id)) { canvases.delete(id); dirty.delete(id); }
    if (dirty.size) later();
  });
  events.on('doc:load', () => { canvases.clear(); dirty.clear(); background = doc.settings.background; });
  events.on('asset:ready', all);
  return { canvas, refresh: later };
}
