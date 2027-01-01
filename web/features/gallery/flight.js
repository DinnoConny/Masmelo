// La tarjeta que crece hasta ser el lienzo y vuelve a su sitio. Solo se anima transform y opacity,
// que el navegador mueve aunque el dibujo se esté cargando a la vez.

import { h } from '../../core/ui.js';

const MS = 340, EASE = 'cubic-bezier(.32,.72,0,1)';
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ended = (anim, ms) => Promise.race([anim.finished.catch(() => {}), pause(ms + 150)]);

/** Lo que se ve ahora del lienzo, en una sola imagen. null si no se puede. */
export function snapshot(stage) {
  const box = stage.getBoundingClientRect(), k = Math.min(devicePixelRatio || 1, 1600 / Math.max(box.width, box.height, 1));
  if (!box.width || !box.height) return null;
  const out = h('canvas'), ctx = out.getContext('2d');
  out.width = Math.round(box.width * k); out.height = Math.round(box.height * k);
  try {
    for (const c of stage.querySelectorAll('canvas')) {
      const r = c.getBoundingClientRect(), css = getComputedStyle(c);
      if (!c.width || !c.height || !r.width || css.visibility === 'hidden') continue;
      ctx.globalAlpha = Number(css.opacity);
      ctx.drawImage(c, (r.left - box.left) * k, (r.top - box.top) * k, r.width * k, r.height * k);
    }
  } catch (err) { console.warn('[galería] sin imagen del lienzo', err); return null; }
  return out;
}

/**
 * tile: elemento del que sale o al que vuelve; sin él, tapa la pantalla entera desde el principio.
 * src: miniatura · paper: color del papel · shot: imagen del lienzo
 */
export function createFlight(root, { tile = null, src = null, paper = null, shot = null } = {}) {
  const host = root.getBoundingClientRect(), r = tile?.getBoundingClientRect() ?? host;
  const x = r.left - host.left, y = r.top - host.top;
  const k = tile ? Math.max(host.width / r.width, host.height / r.height) * 1.05 : 1;
  const big = `translate(${host.width / 2 - x - r.width / 2}px, ${host.height / 2 - y - r.height / 2}px) scale(${k})`;
  if (shot) Object.assign(shot.style, { width: `${host.width / k}px`, height: `${host.height / k}px` });
  const node = h('div.gs-fly', { class: tile ? 'card' : '', style: { left: `${x}px`, top: `${y}px`, width: `${r.width}px`, height: `${r.height}px`, background: paper ?? '' } },
    src && h('img', { src, alt: '', decoding: 'sync' }), shot);
  root.append(node);
  if (tile) tile.style.visibility = 'hidden';                 // no se ve dos veces
  const remove = () => { node.remove(); if (tile) tile.style.visibility = ''; };
  return {
    remove,
    /** Avisa si lo que hay debajo tarda. */
    wait(text) { node.append(h('span.gs-fly-note', { role: 'status', style: { transform: `translateX(-50%) scale(${1 / k})` } }, text)); },
    async grow() {
      node.style.transform = big;
      if (tile && !reduced()) await ended(node.animate([{ transform: 'none' }, { transform: big }], { duration: MS, easing: EASE }), MS);
    },
    async shrink() {
      if (tile && !reduced()) {
        shot?.animate([{ opacity: 1 }, { opacity: 1, offset: 0.2 }, { opacity: 0, offset: 0.85 }, { opacity: 0 }], { duration: MS, fill: 'forwards' });
        await ended(node.animate([{ transform: big }, { transform: 'none' }], { duration: MS, easing: EASE }), MS);
      }
      remove();
    },
    async fade() {
      if (!reduced()) await ended(node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' }), 200);
      remove();
    },
  };
}
