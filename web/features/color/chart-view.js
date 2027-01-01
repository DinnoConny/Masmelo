// La carta sobre el dibujo. Toda la superficie escucha: arrastrar la gira, con dedo, lápiz o ratón,
// y un toque elige la celda que haya debajo.

import { h } from '../../core/ui.js';
import { colorName, labelInk } from './convert.js';
import { placeLabels } from './labels.js';
import { cellAt, centreOf, neighbour } from './chart.js';
import { turnBetween, flingSpeed, glide } from './place.js';

const SLOP = 8, HOLD_MS = 480;
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** { cells, surface, centre(), tap(celda | null, radio en unidades), hold(celda) } */
export function createChartView({ cells, surface, centre, tap, hold }) {
  const sheet = h('div.cw-sheet'), marks = h('div.cw-marks'), turner = h('div.cw-turner', {}, sheet, marks);
  const labels = h('canvas.cw-codes', { 'aria-hidden': 'true' });
  const code = h('strong'), value = h('span'), hint = h('div.cw-hint', { 'aria-hidden': 'true', hidden: true }, h('i'), code, value);
  const el = h('div.cw-chart', { tabIndex: 0, role: 'application', 'aria-roledescription': 'carta de color' }, turner, labels, hint);
  let unit = 1, turn = 0, painted = null, raf = 0, speed = 0, drag = null, current = null;
  let paintLabels, seen = null, timer;

  function preview(c, brief = false) {
    clearTimeout(timer); timer = 0;
    if (brief && c) timer = setTimeout(() => preview(null), 1400);
    if (seen === c) return;
    seen = c; hint.hidden = !c;
    if (!c) return;
    const { r, a } = centreOf(c), p = centre(), x = p.x + r * unit * Math.cos(a + turn), y = p.y + r * unit * Math.sin(a + turn);
    const left = Math.max(100, Math.min(innerWidth - 100, x)), top = y < 154 ? y + 74 : y - 74;
    hint.style.left = `${left - p.x}px`; hint.style.top = `${top - p.y}px`;
    hint.style.setProperty('--chip', c.hex);
    code.textContent = c.code; value.textContent = c.hex.toUpperCase();
  }

  const draw = () => { painted = turn; turner.style.transform = `rotate(${turn}rad)`; paintLabels?.(turn); preview(null); };
  const frame = (fn) => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fn); };
  function rotate(v) { turn = v; if (painted !== turn && !raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }
  function halt() { cancelAnimationFrame(raf); raf = 0; speed = 0; if (painted !== turn) draw(); }
  function coast(v) {
    let time = performance.now();
    speed = v;
    const step = (now) => {
      raf = 0;
      if (!el.isConnected) return;
      const [d, left] = glide(speed, Math.min(48, Math.max(0, now - time))); time = now;
      turn += d; speed = left; draw();
      if (Math.abs(speed) > 0.00003) frame(step); else speed = 0;
    };
    frame(step);
  }
  function spinTo(to) {
    halt();
    if (calm()) { turn = to; draw(); preview(current, true); return; }
    const from = turn, d = turnBetween(from, to), t0 = performance.now();
    const step = (now) => {
      raf = 0;
      const t = Math.min(1, Math.max(0, (now - t0) / 280)); turn = from + d * (1 - (1 - t) ** 3); draw();
      if (t < 1 && el.isConnected) frame(step); else preview(current, true);
    };
    frame(step);
  }

  /** Enmarca la selección sin tapar las letras. Los favoritos llevan un punto. */
  function mark(cell, favourites = []) {
    current = cell;
    const sign = (c, name) => {
      const { r, a } = centreOf(c), d = r * unit;
      const width = (c.r1 - c.r0) * unit - 2, height = c.r0 * (c.a1 - c.a0) * unit - 2;
      const transform = `rotate(${a}rad) translateX(${d}px)`;
      return h(`i.cw-sign.${name}`, { style: { transform, color: labelInk(c.hex), width: `${width}px`, height: `${height}px` } });
    };
    marks.replaceChildren(...favourites.filter((c) => c !== cell).map((c) => sign(c, 'kept')), ...(cell ? [sign(cell, 'now')] : []));
    el.setAttribute('aria-label', `Carta de color${cell ? `: ${cell.code}, ${colorName(cell.hex)}` : ''}. Arrastra para girarla y toca para elegir`);
  }

  const polar = (e) => { const c = centre(), x = e.clientX - c.x, y = e.clientY - c.y; return { x, y, r: Math.hypot(x, y), a: Math.atan2(y, x) }; };
  function down(e) {
    if (e.button || (drag && !(e.pointerType === 'pen' && drag.type !== 'pen'))) return;
    if (drag) finish(null);
    const caught = Math.abs(speed) > 0.0006, p = polar(e);              // tocarla en marcha solo la para
    halt();
    try { surface.setPointerCapture(e.pointerId); } catch { /* puntero sintético */ }
    const cell = cellAt(cells, p.x / unit, p.y / unit, turn), mine = drag = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, last: p.a, spin: false, caught, samples: [], cell, r: p.r / unit };
    preview(caught ? null : cell);
    if (cell && !caught) mine.timer = setTimeout(() => { if (drag === mine && !mine.spin) { finish(null); hold(cell); } }, HOLD_MS);
  }
  function move(e) {
    if (!drag) {
      if (!raf && !e.buttons && e.pointerType !== 'touch' && e.target === surface) {
        const p = polar(e);
        preview(cellAt(cells, p.x / unit, p.y / unit, turn));
      }
      return;
    }
    if (e.pointerId !== drag.id) return;
    const p = polar(e);
    if (!drag.spin) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) <= SLOP) return;
      clearTimeout(drag.timer); preview(null); drag.spin = true; surface.classList.add('spinning');
    } else if (p.r > 30) rotate(turn + turnBetween(drag.last, p.a));    // junto al eje el ángulo no es fiable
    drag.last = p.a; drag.samples.push({ turn, time: e.timeStamp });
    if (drag.samples.length > 24) drag.samples.shift();
  }
  function finish(e) {
    const d = drag;
    drag = null; clearTimeout(d.timer); surface.classList.remove('spinning');
    if (!e) { preview(null); return; }
    if (!d.spin) { if (!d.caught) { tap(d.cell, d.r); preview(d.cell, true); } return; }
    const v = calm() ? 0 : flingSpeed(d.samples, e.timeStamp);
    if (Math.abs(v) > 0.00015) coast(v);
  }
  el.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];      // como se ven abajo
    if (!d && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault(); e.stopPropagation();
    if (d) { tap(current ? neighbour(cells, current, ...d) : cells[0]); preview(current, true); }
    else if (current) hold(current);
  });
  mark(null);

  return {
    el, mark, spinTo, down, move,
    stop() { halt(); if (drag) finish(null); preview(null); },
    leave() { if (!drag && !timer) preview(null); },
    up(e) { if (drag?.id === e.pointerId) finish(e); },
    cancel(e) { if (drag?.id === e.pointerId) finish(null); },
    wheel(e) { e.preventDefault(); if (speed) halt(); rotate(turn + (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 0.03 : 0.0011)); },
    get turn() { return turn; }, set turn(v) { halt(); turn = v; draw(); },
    get current() { return current; },
    /** Pone la imagen de la carta a `next` px por unidad, aunque se dibujara a otra medida. */
    setSheet({ canvas, R, unit: made, dpr, labels: atlas }, next) {
      unit = next;
      const r = (R / made) * unit;
      paintLabels = placeLabels(labels, atlas, centre(), r, unit, dpr);
      paintLabels(turn); preview(null);
      Object.assign(canvas.style, { left: `${-r}px`, top: `${-r}px`, width: `${r * 2}px`, height: `${r * 2}px` });
      if (sheet.firstChild !== canvas) sheet.replaceChildren(canvas);
    },
  };
}
