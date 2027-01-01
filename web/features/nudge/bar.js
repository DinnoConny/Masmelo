// Opciones flotantes, visibles solo con la herramienta activa.
import { h } from '../../core/ui.js';
import { round } from '../../core/util.js';

const MIN = 2, MAX = 2000;                      // el deslizador va en escala logarítmica
const toSlider = (v) => Math.log(Math.max(v, MIN) / MIN) / Math.log(MAX / MIN);
const fromSlider = (t) => MIN * (MAX / MIN) ** t;

export function createBar(app, { option, size, setSize }) {
  const { prefs, tools, events, ui } = app;
  const mode = ui.segmented('Modo de empuje', [['push', 'Empujar'], ['pull', 'Atraer'], ['repel', 'Repeler'], ['smooth', 'Alisar']], 'push', (v) => prefs.set('nudge.mode', v));
  const slider = ui.slider({
    label: 'Tamaño', value: 0, step: 0.002, format: (t) => String(Math.round(fromSlider(t))), parse: (t) => toSlider(parseFloat(t)),
    oninput: (t) => setSize(round(fromSlider(t), 1)),
  });
  const force = ui.slider({ label: 'Fuerza', min: 0.05, max: 1, value: 0.8, oninput: (v) => prefs.set('nudge.force', v) });
  const chip = (key, label, title) => {
    const el = h('button.chip', { type: 'button', title, onclick: () => prefs.set(`nudge.${key}`, !option(key)) }, label);
    return Object.assign(el, { sync: () => el.setAttribute('aria-pressed', String(option(key))) });
  };
  const chips = [
    chip('activeOnly', 'Solo esta capa', 'Actuar solo en la capa activa'),
  ];
  const el = h('div.nudge-bar', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Opciones de Empujar', hidden: true }, mode, slider, force, ...chips);
  ui.layer.append(el);
  const sync = () => {
    el.hidden = tools.active?.id !== 'nudge';
    if (el.hidden) return;
    mode.setValue(option('mode', 'push')); slider.setValue(toSlider(size())); force.setValue(option('force', 0.8));
    chips.forEach((c) => c.sync());
  };
  for (const type of ['tool:change', 'style:change', 'prefs:change']) events.on(type, sync);
  return { el, sync };
}
