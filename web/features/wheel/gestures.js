// Toque, mantener pulsado, arrastre y pellizco sobre las piezas marcadas con data-part.
// El contacto se captura en el contenedor HTML, no en el SVG, para que Firefox lo trate igual que los demás.
// Firefox en Android puede cambiar de lápiz a dedo. Conservamos la identificación durante el gesto.

import { isPen, sizeOf, SLIM } from '../../core/contact.js';

const HOLD_MS = 420, SAME = 28, FLICK = { ms: 240, px: 9 };

/**
 * on: {
 *   press(parte), release()          al apoyar y al levantar
 *   tap(parte, e), hold(parte, e)
 *   lift(parte) → bool               al mantener: true si se puede arrastrar; entonces hold llega al soltar sin mover
 *   slop(parte, lápiz) → px          cuánto hay que mover para que empiece el arrastre
 *   start(parte, e, levantada) → bool | 'solo'    'solo': un segundo dedo no lo convierte en pellizco
 *   move(parte, dx, dy, e), end(parte, e, 'done' | 'cancel' | 'tap')
 *   pinchStart(), pinch(factor, dx, dy), pinchEnd()
 * }. Todos opcionales.
 */
export function gestures(root, on) {
  const points = new Map();
  let one = null, pinch = null, handledAt = -1e9;
  const partOf = (e) => e.target.closest?.('[data-part]')?.dataset.part ?? null;
  const pair = () => { const [a, b] = [...points.values()]; return { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  function press(part) {
    root.querySelector('.pressed')?.classList.remove('pressed');
    if (part) { root.querySelector(`[data-part="${part}"]`)?.classList.add('pressed'); on.press?.(part); } else on.release?.();
  }
  // Los valores rápidos son botones sin arrastre. Vale toda la superficie del botón.
  const inside = (r, e) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  function drop(e, cancelled) {
    if (!one) return;
    const s = one; one = null;
    clearTimeout(s.timer); press(null);
    if (s.state === 'drag') {
      // Un toque que tembló no es un arrastre.
      const flick = !cancelled && !s.lifted && s.reach < FLICK.px && e.timeStamp - s.time < FLICK.ms;
      on.end?.(s.part, e, flick ? 'tap' : cancelled ? 'cancel' : 'done');
      if (flick && s.part) on.tap?.(s.part, e);
    } else if (s.state === 'idle' && !cancelled && s.part && (!s.button || inside(s.button, e))) on.tap?.(s.part, e);
    else if (s.state === 'lifted') { if (cancelled) on.end?.(s.part, e, 'cancel'); else { on.end?.(s.part, e, 'tap'); on.hold?.(s.part, e); } }
  }

  root.style.touchAction = 'none';
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  // Sin robar el foco: los atajos siguen yendo al lienzo.
  root.addEventListener('mousedown', (e) => { if (e.target.closest('input')) return; e.preventDefault(); if (document.activeElement?.matches?.('input, textarea')) document.activeElement.blur(); });
  root.addEventListener('pointerdown', (e) => {
    const part = partOf(e), at = { x: e.clientX, y: e.clientY };
    if (e.button === 2) { handledAt = e.timeStamp; if (part) on.hold?.(part, e); return; }
    if (e.button) return;
    // Una pulsación nueva puede llegar sin que se haya recibido el final de la anterior.
    if (one && !on.start && (one.id === e.pointerId || isPen(e))) {
      points.delete(one.id); drop(e, true);
    }
    // La palma sobre la rueda no debe cancelar el toque del lápiz con un pellizco.
    const twin = one && points.get(one.id);
    const near = twin && Math.hypot(twin.x - at.x, twin.y - at.y) < SAME;
    if (one?.pen && e.pointerType === 'touch' && !isPen(e) && (!near || sizeOf(e) > SLIM)) return;
    if (near) { // el mismo contacto con otro id
      points.delete(one.id); one.id = e.pointerId; one.pen ||= isPen(e); points.set(e.pointerId, at);
      try { root.setPointerCapture(e.pointerId); } catch { /* puntero sintético */ }
      return;
    }
    if (one?.solo || points.size > 1) return;                // la palma no cuenta
    points.set(e.pointerId, at);
    try { root.setPointerCapture(e.pointerId); } catch { /* puntero sintético */ }
    if (points.size === 2) {
      if (!on.pinch) { points.delete(e.pointerId); return; }
      drop(e, true); pinch = pair(); on.pinchStart?.(); return;
    }
    const mine = one = { id: e.pointerId, pen: isPen(e), part, x: at.x, y: at.y, time: e.timeStamp, state: 'idle', reach: 0, timer: 0 };
    if (!on.start && part) mine.button = e.target.closest('[data-part]').getBoundingClientRect();
    press(part);
    if (part) one.timer = setTimeout(() => {
      if (one !== mine || mine.state !== 'idle') return;
      if (on.lift?.(part)) { mine.state = 'lifted'; mine.lifted = true; return; }
      mine.state = 'held'; press(null); on.hold?.(part, e);
    }, HOLD_MS);
  });
  root.addEventListener('pointermove', (e) => {
    const p = points.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (pinch) { if (points.size >= 2) { const q = pair(); on.pinch(q.d / pinch.d, q.x - pinch.x, q.y - pinch.y); } return; }
    if (!one || one.id !== e.pointerId) return;
    const d = Math.hypot(e.clientX - one.x, e.clientY - one.y);
    one.pen ||= isPen(e);
    if (one.button) {
      if (!inside(one.button, e)) clearTimeout(one.timer);
      return;
    }
    one.reach = Math.max(one.reach, d);
    const slop = on.slop?.(one.part, one.pen) ?? 6;
    if ((one.state === 'idle' || one.state === 'lifted') && d > slop) {
      clearTimeout(one.timer);
      const ok = on.start ? on.start(one.part, e, !!one.lifted) : false;
      one.solo = ok === 'solo'; one.state = ok === false ? 'dead' : 'drag';
    }
    if (one.state === 'drag') on.move?.(one.part, e.clientX - one.x, e.clientY - one.y, e);
  });
  const up = (e, cancelled) => {
    if (!points.delete(e.pointerId)) return;
    handledAt = e.timeStamp;
    if (pinch) { if (points.size === 1) on.pinchEnd?.(); if (!points.size) pinch = null; return; }
    if (one?.id === e.pointerId) drop(e, cancelled);
  };
  root.addEventListener('pointerup', (e) => up(e, false));
  root.addEventListener('pointercancel', (e) => up(e, true));
  root.addEventListener('lostpointercapture', (e) => { if (e.target === root) up(e, true); });
  // Lector de pantalla: llega un clic sin contacto previo.
  root.addEventListener('click', (e) => {
    if (e.detail !== 0 && e.timeStamp - handledAt < 500) return;
    const part = partOf(e);
    if (part) on.tap?.(part, e);
  });
}

/** Foco itinerante: una sola parada de tabulador; las flechas recorren las piezas. */
export function roving(root, parts, { adjust, menu, activate }) {
  const els = () => parts().map((p) => root.querySelector(`[data-part="${p}"]`)).filter(Boolean);
  const focus = (el) => { for (const x of els()) x.setAttribute('tabindex', x === el ? '0' : '-1'); el?.focus(); };
  root.addEventListener('keydown', (e) => {
    const list = els(), i = list.findIndex((x) => x === e.target);
    if (i < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const part = list[i].dataset.part, go = (k) => focus(list[(k + list.length) % list.length]);
    const vertical = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (vertical && adjust(part, vertical)) { /* ya está */ }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') activate(part);
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) menu(part);
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  els().forEach((x, i) => x.setAttribute('tabindex', i ? '-1' : '0'));
}
