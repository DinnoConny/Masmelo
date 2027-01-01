// Herramientas de arrastrar una distancia: «Regla» (medir) y «Fijar escala» (calibrar).

import { angleOf, snapAngle } from './geometry.js';
import { pill, COLORS } from './tags.js';
import { number } from './units.js';

const GRAB = 22;

/** Extremo que coge un toque: 'a', 'b' o null para empezar otra medida. */
export function grabEnd(segment, point, tol) {
  if (!segment) return null;
  const d = (p) => Math.hypot(p[0] - point[0], p[1] - point[1]), a = d(segment.a), b = d(segment.b);
  return Math.min(a, b) > tol ? null : a < b ? 'a' : 'b';
}

export function createRuler(app, { text, fixSegment, calibrateFrom }) {
  const { tools, scene, view, ui, commands } = app;
  const { h } = ui;
  let seg = null, dragging = null, before = null;

  const bar = h('div.measure-bar', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Regla', hidden: true },
    h('button.btn.primary', { type: 'button', onclick: () => { const s = seg; clear(); fixSegment(s); } }, 'Fijar'),
    ui.iconButton('close', 'Quitar la medida', () => clear()));
  ui.layer.append(bar);

  const length = (s) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
  const center = (s) => view.toScreen((s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2);
  function clear() { seg = null; dragging = null; refresh(); }
  function refresh() {
    bar.hidden = !seg || !!dragging || tools.active?.id !== 'ruler';
    if (!bar.hidden) {
      const [x, y] = center(seg), w = bar.offsetWidth, tall = bar.offsetHeight;
      bar.style.left = `${Math.max(8, Math.min(view.w - w - 8, x - w / 2))}px`;
      bar.style.top = `${Math.max(64, Math.min(view.h - tall - 8, y + 30))}px`;
    }
    scene.touchOverlay();
  }
  app.events.on('view:change', () => { if (seg) refresh(); });
  app.events.on('doc:load', clear);

  const snap = (ev) => app.features.grid?.snapPoint?.(ev.x, ev.y) ?? [ev.x, ev.y];
  const tool = (id, name, extra, done) => ({
    id, name, icon: id, holdable: false, cursor: 'crosshair', uses: {}, ...extra,
    deactivate: clear,
    onDown(ev) {
      before = seg;
      const end = grabEnd(seg, [ev.x, ev.y], GRAB / view.zoom), p = snap(ev);
      dragging = end ?? 'b';
      seg = end ? { ...seg } : { a: p, b: p };
      refresh();
    },
    onMove(ev) {
      if (!seg || !dragging) return;
      const fixed = dragging === 'b' ? seg.a : seg.b;
      seg = { ...seg, [dragging]: ev.shift ? snapAngle(fixed, [ev.x, ev.y]) : snap(ev) };
      refresh();
    },
    onUp() {
      dragging = null;
      if (seg && length(seg) * view.zoom < 4) seg = null;
      refresh();
      if (seg) done?.(seg);
    },
    onCancel() { seg = before; dragging = null; refresh(); },
  });
  tools.register(tool('ruler', 'Regla', { menu: true, description: 'Mide distancia y ángulo sin dibujar. Con Mayús el ángulo salta de 15 en 15 grados.' }));
  tools.register(tool('calibrate', 'Fijar escala', { menu: false, description: 'Arrastra sobre una distancia conocida.' },
    (s) => calibrateFrom(length(s)).finally(clear)));

  scene.overlay('measure-ruler', (ctx) => {
    if (!seg) return;
    const a = view.toScreen(...seg.a), b = view.toScreen(...seg.b), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    ctx.lineCap = 'round';
    for (const [width, color] of [[5, COLORS.bg], [2, COLORS.accent]]) {
      ctx.lineWidth = width; ctx.strokeStyle = color;
      ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b);
      if (len > 1) {
        const nx = (-(b[1] - a[1]) / len) * 9, ny = ((b[0] - a[0]) / len) * 9;
        for (const p of [a, b]) { ctx.moveTo(p[0] - nx, p[1] - ny); ctx.lineTo(p[0] + nx, p[1] + ny); }
      }
      ctx.stroke();
    }
    const label = text('length', length(seg));
    pill(ctx, ...center(seg), tools.active?.id === 'ruler' ? `${label}  ·  ${number(angleOf(seg.a, seg.b), 1)}°` : label);
  });

  commands.register({ id: 'measure.clear', title: 'Quitar la medida de la regla', group: 'Medidas', keys: ['escape'], when: () => !!seg, run: clear });
  return { clear, get segment() { return seg; } };
}
