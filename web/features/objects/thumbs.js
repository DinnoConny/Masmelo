// Miniaturas: se pintan una vez por versión del objeto y se copian a cada ficha.

import { STRIDE } from '../../core/geom.js';
import { INK } from './path.js';

/** Dibujo sencillo de trazos, igual con o sin el módulo ink. ink: color que sustituye a la tinta de los incluidos. */
export function drawItems(ctx, items, { ink = null, minSize = 0 } = {}) {
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const it of items) {
    if (it.type !== 'stroke') continue;
    const p = it.points, color = ink && it.color === INK ? ink : it.color;
    ctx.beginPath(); ctx.moveTo(p[0], p[1]);
    for (let i = STRIDE; i < p.length; i += STRIDE) ctx.lineTo(p[i], p[i + 1]);
    ctx.globalAlpha = it.opacity ?? 1;
    if (it.brush === 'fill') { ctx.fillStyle = color; ctx.fill(); }
    else { ctx.strokeStyle = color; ctx.lineWidth = Math.max(it.size, minSize); ctx.stroke(); }
    ctx.globalAlpha = 1;
  }
}

export function createThumbs({ kinds, assets, events, size = 176 }) {
  const cache = new Map(), waiting = new Map();
  const keyOf = (o) => `${o.id}:${o.updatedAt ?? 0}`;

  function render(object, builtin, px, ink = '#eceae7') {
    const c = document.createElement('canvas'), { box } = object, pad = px * 0.1;
    const s = Math.min((px - 2 * pad) / Math.max(box.w, 1e-9), (px - 2 * pad) / Math.max(box.h, 1e-9));
    c.width = c.height = px;
    const ctx = c.getContext('2d');
    ctx.setTransform(s, 0, 0, s, px / 2 - s * (box.x + box.w / 2), px / 2 - s * (box.y + box.h / 2));
    if (builtin) { drawItems(ctx, object.items, { ink, minSize: (px * 0.015) / s }); return c; }
    const missing = new Set();
    const env = { zoom: s, live: false, exporting: false, background: '#f3f1ec', asset: (id) => { const b = assets.bitmap(id); if (!b) missing.add(id); return b; } };
    for (const it of object.items) {
      if (!kinds.has(it.type)) { ctx.save(); drawItems(ctx, [it]); ctx.restore(); continue; }
      ctx.save(); ctx.globalCompositeOperation = kinds.composite(it);
      kinds.draw(ctx, it, env);
      ctx.restore();
    }
    if (missing.size) waiting.set(keyOf(object), missing);
    return c;
  }
  const source = (object, builtin) => {
    const key = keyOf(object);
    let c = cache.get(key);
    if (!c) { c = render(object, builtin, size); if (!waiting.has(key)) cache.set(key, c); }
    return c;
  };
  const paint = (el, object, builtin) => {
    const ctx = el.getContext('2d');
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source(object, builtin), 0, 0, el.width, el.height);
  };
  // Un objeto con imágenes se repinta cuando llegan.
  events.on('asset:ready', (id) => {
    for (const [key, set] of waiting) if (set.has(id)) {
      waiting.delete(key); cache.delete(key);
      for (const el of document.querySelectorAll('canvas.obj-thumb')) if (el.object && keyOf(el.object) === key) paint(el, el.object, el.builtin);
    }
  });
  return {
    /** Canvas nuevo con la miniatura. */
    canvas(object, builtin, px = size) {
      const el = document.createElement('canvas');
      el.className = 'obj-thumb'; el.width = el.height = px; el.object = object; el.builtin = builtin;
      paint(el, object, builtin);
      return el;
    },
    render,
    get cached() { return cache.size; },
  };
}
