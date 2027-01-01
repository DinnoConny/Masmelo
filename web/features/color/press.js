// Toque, mantener pulsado y arrastre sobre un mismo elemento.

import { isPen, PEN_SLOP } from '../../core/contact.js';

const SLOP = 6, HOLD_MS = 420;

/** { tap(e), hold(e), start(e), move(e, dx, dy), end(e, cancelado) } — todos opcionales. */
export function press(el, { tap, hold, start, move, end }) {
  el.style.touchAction = 'none';
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  // Sin robar el foco: las teclas siguen yendo al lienzo. Un campo abierto sí lo suelta.
  el.addEventListener('mousedown', (e) => { e.preventDefault(); if (document.activeElement?.matches('input')) document.activeElement.blur(); });
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const id = e.pointerId, x = e.clientX, y = e.clientY;
    let pen = isPen(e);
    let state = 'idle';
    try { el.setPointerCapture(id); } catch { /* puntero sintético */ }
    const timer = hold && setTimeout(() => { if (state === 'idle') { state = 'held'; hold(e); } }, HOLD_MS);
    const ac = new AbortController(), on = (type, fn) => el.addEventListener(type, (m) => m.pointerId === id && fn(m), { signal: ac.signal });
    const finish = (m, cancelled) => {
      clearTimeout(timer); ac.abort();
      if (state === 'drag') end?.(m, cancelled); else if (state === 'idle' && !cancelled) tap?.(m);
    };
    on('pointermove', (m) => {
      pen ||= isPen(m);
      if (state === 'idle' && (start || move) && Math.hypot(m.clientX - x, m.clientY - y) > (pen ? PEN_SLOP : SLOP)) { state = 'drag'; clearTimeout(timer); start?.(e); }
      if (state === 'drag') move?.(m, m.clientX - x, m.clientY - y);
    });
    on('pointerup', (m) => finish(m, false));
    on('pointercancel', (m) => finish(m, true));
  });
  if (tap) el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap(e); } });
  return el;
}
