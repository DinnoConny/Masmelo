// Opciones de medida: unidad, escala, formato y lectura en vivo.

import { UNIT_NAMES, SCALE_PRESETS, isImperial, parseScale, scaleText } from './units.js';

const IMPERIAL_SCALES = { 4: '3" = 1\'', 12: '1" = 1\'', 24: '1/2" = 1\'', 48: '1/4" = 1\'', 96: '1/8" = 1\'', 192: '1/16" = 1\'' };
const GROUPS = [['Métrico', ['auto-metric', 'mm', 'cm', 'm', 'km']], ['Imperial', ['auto-imperial', 'in', 'ft', 'yd', 'mi']], ['Pantalla', ['px', 'pt']]];

/** Cambios que arrastra elegir unidad o formato, para que precisión y formato sigan teniendo sentido. */
export function patchFor(units, patch) {
  const next = { ...units, ...patch };
  if (!isImperial(next.unit)) next.format = 'decimal';
  if (next.format !== units.format) next.precision = next.format === 'fraction' ? 4 : 2;
  return next;
}

export function createOptions(app, { units, setUnits, startCalibrate, startRuler }) {
  const { ui, prefs } = app, { h } = ui;

  /** Opciones como elemento, para desplegarlas en el panel Precisión. */
  function build() {
    const body = h('div.measure-options', { role: 'group', 'aria-label': 'Opciones de medidas' });
    const change = (patch, opts) => { setUnits(patchFor(units(), patch), opts); paint(); };
    const row = (label, control) => h('div.measure-field', {}, h('span.muted', {}, label), control);

    function paint() {
      const u = units(), imperial = isImperial(u.unit), fraction = u.format === 'fraction' && imperial;
      const n = u.scale[1] / u.scale[0], presets = SCALE_PRESETS[imperial ? 'imperial' : 'metric'];
      const same = ([a, b]) => Math.abs(b / a - n) < 1e-9 * n;
      const custom = h('input.field', { type: 'text', value: scaleText(u.scale), 'aria-label': 'Escala a medida', autocomplete: 'off', enterkeyhint: 'done' });
      const applyCustom = () => {
        if (custom.value === scaleText(units().scale)) return;
        const s = parseScale(custom.value);
        if (s) change({ scale: s }, { undo: true }); else custom.setAttribute('aria-invalid', 'true');
      };
      custom.addEventListener('change', applyCustom);
      const top = body.scrollTop;
      body.replaceChildren(
        row('Unidad', h('select.field', { 'aria-label': 'Unidad', onchange: (e) => change({ unit: e.target.value }) },
          GROUPS.map(([label, list]) => h('optgroup', { label }, list.map((id) => h('option', { value: id, selected: id === u.unit }, UNIT_NAMES[id])))))),
        ...(imperial ? [row('Formato', ui.segmented('Formato', [['decimal', 'Decimal'], ['fraction', 'Fracción']], u.format, (format) => change({ format })))] : []),
        row('Precisión', ui.segmented('Precisión', fraction
          ? [[1, '1/2'], [2, '1/4'], [3, '1/8'], [4, '1/16'], [5, '1/32']]
          : [[0, '0'], [1, '0,1'], [2, '0,01'], [3, '0,001']], u.precision, (precision) => change({ precision }))),
        h('div.measure-field', {}, h('span.muted', {}, 'Escala del dibujo'),
          h('div.measure-chips', { class: imperial ? 'wide' : '', role: 'group', 'aria-label': 'Escalas' }, presets.map((s) =>
            h('button.measure-chip', { type: 'button', class: same(s) ? 'on' : '', 'aria-pressed': String(same(s)), onclick: () => change({ scale: s }, { undo: true }) },
              (imperial && IMPERIAL_SCALES[s[1]]) || scaleText(s)))),
          h('div.measure-line', {}, custom, h('button.btn', { type: 'button', onclick: () => { ui.closePopover(); startCalibrate(); } }, 'Fijar escala'))),
        h('hr'),
        ui.toggleRow('Medida mientras dibujas', u.showLive, (showLive) => change({ showLive })),
        row('Lado de la medida', ui.segmented('Lado de la medida', [['left', 'Izquierda'], ['right', 'Derecha']], u.showSide, (showSide) => change({ showSide }))),
        ui.toggleRow('Etiquetas con flechas', prefs.get('measure.arrows', true), (v) => prefs.set('measure.arrows', v)),
        h('button.menu-item', { type: 'button', onclick: () => { ui.closePopover(); startRuler(); } }, ui.icon('ruler', 18), h('span.grow', {}, 'Regla'), h('kbd', {}, 'Mayús M')),
        h('p.muted.measure-note', {}, 'Las etiquetas fijas solo se exportan con las medidas activas.'),
      );
      body.scrollTop = top;
    }
    paint();
    return body;
  }
  const open = (anchor) => ui.popover(anchor, build(), { side: 'left', className: 'measure-pop' });
  return { build, open };
}
