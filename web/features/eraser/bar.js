// Opciones flotantes, visibles solo con la herramienta activa.
import { h } from '../../core/ui.js';
import { round } from '../../core/util.js';

const MIN = 0.5, MAX = 500;                     // el deslizador va en escala logarítmica
const toSlider = (v) => Math.log(Math.max(v, MIN) / MIN) / Math.log(MAX / MIN);
const fromSlider = (t) => MIN * (MAX / MIN) ** t;
const format = (v) => String(round(v, v < 10 ? 1 : 0)).replace('.', ',');

export function createBar(app, { activeOnly, size, setSize, isOwn }) {
  const { prefs, tools, style, events, ui } = app;
  const MODES = ['slice', 'erase-item'];
  const pick = (id) => { if (isOwn()) style.set({ tool: id }); else tools.activate(id); };
  const mode = ui.segmented('Qué borrar', [['slice', 'Goma'], ['erase-item', 'Borrar trazo']], 'slice', pick);
  const layer = h('button.chip', {
    type: 'button', title: 'Actuar solo en la capa activa',
    onclick: () => prefs.set('eraser.activeOnly', !activeOnly()),
  }, 'Solo esta capa');
  const slider = ui.slider({
    label: 'Tamaño', value: 0, step: 0.002, format: (t) => format(fromSlider(t)), parse: (t) => toSlider(parseFloat(t)),
    oninput: (t) => setSize(round(fromSlider(t), 2)),
  });
  const el = h('div.eraser-bar', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Opciones de borrado', hidden: true }, mode, slider, layer);
  app.ui.layer.append(el);
  const sync = () => {
    const id = tools.active?.id;
    el.hidden = !MODES.includes(id);
    if (el.hidden) return;
    mode.setValue(id); slider.setValue(toSlider(size()));
    layer.disabled = !app.doc.settings.autoLayers;
    layer.setAttribute('aria-pressed', String(activeOnly()));
  };
  for (const type of ['tool:change', 'style:change', 'prefs:change', 'doc:load']) events.on(type, sync);
  events.on('doc:change', ({ meta }) => { if (meta) sync(); });
  return { el, sync };
}
