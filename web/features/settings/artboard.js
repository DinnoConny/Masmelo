// Mesa de trabajo: una página sobre el lienzo infinito. Fuera de ella el dibujo se atenúa.

import { corners, inflate } from '../../core/geom.js';

const IN = 96, MM = IN / 25.4;
export const UNITS = { px: 1, mm: MM, cm: MM * 10, in: IN };
/** w y h en unidades del mundo. */
export const PRESETS = [
  { id: 'a5', name: 'A5', w: 148 * MM, h: 210 * MM }, { id: 'a4', name: 'A4', w: 210 * MM, h: 297 * MM },
  { id: 'a3', name: 'A3', w: 297 * MM, h: 420 * MM }, { id: 'a2', name: 'A2', w: 420 * MM, h: 594 * MM },
  { id: 'letter', name: 'Carta', w: 8.5 * IN, h: 11 * IN }, { id: 'legal', name: 'Oficio', w: 8.5 * IN, h: 14 * IN },
  { id: 'tabloid', name: 'Tabloide', w: 11 * IN, h: 17 * IN },
  { id: '16:9', name: '16:9', w: 1920, h: 1080 }, { id: '4:3', name: '4:3', w: 1600, h: 1200 },
  { id: 'square', name: 'Cuadrado', w: 1080, h: 1080 },
  { id: 'phone', name: 'Móvil', w: 412, h: 915 }, { id: 'tablet', name: 'Tableta', w: 1280, h: 800 },
];
const round = (v) => Math.round(v * 100) / 100;

/** Página nueva centrada en [cx, cy]. landscape null = orientación propia del formato. */
export function makePage(w, h, [cx, cy], preset = 'custom', landscape = null) {
  if (landscape != null && w !== h && landscape !== w > h) [w, h] = [h, w];
  return { x: round(cx - w / 2), y: round(cy - h / 2), w: round(w), h: round(h), preset };
}
export const center = (r) => [r.x + r.w / 2, r.y + r.h / 2];
export const isLandscape = (r) => r.w > r.h;
export const turn = (r) => makePage(r.h, r.w, center(r), r.preset);

/** Mueve un tirador: sx, sy = −1 | 0 | 1 indican qué lado se arrastra; keep conserva la proporción. */
export function resizePage(r, sx, sy, dx, dy, keep = false, min = 16) {
  let w = Math.max(min, r.w + sx * dx), h = Math.max(min, r.h + sy * dy);
  if (keep && sx && sy) { const k = Math.max(w / r.w, h / r.h); w = r.w * k; h = r.h * k; }
  return { x: round(sx < 0 ? r.x + r.w - w : r.x), y: round(sy < 0 ? r.y + r.h - h : r.y), w: round(w), h: round(h), preset: 'custom' };
}
export const describe = (r, unit = 'px') => {
  const f = (v) => String(Math.round((v / UNITS[unit]) * 10) / 10).replace('.', ',');
  return `${f(r.w)} × ${f(r.h)} ${unit}`;
};

const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

