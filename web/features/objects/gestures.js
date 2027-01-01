// Toque, pulsación larga y arrastre sobre una ficha, con ratón, dedo o lápiz.
// En vertical manda el desplazamiento del panel (touch-action: pan-y); en horizontal se arrastra la ficha.

import { isPen, PEN_SLOP } from '../../core/contact.js';

const HOLD_MS = 460, SLOP = 8;

/** handlers: { tap(), menu({ x, y }), drag: { start(e), move(e), end(e), cancel() } } */
export function tileGesture(el, { tap, menu, drag }) {
  let swallow = false;
  el.style.touchAction = 'pan-y';
  el.addEventListener('click', (e) => { if (swallow) { swallow = false; e.preventDefault(); return; } tap?.(e); });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (e.pointerType === 'touch' || e.pointerType === 'pen') return;   // ya lo abre la pulsación larga
    const r = el.getBoundingClientRect();
    menu?.(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + r.width / 2, y: r.bottom });
  });
  el.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary) return;
    swallow = false;
    const { clientX: x0, clientY: y0, pointerId } = e, direct = e.pointerType === 'mouse';
    const slop = isPen(e) ? PEN_SLOP : SLOP;
    let dragging = false;
    let hold = direct ? 0 : setTimeout(() => { swallow = true; done(); menu?.({ x: x0, y: y0 }); }, HOLD_MS);
    const mine = (ev) => ev.pointerId === pointerId;
    function move(ev) {
      if (!mine(ev)) return;
      if (!dragging) {
        const dx = Math.abs(ev.clientX - x0), dy = Math.abs(ev.clientY - y0);
        if (Math.hypot(dx, dy) > slop) clearTimeout(hold);
        if (!drag || !(direct ? Math.hypot(dx, dy) > slop : dx > slop || dy > SLOP * 3)) return;
        dragging = swallow = true;
        try { el.setPointerCapture(pointerId); } catch { /* puntero sintético */ }
        drag.start(ev);
      }
      drag.move(ev);
    }
    function up(ev) { if (!mine(ev)) return; const d = dragging; done(); if (d) { drag.end(ev); setTimeout(() => { swallow = false; }); } }
    function cancel(ev) { if (!mine(ev)) return; const d = dragging; done(); if (d) { drag.cancel(); swallow = false; } }
    function key(ev) { if (ev.key === 'Escape' && dragging) { ev.preventDefault(); ev.stopPropagation(); done(); drag.cancel(); } }
    function done() {
      clearTimeout(hold); dragging = false;
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel); window.removeEventListener('keydown', key, true);
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel); window.addEventListener('keydown', key, true);
  });
}

/** Avisa cuando se arrastra la selección del lienzo sobre el panel. */
export function watchSelectionDrag(app, panelEl, { over, drop }) {
  const { input, selection, kinds, tools, events } = app;
  let candidate = false, hovering = false;
  const inside = (ev) => {
    const b = selection.size ? kinds.boundsOf(selection.items()) : null, pad = 8 / app.view.zoom;
    return !!b && ev.x > b.x + Math.min(pad, b.w / 3) && ev.x < b.x + b.w - Math.min(pad, b.w / 3) && ev.y > b.y + Math.min(pad, b.h / 3) && ev.y < b.y + b.h - Math.min(pad, b.h / 3);
  };
  // 51: antes que la selección. 49: si llega aquí, la selección no se quedó el contacto.
  input.intercept((ev) => { candidate = inside(ev); return null; }, 51);
  input.intercept(() => { if (tools.active?.id !== 'select') candidate = false; return null; }, 49);
  const hit = (e) => { const t = document.elementFromPoint(e.clientX, e.clientY); return t && panelEl.contains(t) ? t : null; };
  const leave = () => { if (hovering) { hovering = false; over(null); } };
  window.addEventListener('pointermove', (e) => {
    if (!candidate || !input.busy) return;
    const t = hit(e);
    if (t) { hovering = true; over(t); } else leave();
  }, true);
  window.addEventListener('pointerup', (e) => {
    if (!candidate) return;
    candidate = false;
    const t = input.busy ? hit(e) : null;
    leave();
    if (!t) return;
    input.cancel();          // el dibujo vuelve a su sitio: soltar aquí guarda, no mueve
    drop(t);
  }, true);
  window.addEventListener('pointercancel', () => { candidate = false; leave(); }, true);
  events.on('doc:load', () => { candidate = false; leave(); });
}
