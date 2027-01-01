// Cotas alrededor de la selección, en pantalla. Toque: fijar o soltar. Mantener pulsado: escribir el valor.

import { frameOf, measuresOf, valueOf, edgeOf, resizeMatrix } from './geometry.js';
import { textWidth, FONT } from './label.js';

const H = 26, FONT_PX = 13, TOUCH = 42, OUT = 42, ROW = 32, SLOP = 7;
const NAMES = { w: 'Ancho', h: 'Alto', length: 'Longitud', area: 'Área' };
const PERCENTS = [25, 50, 75, 125, 150, 200];
export const COLORS = { bg: '#2a2a29', text: '#f1f0ee', accent: '#f0b6ac', accentInk: '#33201c', line: 'rgb(0 0 0 / .28)' };

/** Signo de cada medida, en una caja de 12 × 12. */
const SIGNS = {
  w: 'M1 6h10M3.500 3.500L1 6l2.500 2.500M8.500 3.500L11 6 8.500 8.500', h: 'M6 1v10M3.500 3.500L6 1l2.500 2.500M3.500 8.500L6 11l2.500-2.500',
  length: 'M1 9C2.500 2 4.500 2 6 6s3.500 4 5-3', area: 'M1.500 1.500h9v9h-9zM1.500 7.500l6-6M4.500 10.500l6-6',
};
const signs = Object.fromEntries(Object.entries(SIGNS).map(([k, d]) => [k, new Path2D(d)]));
const SIGN_W = 18;

/** Pastilla de texto en coordenadas de pantalla. */
export function pill(ctx, x, y, text, { on = false, sign = null, grow = 0 } = {}) {
  const leadW = sign ? SIGN_W : 0, w = textWidth(text, FONT_PX) + leadW + 20 + grow * 2, h = H + grow * 2;
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, 9);
  ctx.fillStyle = on ? COLORS.accent : COLORS.bg; ctx.fill();
  ctx.lineWidth = 1; ctx.strokeStyle = COLORS.line; ctx.stroke();
  ctx.font = FONT.replace('{}', FONT_PX); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const x0 = x - w / 2 + 10 + grow;
  if (sign) {
    ctx.save(); ctx.translate(x0, y - 6); ctx.globalAlpha = 0.75; ctx.strokeStyle = on ? COLORS.accentInk : COLORS.accent;
    ctx.lineWidth = 1.5; ctx.lineCap = ctx.lineJoin = 'round'; ctx.stroke(signs[sign]); ctx.restore();
  }
  ctx.fillStyle = on ? COLORS.accentInk : COLORS.text; ctx.fillText(text, x0 + leadW, y + 0.5);
  return w;
}

