// Contenido de las filas Cuadrícula y Ajuste.
import { TYPES, vanishing } from './lattice.js';

const line = (d) => `<path d="${d}"/>`;
const ICONS = {
  'grid-dot': [6, 12, 18].flatMap((y) => [6, 12, 18].map((x) => `<circle cx="${x}" cy="${y}" r="1" fill="currentColor"/>`)).join(''),
  'grid-graph': line('M4 8.500h16M4 15.500h16M8.500 4v16M15.500 4v16'),
  'grid-lined': line('M4 6h16M4 12h16M4 18h16'),
  'grid-isometric': line('M12 3.500v17M4.500 7.800l15 8.600M19.500 7.800l-15 8.600M4.500 7.800v8.600M19.500 7.800v8.600'),
  'grid-triangle': line('M3.500 19h17L12 4.500zM7.700 11.800h8.600L12 19z'),
  'grid-persp1': line('M3.500 12h17M12 12L5 4.500M12 12l7-7.500M12 12l-7 7.500M12 12l7 7.500') + '<circle cx="12" cy="12" r="1.600" fill="currentColor"/>',
  'grid-persp2': line('M3.500 9h17M3.500 9L12 19l8.500-10M3.500 9L12 13.500 20.500 9M12 13.500V19'),
  'grid-persp3': line('M4 5.500h16M4 5.500L12 20l8-14.500M4 5.500l10.700 9.600M20 5.500L9.300 15.100M12 20V9.500'),
  'grid-handles': '<circle cx="8" cy="16" r="3"/><circle cx="18" cy="6" r="2"/>' + line('M10.300 13.700l6.200-6.200M8 21v-2M3 16h2'),
};

export function installIcons(ui) { for (const [k, v] of Object.entries(ICONS)) ui.registerIcon(k, v); }

/** Los dos papeles más usados quedan a la vista aunque estén cerradas las opciones. */
export function gridShortcuts({ h, icon }, cfg, toggle) {
  const button = (type, label) => h('button.chip', { type: 'button', onclick: () => toggle(type) }, icon(`grid-${type}`, 20), label);
  const dots = button('dot', 'Hoja punteada'), graph = button('graph', 'Cuadros');
  return {
    el: h('div.grid-quick', { role: 'group', 'aria-label': 'Tipo de hoja' }, dots, graph),
    sync() {
      const { on, type } = cfg();
      dots.setAttribute('aria-pressed', String(on && type === 'dot'));
      graph.setAttribute('aria-pressed', String(on && type === 'graph'));
    },
  };
}

/** api: { cfg(), draft(patch), save(patch), editing(), edit(bool), centre(), artboard(), format, parse, pickColor(ancla, cfg, cb) } */
export function gridOptions(ui, api) {
  const { h, icon } = ui, cfg = api.cfg(), fuga = vanishing(cfg.type);
  const slider = (label, key, min, max, step, format, parse) => ui.slider({
    label, min, max, step, value: cfg[key], format, parse, oninput: (v) => api.draft({ [key]: v }), onchange: (v) => api.save({ [key]: v }),
  });
  const plain = (v) => String(Math.round(v * 100) / 100), num = (t) => parseFloat(t);
  const types = h('div.grid-types', { role: 'radiogroup', 'aria-label': 'Tipo de cuadrícula' }, TYPES.map(([id, name]) =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === cfg.type), title: name, 'aria-label': name, onclick: () => api.type(id) }, icon(`grid-${id}`, 24))));
  const spacing = () => ui.slider({
    label: 'Separación', min: 2, max: 11, step: 0.02, value: Math.log2(cfg.spacing),
    format: (v) => api.format(2 ** v), parse: (t) => Math.log2(api.parse(t)),
    oninput: (v) => api.draft({ spacing: round(2 ** v) }), onchange: (v) => api.save({ spacing: round(2 ** v) }),
  });
  const board = api.artboard();
  return h('div.precision-stack', {},
    types,
    h('p.muted.grid-name', {}, TYPES.find(([id]) => id === cfg.type)[1]),
    fuga ? slider('Líneas por punto de fuga', 'density', 6, 90, 1, plain, num)
      : [spacing(), slider('Divisiones', 'divisions', 1, 12, 1, plain, num)],
    slider(cfg.type === 'dot' ? 'Tamaño del punto' : 'Grosor', 'weight', 0.5, 5, 0.25, (v) => `${plain(v)} px`, num),
    slider('Opacidad', 'opacity', 0.05, 1, 0.01),
    slider('Ángulo', 'angle', -180, 180, 1, (v) => `${plain(v)}°`, num),
    h('div.precision-line', {}, h('span.grow', {}, 'Color'),
      h('button.chip', { type: 'button', 'aria-pressed': String(!cfg.color), onclick: () => api.save({ color: null }, true) }, 'Automático'),
      h('button.grid-swatch', { type: 'button', title: 'Elegir color', 'aria-label': 'Elegir color de la cuadrícula', 'aria-pressed': String(!!cfg.color), onclick: (e) => api.pickColor(e.currentTarget) },
        h('i', { style: { background: cfg.color ?? api.ink() } }))),
    board && ui.toggleRow('Solo en la mesa de trabajo', cfg.confine, (v) => api.save({ confine: v })),
    h('div.precision-actions', {},
      h('button.chip.wide', { type: 'button', 'aria-pressed': String(api.editing()), onclick: () => api.edit(!api.editing()) }, icon('grid-handles', 18), 'Editar en el lienzo'),
      h('button.chip.wide', { type: 'button', onclick: () => api.centre() }, 'Centrar aquí')));
}
const round = (v) => Math.round(v * 100) / 100;

export function snapOptions(ui, api) {
  const { h } = ui, s = api.cfg().snap;
  const row = (key, label, hint) => ui.toggleRow(label, s[key], (v) => api.saveSnap({ [key]: v }), hint);
  return h('div.precision-stack', {},
    api.cfg().type === 'dot' ? row('grid', 'Ajustar a los puntos', 'Une los puntos en recta o en diagonal')
      : row('grid', 'Ajustar a la cuadrícula', 'El trazo corre por las líneas y los cruces'),
    row('align', 'Alinear', 'Solo las direcciones de la cuadrícula'),
    row('keyPoints', 'Puntos clave', 'Extremos, esquinas y centros cercanos'),
    h('hr'),
    row('turns', 'Permitir giros', 'Apagado: una sola recta por trazo'),
    row('traceback', 'Acortar al retroceder'),
    row('autocomplete', 'Unir extremos', 'Cierra con el punto clave más próximo'),
    row('activeLayerOnly', 'Solo la capa activa'));
}
