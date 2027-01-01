// Arcos finos de HSL y RGB alrededor de la rueda: una línea de color, un punto para arrastrar y su valor
// en una etiqueta que se toca para escribirlo.

import { h } from '../../core/ui.js';
import { clamp } from '../../core/util.js';
import { turnBetween } from './place.js';

const TAU = Math.PI * 2, TRACK = 7, SLOP = 4, REACH = 26, LABEL = 36;

/**
 * channels: [{ name, max, unit }]. input(i, valor) al mover y commit() al soltar.
 * layout({ x, y }, [{ r, a0, a1 }], w, h): el valor crece de a0 a a1, que puede ser menor.
 * set([{ value, stops: [[t, color]] }]) pinta.
 */
export function createArcs(channels, { input, commit }) {
  const canvas = h('canvas.cw-arc-sheet'), ctx = canvas.getContext('2d');
  const rows = channels.map((ch, i) => {
    const knob = h('div.cw-knob', { role: 'slider', tabIndex: 0, 'aria-label': ch.name, 'aria-valuemin': 0, 'aria-valuemax': ch.max, title: ch.name });
    const label = h('button.cw-label', { type: 'button', title: `Escribir ${ch.name.toLowerCase()}` }), row = { ...ch, i, knob, label, value: 0, r: 1, a0: 0, a1: 1 };
    label.addEventListener('click', () => write(row));
    return row;
  });
  const el = h('div.cw-arcs', { role: 'group', 'aria-label': channels.map((c) => c.name).join(', ') }, canvas, rows.map((r) => [r.knob, r.label]));
  let at = { x: 0, y: 0 }, size = [1, 1], R = 1, held = null, field = null;

  const angle = (row) => row.a0 + (row.value / row.max) * (row.a1 - row.a0), text = (row) => `${Math.round(row.value)}${row.unit}`;
  function put(node, r, a, inside) {
    let x = r * Math.cos(a), y = r * Math.sin(a);
    if (inside) { x = clamp(x, 30 - at.x, size[0] - 30 - at.x); y = clamp(y, 20 - at.y, size[1] - 20 - at.y); }
    node.style.left = `${x}px`; node.style.top = `${y}px`;
  }
  function layout(centre, list, w, hh) {
    at = centre; size = [w, hh];
    rows.forEach((row, i) => Object.assign(row, list[i]));
    R = Math.max(...rows.map((r) => r.r)) + TRACK;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1, 1400 / R);
    canvas.width = canvas.height = Math.ceil(R * 2 * dpr);
    Object.assign(canvas.style, { left: `${-R}px`, top: `${-R}px`, width: `${R * 2}px`, height: `${R * 2}px` });
    ctx.setTransform(dpr, 0, 0, dpr, R * dpr, R * dpr); ctx.lineCap = 'round'; ctx.lineWidth = TRACK;
  }
  function set(list, hex) {
    ctx.clearRect(-R, -R, R * 2, R * 2);
    rows.forEach((row, i) => {
      const { value, stops, tint } = list[i], from = Math.min(row.a0, row.a1), len = Math.abs(row.a1 - row.a0), off = TRACK / 2 / row.r, all = (len + off * 2) / TAU;
      row.value = value;
      const order = row.a1 < row.a0 ? stops.map(([t, c]) => [1 - t, c]).reverse() : stops, first = order[0][1], last = order.at(-1)[1], g = ctx.createConicGradient(from - off, 0, 0);
      for (const [t, c] of order) g.addColorStop(clamp((off + t * len) / TAU, 0, 1), c);
      if (all < 0.95) { g.addColorStop(all + 0.02, last); g.addColorStop(all + 0.021, first); }      // los extremos redondos no mezclan
      ctx.strokeStyle = g; ctx.beginPath(); ctx.arc(0, 0, row.r, from, from + len); ctx.stroke();
      put(row.knob, row.r, angle(row)); put(row.label, row.r + LABEL, angle(row), true);
      row.knob.style.setProperty('--c', tint ?? hex);
      row.label.textContent = text(row);
      row.knob.setAttribute('aria-valuenow', Math.round(value)); row.knob.setAttribute('aria-valuetext', text(row));
    });
  }

  function write(row) {
    field?.blur();
    let done = false;
    const box = field = h('input.cw-type', { type: 'text', inputMode: 'numeric', value: Math.round(row.value), 'aria-label': `${row.name}, valor`, autocomplete: 'off' });
    const end = (ok) => {
      if (done) return;
      done = true; field = null; box.remove();
      const v = parseFloat(box.value.replace(',', '.'));
      if (ok && Number.isFinite(v)) { input(row.i, clamp(v, 0, row.max)); commit(); }
    };
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); end(e.key === 'Enter'); row.knob.focus({ preventScroll: true }); } });
    box.addEventListener('blur', () => end(true));
    box.style.left = row.label.style.left; box.style.top = row.label.style.top;
    el.append(box); box.focus({ preventScroll: true }); box.select();
  }

  const polar = (e) => { const x = e.clientX - at.x, y = e.clientY - at.y; return { r: Math.hypot(x, y), a: Math.atan2(y, x) }; };
  const half = (row) => Math.abs(row.a1 - row.a0) / 2, mid = (row) => (row.a0 + row.a1) / 2, beyond = (row, p) => Math.abs(turnBetween(mid(row), p.a)) - half(row);
  const rowAt = (p) => rows.filter((row) => Math.abs(row.r - p.r) <= REACH && beyond(row, p) <= REACH / row.r).sort((a, b) => beyond(a, p) - beyond(b, p))[0] ?? null;
  const go = (a) => { const { row } = held; held.at += turnBetween(held.last, a); held.last = a; input(row.i, clamp((held.at - row.a0) / (row.a1 - row.a0), 0, 1) * row.max); };
  return {
    el, layout, set,
    /** true si el contacto cae en un arco: desde ahí manda él. */
    down(e) {
      if (held) return true;
      const p = polar(e), row = rows.find((r) => r.knob === e.target) ?? rowAt(p);
      if (!row || e.button) return false;
      field?.blur();
      const near = Math.abs(turnBetween(angle(row), p.a)) * row.r < 22;    // sobre el punto se arrastra sin salto
      held = { id: e.pointerId, row, x: e.clientX, y: e.clientY, last: p.a, at: near ? angle(row) : mid(row) + turnBetween(mid(row), p.a), moved: !near };
      row.knob.classList.add('held');
      if (!near) go(p.a);
      return true;
    },
    move(e) {
      if (held?.id !== e.pointerId) return;
      const a = polar(e).a;
      if (!held.moved) { if (Math.hypot(e.clientX - held.x, e.clientY - held.y) < SLOP) return; held.moved = true; held.last = a; }
      go(a);
    },
    up(e) { if (held?.id === e.pointerId) { held.row.knob.classList.remove('held'); held = null; commit(); } },
    key(e) {
      const row = rows.find((r) => r.knob === e.target);
      if (!row) return;
      const big = Math.round(row.max / 10), d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: big, PageDown: -big }[e.key];
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? row.max : d && Math.round(row.value) + d * (e.shiftKey && Math.abs(d) === 1 ? 10 : 1);
      if (to == null) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); write(row); } return; }
      e.preventDefault(); e.stopPropagation(); input(row.i, clamp(to, 0, row.max)); commit();
    },
  };
}
