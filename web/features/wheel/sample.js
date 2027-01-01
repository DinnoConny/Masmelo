// Trazos de muestra: los dibuja `ink` con sus pinceles de verdad y se guardan ya pintados.

import { sampleWidth, isFaint } from './geometry.js';

const STEPS = 30, KEEP = 160;

/** Puntos de un trazo de muestra a partir de un recorrido at(u) → [x, y], con u de 0 a 1. La presión y la velocidad cambian a lo largo. */
function stroke(at, press = (u) => 0.16 + 0.74 * Math.sin(Math.PI * u) ** 1.2) {
  const out = []; let ms = 0, last = null;
  for (let i = 0; i < STEPS; i++) {
    const u = i / (STEPS - 1), p = at(u);
    if (last) ms += Math.hypot(p[0] - last[0], p[1] - last[1]) / (0.25 + 1.6 * (1 - Math.sin(Math.PI * u)) ** 2);
    out.push(p[0], p[1], press(u), 0, 0, ms); last = p;
  }
  return out;
}
/** Contorno de una mancha suave, para el pincel que rellena. */
const blob = (cx, cy, rx, ry, turn = 0) => stroke((u) => {
  const a = u * Math.PI * 1.94, x = Math.cos(a) * rx, y = Math.sin(a) * ry + Math.sin(a * 2) * ry * 0.16, c = Math.cos(turn), s = Math.sin(turn);
  return [cx + x * c - y * s, cy + x * s + y * c];
});

/** Onda en S dentro de un recuadro de w × h. */
export function flatPoints(w, h, width, area = false) {
  if (area) return blob(w / 2, h / 2, w / 2 - 8, h / 2 - 5);
  const pad = Math.min(w * 0.3, 5 + width / 2), amp = Math.max(1.5, h / 2 - width / 2 - 4) * 0.8;
  return stroke((u) => [pad + u * (w - 2 * pad), h / 2 - Math.sin(u * Math.PI * 2) * amp]);
}
export function createSampler(app) {
  const cache = new Map();
  function paint(slot, points, size, w, h, k, over = {}, turn = 0) {
    const c = document.createElement('canvas'), ctx = c.getContext('2d');
    c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
    const item = { ...app.features.ink.make({ points, brush: slot.brush, color: slot.color, size, opacity: slot.opacity ?? 1, smoothing: 0.2, unit: 1, ...over }), id: `muestra-${slot.brush}` };
    if (!app.kinds.has(item.type)) return null;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    if (turn) { ctx.translate(w / 2, h / 2); ctx.rotate(turn * Math.PI / 180); ctx.translate(-w / 2, -h / 2); }
    app.kinds.draw(ctx, item, { zoom: k, asset: () => null, live: false, exporting: true });
    return c;
  }
  /** Contorno fino alrededor de un trazo que se confunde con el disco. */
  function edge(shape, k, light) {
    const c = document.createElement('canvas'), ctx = c.getContext('2d');
    c.width = shape.width; c.height = shape.height;
    ctx.shadowColor = light ? 'rgb(30 28 27 / .7)' : 'rgb(255 255 255 / .85)'; ctx.shadowBlur = 1.6 * k;
    ctx.drawImage(shape, 0, 0); ctx.drawImage(shape, 0, 0);
    ctx.shadowColor = 'transparent'; ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 5; i++) ctx.drawImage(shape, 0, 0);      // también lo que es medio transparente
    return c;
  }
  /**
   * Muestra de una ranura { brush, color, opacity, size } ya pintada, o null si `ink` no está.
   * shape: { w, h, sw?, sh?, turn? }: caja, tamaño del trazo dentro de ella y giro en grados. k: píxeles por unidad. thick: ancho en px si no es el de la ranura.
   */
  function get(slot, { w, h, sw = w, sh = h, turn = 0, thick }, k, light) {
    if (!app.features.ink?.make || !slot.brush) return null;
    const width = thick ?? sampleWidth(slot.size), area = slot.brush === 'fill';
    const key = [slot.brush, slot.color, slot.opacity, width.toFixed(1), w, h, sw, sh, turn, k.toFixed(2), light].join('|');
    if (cache.has(key)) return cache.get(key);
    let out = null;
    try {
      const points = flatPoints(sw, sh, width, area).map((v, i) => (i % 6 === 0 ? v + (w - sw) / 2 : i % 6 === 1 ? v + (h - sh) / 2 : v)), size = area ? 2 : width;
      const color = slot.brush.startsWith('mask') ? '#000000' : slot.color;
      out = paint(slot, points, size, w, h, k, { color }, turn);
      if (out && !slot.brush.startsWith('mask') && isFaint(slot.color, slot.opacity ?? 1, light)) {
        const ring = edge(paint(slot, points, size, w, h, k, { opacity: 1 }, turn), k, light);
        ring.getContext('2d').globalCompositeOperation = 'source-over';
        ring.getContext('2d').drawImage(out, 0, 0); out = ring;
      }
    } catch (err) { console.warn('[rueda] muestra de pincel', slot.brush, err); }
    cache.set(key, out);
    if (cache.size > KEEP) cache.delete(cache.keys().next().value);
    return out;
  }
  /** Pone la muestra en un canvas propio de w × h px CSS. Devuelve si había algo que pintar. */
  function into(canvas, slot, shape, light) {
    const k = Math.min(3, devicePixelRatio || 1), img = get(slot, shape, k, light);
    canvas.width = Math.ceil(shape.w * k); canvas.height = Math.ceil(shape.h * k);
    canvas.style.width = `${shape.w}px`; canvas.style.height = `${shape.h}px`;
    const ctx = canvas.getContext('2d');
    if (img && slot.brush.startsWith('mask')) {              // se ve lo que borra, sobre una franja de tinta
      ctx.fillStyle = light ? '#cfccc8' : '#6a6967';
      ctx.beginPath(); ctx.roundRect(4 * k, 4 * k, canvas.width - 8 * k, canvas.height - 8 * k, 8 * k); ctx.fill();
      ctx.globalCompositeOperation = 'destination-out';
    }
    if (img) ctx.drawImage(img, 0, 0);
    return !!img;
  }
  /** Una línea temblorosa y, encima, cómo queda con el suavizado de la ranura. */
  function wiggle(canvas, slot, { w, h }, light) {
    const k = Math.min(3, devicePixelRatio || 1), ctx = canvas.getContext('2d'), points = [];
    canvas.width = Math.ceil(w * k); canvas.height = Math.ceil(h * k); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    if (!app.features.ink?.make) return false;
    for (let i = 0; i < 46; i++) {
      const u = i / 45, shake = Math.sin(i * 1.5) * 2.4 + Math.sin(i * 2.9 + 1) * 1.6;
      points.push(8 + u * (w - 16), h / 2 - Math.sin(u * Math.PI * 2) * (h / 2 - 15) + shake, 0.5, 0, 0, i * 14);
    }
    const line = (style) => { const img = paint({ brush: 'fixed', opacity: 1, color: '#000000', ...style }, points, style.size, w, h, k, { smoothing: style.smoothing }); if (img) ctx.drawImage(img, 0, 0); };
    line({ size: 1.2, smoothing: 0, opacity: 0.55, color: light ? '#8d8a86' : '#a5a29e' });
    line({ size: 2.4, smoothing: slot.smoothing, color: slot.color && !isFaint(slot.color, 1, light) ? slot.color : light ? '#2b2a29' : '#eeece9' });
    return true;
  }
  return { get, into, wiggle };
}