export function createTags(app, { units, text, parse, fix, findFixed }) {
  const { view, selection, kinds, doc, scene, ui, input, prefs } = app;
  const { h } = ui;
  let pressed = null;              // cota bajo el dedo
  let foreign = false;             // otro gesto en curso: la selección ya enseña sus medidas al arrastrar

  const clampTo = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));

  const boxAngle = () => app.features.selection?.frame?.angle ?? 0;
  /** Hueco en pantalla que ocupa la barra de la selección. */
  function barBox() {
    const el = app.features.selection?.bar?.el;
    if (!el || el.hidden) return null;
    const { e, f } = new DOMMatrix(el.style.transform);          // sitio final, aunque la entrada esté animada
    return { left: e, right: e + el.offsetWidth, top: f, bottom: f + el.offsetHeight };
  }
  /** Cotas visibles: [{ measure, text, x, y, w, edge, along, out, fixed }]. */
  function list() {
    if (!units().on || !selection.size) return [];
    const items = selection.items(), angle = boxAngle(), frame = frameOf(items, kinds, angle);
    if (!frame) return [];
    const ids = items.filter((it) => it.type !== 'label').map((it) => it.id);
    const mid = (measure, edge) => view.toScreen(...edgeOf(frame, measure, edge).mid);
    const lowEdge = mid('w', 0)[1] >= mid('w', 1)[1] ? 0 : 1;
    const right = mid('h', 0)[0] >= mid('h', 1)[0] ? 0 : 1;
    const sideEdge = units().showSide === 'left' ? 1 - right : right;
    const out = measuresOf(frame).map((measure) => {
      const t = text(measure, valueOf(frame, measure));
      return { measure, text: t, w: textWidth(t, FONT_PX) + SIGN_W + 20, edge: measure === 'h' ? sideEdge : lowEdge };
    });
    const loose = out.filter((t) => t.measure === 'area' || (t.measure === 'length' && !frame.straight));
    // La caja de selección agranda lo pequeño y baja el tirador de giro si arriba no cabe.
    const screen = frame.corners.map((p) => view.toScreen(...p)), span = (i) => Math.max(...screen.map((p) => p[i])) - Math.min(...screen.map((p) => p[i]));
    const grow = [0, 1].map((i) => Math.max(0, (52 - span(i)) / 2 - 8));
    const knob = app.features.selection && Math.min(...screen.map((p) => p[1])) - grow[1] < 112 ? 30 : 0;
    const bar = barBox();
    const hasWidth = out.some((t) => t.measure === 'w');
    let run = -(loose.reduce((s, t) => s + t.w, 0) + 6 * (loose.length - 1)) / 2;
    for (const t of out) {
      const e = edgeOf(frame, t.measure, t.edge), [mx, my] = view.toScreen(...e.mid);
      const tip = view.toScreen(e.mid[0] + e.n[0], e.mid[1] + e.n[1]), z = view.zoom;
      const nx = (tip[0] - mx) / z, ny = (tip[1] - my) / z;
      let x, y;
      if (loose.includes(t)) { y = my + OUT + grow[1] + knob + (hasWidth ? ROW : 0); x = mx + run + t.w / 2; run += t.w + 6; }
      else { const d = Math.abs(nx) * (t.w / 2 + 22) + Math.abs(ny) * (OUT + (ny > 0 ? knob : 0)) + Math.abs(nx) * grow[0] + Math.abs(ny) * grow[1]; x = mx + nx * d; y = my + ny * d; }
      t.x = clampTo(x, t.w / 2 + 8, view.w - t.w / 2 - 8);
      for (const o of out) if (o !== t && o.y != null && Math.abs(o.x - t.x) < (o.w + t.w) / 2 + 4 && Math.abs(o.y - y) < H + 4) y = o.y + ROW;
      const free = clampTo(y, 64 + H / 2, view.h - H / 2 - 10);      // donde se fija: sin contar la barra
      if (bar && t.x + t.w / 2 > bar.left - 4 && t.x - t.w / 2 < bar.right + 4 && y + H / 2 > bar.top - 4 && y - H / 2 < bar.bottom + 4) y = bar.bottom + H / 2 + 8 + (loose.includes(t) && hasWidth ? ROW : 0);
      t.y = clampTo(y, 64 + H / 2, view.h - H / 2 - 10);
      const [wx, wy] = view.toWorld(t.x, free), dx = wx - e.mid[0], dy = wy - e.mid[1];
      t.along = e.dim ? 0 : dx * e.t[0] + dy * e.t[1];
      t.out = dx * e.n[0] + dy * e.n[1];
      t.ids = ids; t.frame = frame; t.angle = angle;
      t.fixed = findFixed(ids, t.measure);
    }
    return out;
  }
  function at(sx, sy) {
    let best = null, near = Infinity;
    for (const t of list()) {
      const dx = Math.abs(sx - t.x), dy = Math.abs(sy - t.y);
      if (dx <= Math.max(t.w, TOUCH) / 2 && dy <= TOUCH / 2 && dx / t.w + dy < near) { best = t; near = dx / t.w + dy; }
    }
    return best;
  }

  scene.overlay('measure-tags', (ctx) => {
    if (foreign) return;
    for (const t of list()) pill(ctx, t.x, t.y, t.text, { sign: t.measure, on: !!t.fixed || pressed?.held === t.measure, grow: pressed?.measure === t.measure ? 1.5 : 0 });
  });
  for (const ev of ['selection:change', 'doc:change', 'doc:load']) app.events.on(ev, scene.touchOverlay);
  // La barra de la selección se coloca un cuadro después: se repinta cuando ya está en su sitio.
  const settle = () => { if (units().on && selection.size) requestAnimationFrame(() => requestAnimationFrame(scene.touchOverlay)); };
  for (const ev of ['selection:change', 'view:change', 'doc:change']) app.events.on(ev, settle);

  input.intercept((ev) => {
    const tag = at(ev.sx, ev.sy);
    if (!tag) { foreign = selection.size > 0; return null; }
    let moved = false, editor = null;
    pressed = { measure: tag.measure, held: null }; scene.touchOverlay();
    const timer = setTimeout(() => { pressed = { measure: tag.measure, held: tag.measure }; editor = edit(tag); scene.touchOverlay(); }, prefs.get('holdMs', 480));
    const end = () => { clearTimeout(timer); pressed = null; scene.touchOverlay(); };
    return {
      onMove(e) { if (!editor && Math.hypot(e.sx - ev.sx, e.sy - ev.sy) > SLOP) { moved = true; end(); } },
      onUp() { end(); if (editor) editor.focus(); else if (!moved) fix(tag); },      // el foco al soltar abre el teclado en la tableta
      onCancel: end,
    };
  }, 55);                          // por encima de la caja de selección: la cota está a la vista y fuera de los tiradores

  const release = () => { if (foreign) { foreign = false; scene.touchOverlay(); } };
  for (const ev of ['pointerup', 'pointercancel']) app.stage.addEventListener(ev, release);

  /** Cambia la medida de los elementos elegidos en un solo paso. */
  function resize(ids, measure, value, keep) {
    const items = ids.map(doc.get).filter((it) => it && !it.locked && !doc.layer(it.layer)?.locked);
    if (!items.length) { ui.toast('El elemento está bloqueado'); return false; }
    const frame = frameOf(items, kinds, boxAngle()), m = frame && resizeMatrix(frame, measure, value, keep);
    if (!m) return false;
    doc.commit('Cambiar medida', (tx) => { for (const it of items) tx.put(kinds.transform(it, m, { size: false })); });
    return true;
  }

  function edit(tag) {
    const { measure, ids } = tag, now = valueOf(tag.frame, measure), box = app.stage.getBoundingClientRect();
    const sided = measure === 'w' || measure === 'h';
    let keep = !sided || prefs.get('measure.keep', true);
    const field = h('input.field', { type: 'text', value: tag.text, 'aria-label': `${NAMES[measure]} exacto`, autocomplete: 'off', enterkeyhint: 'done' });
    const error = h('small.measure-error', { role: 'alert', hidden: true }, 'Escribe una medida, por ejemplo 12,5 cm');
    const apply = (value) => {
      if (!(value > 0)) { error.hidden = false; field.setAttribute('aria-invalid', 'true'); field.select(); return; }
      if (resize(ids, measure, value, keep)) pop.close();
    };
    const pop = ui.popover({ x: box.left + tag.x, y: box.top + tag.y + 10 }, h('form.measure-edit', { onsubmit: (e) => { e.preventDefault(); if (field.value === tag.text) pop.close(); else apply(parse(measure, field.value, now)); } },
      h('strong', {}, NAMES[measure]),
      h('div.measure-line', {}, field, h('button.btn.primary', { type: 'submit' }, 'Aplicar')), error,
      h('div.measure-chips', { role: 'group', 'aria-label': 'Porcentajes' }, PERCENTS.map((p) =>
        h('button.measure-chip', { type: 'button', onclick: () => apply(now * (p / 100)) }, `${p} %`))),
      sided && ui.toggleRow('Mantener proporción', keep, (v) => { keep = v; prefs.set('measure.keep', v); })));
    const focus = () => { field.focus({ preventScroll: true }); field.select(); };
    focus();
    return { focus };
  }

  return { list, resize, edit };
}
