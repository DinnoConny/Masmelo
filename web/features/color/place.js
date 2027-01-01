// Colocación de la rueda de color y cuentas del giro. Sin DOM: solo números.

import { clamp } from '../../core/util.js';

const TAU = Math.PI * 2, DEG = Math.PI / 180;

/** Unidad de la carta: el radio de la rueda de herramientas, salvo que la pantalla sea pequeña. */
export const unitFor = (inner, w, h) => Math.round(clamp(Math.min(w, h) / 7.2, 84, Math.max(84, Math.min(inner || 108, 150))));
/** Radio del arco de opciones: fuera de la rueda y dentro del primer anillo. */
export const optionsRadius = (unit, inner) => Math.max(1.78 * unit, inner + 52);

/**
 * Tramo visible de una circunferencia: [centro, ancho] en radianes, hasta `cap`. Si se ve entera, mira a `prefer`.
 * null si no se ve nada.
 */
export function visible({ x, y }, r, w, h, pad = 26, cap = TAU, prefer = 45 * DEG) {
  const seen = (d) => { const px = x + r * Math.cos(d * DEG), py = y + r * Math.sin(d * DEG); return px >= pad && px <= w - pad && py >= pad && py <= h - pad; };
  const first = Array.from({ length: 360 }, (_, i) => i).find((i) => !seen(i));
  if (first == null) return [prefer, Math.min(cap, TAU)];
  let best = null;
  for (let i = first, from = null; i <= first + 360; i++) {
    if (seen(i % 360)) from ??= i;
    else if (from != null) { if (!best || i - 1 - from > best[1] - best[0]) best = [from, i - 1]; from = null; }
  }
  return best && [((best[0] + best[1]) / 2) * DEG, Math.min(cap, (best[1] - best[0]) * DEG)];
}
/** Ángulo donde conviene poner algo de radio r: el centro del tramo visible o, si no cabe, hacia donde hay más sitio. */
export function facing(centre, r, w, h) {
  for (let k = r; k > r * 0.5; k *= 0.92) { const v = visible(centre, k, w, h, 20); if (v) return v[0]; }
  return Math.atan2(h / 2 - centre.y, w / 2 - centre.x);
}

/** Esquina donde abrir la rueda cuando se colorea otra cosa: la más cercana que no esté ocupada. */
export function cornerFor(box, w, h, top = 56, taken = null) {
  const m = 62, cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2;
  const spots = [[m, top + m], [w - m, top + m], [m, h - m], [w - m, h - m]].map(([x, y]) => ({ x, y }));
  const free = spots.filter((p) => !taken || Math.hypot(p.x - taken.x, p.y - taken.y) > taken.inner + 110);
  return (free.length ? free : spots).reduce((a, b) => (Math.hypot(b.x - cx, b.y - cy) < Math.hypot(a.x - cx, a.y - cy) ? b : a));
}

/** Diferencia corta entre dos ángulos, en -π..π. */
export const turnBetween = (from, to) => { const d = (((to - from) % TAU) + TAU) % TAU; return d > Math.PI ? d - TAU : d; };

/** Velocidad al soltar (rad/ms) con lo girado en los últimos 90 ms. Parado antes de soltar no hay impulso. */
export function flingSpeed(samples, now) {
  const last = samples.at(-1), from = samples.find((s) => now - s.time <= 90);
  if (!from || from === last || now - last.time > 50) return 0;
  return clamp((last.turn - from.turn) / Math.max(8, last.time - from.time), -0.02, 0.02);
}
/** Avance del giro libre: [ángulo recorrido, velocidad que queda] tras dt ms. Frena suave. */
export function glide(speed, dt, tau = 520) { const k = Math.exp(-dt / tau); return [speed * tau * (1 - k), speed * k]; }
