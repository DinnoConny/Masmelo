// Vista previa del valor que se está cambiando: el tamaño y la opacidad de verdad, o el temblor que quita el suavizado.

import { h } from '../../core/ui.js';
import { clamp } from '../../core/util.js';
import { VALUES } from './geometry.js';

const MAX = 200, LINE = { w: 168, h: 64 };

/** Lectura que acompaña al dedo mientras se desliza. */
export function createReadout(app, sampler) {
  const dot = h('i'), canvas = h('canvas'), value = h('strong');
  const el = h('div.wheel-readout', { 'aria-hidden': 'true', hidden: true }, dot, canvas, value);
  app.root.append(el);
  return {
    el,
    hide() { el.hidden = true; },
    /** box: caja de la rueda en la ventana; out: 1 si el hueco libre está a su derecha, -1 si a la izquierda. */
    show(id, slot, e, { box, out, light, tinted }) {
      const real = (slot.size ?? 1) * app.view.zoom, smooth = id === 'smoothing';
      const d = smooth ? LINE.w : clamp(id === 'opacity' ? Math.max(40, real) : real, 1.5, MAX), tall = smooth ? LINE.h : d;
      el.hidden = false; el.classList.toggle('on-dark', !light); el.classList.toggle('over', !smooth && real > MAX);
      value.textContent = `${VALUES[id].format(slot[id])}${id === 'size' ? ' pt' : ''}`;
      dot.hidden = smooth; canvas.hidden = !smooth;
      if (smooth) sampler.wiggle(canvas, slot, LINE, light);
      else Object.assign(dot.style, { width: `${d}px`, height: `${d}px`, '--o': '' }), dot.style.setProperty('--c', tinted ? slot.color : 'currentColor'), dot.style.setProperty('--o', slot.opacity ?? 1);
      // Al lado de la rueda y un poco por encima del dedo, donde la mano no lo tapa.
      const r = d / 2, x = out > 0 ? Math.max(box.right + 20 + r, e.clientX + 44 + r) : Math.min(box.left - 20 - r, e.clientX - 44 - r);
      const y = e.clientY - 34 - tall * 0.3;
      el.style.transform = `translate(${Math.round(clamp(x, r + 10, innerWidth - Math.max(r, 32) - 10))}px, ${Math.round(clamp(y, tall / 2 + 66, innerHeight - tall / 2 - 50))}px)`;
      value.style.top = `${tall / 2 + 10}px`;
    },
  };
}