export function installArtboard(app) {
  const { ui, doc, view, events, input, kinds, stage, commands } = app;
  const { h } = ui;
  let draft = null, editing = null;
  const page = () => draft ?? doc.settings.artboard;

  // SVG propio bajo el canvas de controles: atenúa el dibujo pero no la selección ni las guías.
  const make = (parent, tag, cls) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); el.setAttribute('class', cls); parent?.append(el); return el; };
  const svg = make(null, 'svg', 'cv artboard');
  const shade = make(svg, 'path', 'artboard-shade'), edge = make(svg, 'path', 'artboard-edge'), grips = make(svg, 'g', 'artboard-grips');
  stage.insertBefore(svg, stage.querySelector('.cv-overlay'));

  const handlePoints = (r) => HANDLES.map(([sx, sy]) => view.toScreen(r.x + (r.w * (sx + 1)) / 2, r.y + (r.h * (sy + 1)) / 2));
  function paint() {
    const r = page();
    svg.style.display = r ? '' : 'none';
    if (!r) return;
    const d = `M${corners(r).map(([x, y]) => view.toScreen(x, y).map((v) => v.toFixed(2)).join(' ')).join('L')}Z`;
    shade.setAttribute('d', `M0 0H${view.w}V${view.h}H0Z${d}`); edge.setAttribute('d', d);
    grips.innerHTML = editing ? handlePoints(r).map(([x, y], i) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${i % 2 ? 6 : 9}"/>`).join('') : '';
    if (editing) editing.label.textContent = describe(r, app.prefs.get('artboardUnit', 'px'));
  }
  const set = (artboard, label = 'Mesa de trabajo') => { doc.commit(label, (tx) => tx.settings({ artboard })); };
  const show = () => { const r = doc.settings.artboard; if (r) view.fit(r, Math.max(70, Math.min(view.w, view.h) * 0.1)); };

  /** Ajusta la página a lo dibujado, con un margen. */
  function fitToDrawing(margin = 24) {
    const b = kinds.boundsOf([...doc.all()].filter((it) => doc.layer(it.layer)?.visible));
    if (!b) { ui.toast('Todavía no hay nada dibujado'); return; }
    const r = inflate(b, margin);
    set({ x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h), preset: 'custom' }, 'Ajustar la mesa al dibujo');
    show();
  }

  /** Modo de edición: tiradores en la página y una barra con «Listo». */
  function edit() {
    if (!doc.settings.artboard) return;
    stopEdit();
    const label = h('span.artboard-size');
    const bar = h('div.artboard-bar', { 'data-ui': '' }, label,
      h('button.btn', { type: 'button', onclick: () => fitToDrawing() }, 'Ajustar al dibujo'),
      h('button.btn.primary', { type: 'button', onclick: stopEdit }, 'Listo'));
    ui.layer.append(bar);
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); stopEdit(); } };
    window.addEventListener('keydown', esc);
    const release = input.intercept((ev) => {
      const r = page();
      if (!r) return null;
      let best = -1, near = ev.pointerType === 'touch' ? 30 : 22;
      handlePoints(r).forEach(([x, y], i) => { const d = Math.hypot(x - ev.sx, y - ev.sy); if (d < near) { near = d; best = i; } });
      const inside = ev.x > r.x && ev.x < r.x + r.w && ev.y > r.y && ev.y < r.y + r.h;
      if (best < 0 && !inside) return null;
      return {
        onMove(e) {
          const dx = e.x - ev.x, dy = e.y - ev.y;
          draft = best < 0 ? { ...r, x: round(r.x + dx), y: round(r.y + dy) } : resizePage(r, ...HANDLES[best], dx, dy, e.shift);
          paint();
        },
        onUp() { const next = draft; draft = null; if (next) set(next, best < 0 ? 'Mover la mesa' : 'Cambiar el tamaño de la mesa'); paint(); },
        onCancel() { draft = null; paint(); },
      };
    }, 60);
    editing = { label, stop: () => { release(); bar.remove(); window.removeEventListener('keydown', esc); } };
    paint();
  }
  function stopEdit() { editing?.stop(); editing = null; draft = null; paint(); }

  events.on('view:change', paint);
  events.on('doc:load', stopEdit);
  events.on('doc:change', ({ meta }) => { if (!meta) return; if (!doc.settings.artboard) stopEdit(); else paint(); });
  paint();

  commands.register({ id: 'artboard.fit', title: 'Ver la mesa de trabajo', group: 'Vista', keys: ['end'], when: () => !!doc.settings.artboard, run: show });
  commands.register({ id: 'artboard.drawing', title: 'Ajustar la mesa al dibujo', group: 'Vista', run: () => fitToDrawing() });
  return { set, show, edit, stopEdit, fitToDrawing, get editing() { return !!editing; } };
}
