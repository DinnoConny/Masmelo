// Medidas: unidades, escala, cotas de la selección, regla y etiquetas fijas.

import { newLayer } from '../../core/doc.js';
import * as U from './units.js';
import { measureStroke, measureItem, turnBetween } from './geometry.js';
import { createLabelKind } from './label.js';
import { createTags } from './tags.js';
import { createRuler } from './ruler.js';
import { createOptions } from './options.js';

const LABEL_PX = 14;          // alto en pantalla con el que nace una etiqueta

export function install(app) {
  const { doc, ui, events, kinds, selection, commands, tools, view, prefs, hooks } = app;
  const units = () => U.withDefaults(doc.settings.units);
  const setUnits = (patch, { undo = false } = {}) =>
    doc.commit('Medidas', (tx) => tx.settings({ units: { ...units(), ...patch } }), { undo, merge: undo ? 'units' : null });
  const text = (measure, value) => (measure === 'area' ? U.formatArea(value, units()) : U.format(value, units()));
  const parse = (measure, value, near) => (measure === 'area' ? U.parseArea(value, units(), near) : U.parse(value, units(), near));

  ui.registerIcon('measure', '<path d="M3.500 8.500v7M20.500 8.500v7M6.500 12h11M9 9.500L6.500 12 9 14.500M15 9.500l2.500 2.500-2.500 2.500"/>');
  ui.registerIcon('ruler', '<rect x="1.800" y="8" width="20.400" height="8" rx="2" transform="rotate(-45 12 12)"/><path d="M8.300 12.900l1.700 1.700M11 10.200l2.400 2.400M13.700 7.500l1.700 1.700"/>');
  ui.registerIcon('calibrate', '<path d="M4 6v12M20 6v12M4 12h16"/><circle cx="12" cy="12" r="2.600"/>');
  kinds.register('label', createLabelKind(app, { text }));

  // ── Etiquetas ────────────────────────────────────────────────────────────
  /** Capa «Medidas», visible y sin bloquear; se crea si falta. */
  function labelLayer(tx) {
    const found = doc.layers.find((l) => l.auto === 'measure' && !l.locked);
    if (!found) { const l = newLayer({ name: 'Medidas', auto: 'measure' }); tx.layers([...doc.layers, l]); return l.id; }
    if (!found.visible) tx.layers(doc.layers.map((l) => (l === found ? { ...l, visible: true } : l)));
    return found.id;
  }
  const sameTargets = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
  function findFixed(ids, measure) {
    for (const l of doc.layers) for (const it of doc.list(l.id)) if (it.type === 'label' && it.measure === measure && it.targets && sameTargets(it.targets, ids)) return it;
    return null;
  }
  const style = () => ({ type: 'label', size: LABEL_PX / view.zoom, arrows: prefs.get('measure.arrows', true), color: null, opacity: 1 });
  function fix(tag) {
    if (tag.fixed) { doc.commit('Soltar medida', (tx) => tx.del(tag.fixed.id)); return; }
    const { measure, edge, along, out, angle } = tag;
    doc.commit('Fijar medida', (tx) => tx.put({ ...style(), layer: labelLayer(tx), targets: tag.ids, measure, edge, along, out, angle }));
  }
  const fixSegment = ({ a, b }) =>
    doc.commit('Fijar medida', (tx) => tx.put({ ...style(), arrows: true, layer: labelLayer(tx), targets: null, measure: 'length', a, b }));

  // Una etiqueta ligada no cambia cuando cambia su elemento, pero sí su caja, que el núcleo guarda por
  // objeto: se recrea con doc.refresh. Si el elemento giró, la caja gira, y eso sí cambia la etiqueta.
  let stale = new Map(), known = doc.settings.units;
  // Se guarda como un cambio propio, pero sin paso de deshacer: acompaña al del elemento.
  const follow = (puts) => doc.commit('Ajustar medida', (tx) => puts.forEach((it) => tx.put(it)), { undo: false });
  function refreshLabels() {
    const labels = [...stale].filter(([id]) => doc.get(id)?.type === 'label');
    stale = new Map();
    const puts = labels.filter(([, turn]) => turn).map(([id, turn]) => { const it = doc.get(id); return { ...it, angle: (it.angle ?? 0) + turn }; });
    doc.refresh(labels.filter(([, turn]) => !turn).map(([id]) => id));
    if (puts.length) follow(puts);
  }
  const sameShape = (a, b) => a.type === b.type && a.points?.length === b.points?.length && a.w === b.w && a.text === b.text;
  /** Al duplicar un elemento con su etiqueta, la copia de la etiqueta pasa a medir la copia. */
  function relink({ puts, removed }) {
    const old = new Set(removed.map((it) => it.id)), fresh = puts.filter((it) => !old.has(it.id));
    const copies = fresh.filter((it) => it.type !== 'label');
    if (!copies.length) return;
    const next = [];
    for (const label of fresh) {
      if (label.type !== 'label' || !label.targets || label.targets.some((id) => fresh.some((it) => it.id === id))) continue;
      const used = new Set();
      const targets = label.targets.map((id) => {
        const src = doc.get(id), twin = src && copies.find((it) => !used.has(it.id) && sameShape(it, src));
        if (twin) used.add(twin.id);
        return twin?.id;
      });
      if (targets.every(Boolean)) next.push({ ...label, targets });
    }
    if (next.length) queueMicrotask(() => follow(next.filter((it) => doc.get(it.id))));
  }
  events.on('doc:change', (change) => {
    const moved = new Set([...change.dels, ...change.puts.filter((it) => it.type !== 'label').map((it) => it.id)]);
    const all = known !== doc.settings.units;
    known = doc.settings.units;
    if (!moved.size && !all) return;
    if (change.origin === 'local') relink(change);
    const before = stale.size, mine = change.origin !== 'remote';   // en los demás dispositivos la etiqueta ya llega girada
    for (const it of doc.all()) if (it.type === 'label' && (all || it.targets?.some((id) => moved.has(id)))) {
      const id = it.targets?.[0], was = mine && id && change.removed.find((o) => o.id === id), now = was && change.puts.find((o) => o.id === id);
      stale.set(it.id, (stale.get(it.id) ?? 0) + (now ? turnBetween(was, now) : 0));
    }
    if (stale.size && !before) queueMicrotask(refreshLabels);
  });
  events.on('doc:load', () => { known = doc.settings.units; stale = new Map(); });

  let sync = () => {}, refresh = sync;      // fila del panel

  // ── Cotas, regla y escala ────────────────────────────────────────────────
  const tags = createTags(app, { units, text, parse, fix, findFixed });

  async function calibrateFrom(length) {
    const sample = U.isImperial(units().unit) ? '12\' 6"' : '4 m';
    const bare = { 'auto-metric': 'cm', 'auto-imperial': 'in' }[units().unit] ?? units().unit;
    for (let value = ''; ;) {
      value = await ui.prompt('¿Cuánto mide en la realidad?', value, { label: 'Fijar escala', hint: `Por ejemplo ${sample}. Un número solo se entiende en ${bare}.` });
      if (value == null) break;
      const scale = U.calibrate(length, value, units());
      if (!scale) { ui.toast('No entiendo esa medida', { error: true }); continue; }
      setUnits({ on: true, scale }, { undo: true });
      refresh();
      ui.toast(`Escala ${U.scaleText(scale)}`);
      break;
    }
    if (tools.active?.id === 'calibrate') app.style.sync();
  }
  function startCalibrate() {
    const items = selection.items(), line = items.length === 1 && measureItem(items[0], kinds).straight;
    if (line) return calibrateFrom(Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]));
    tools.activate('calibrate');
    ui.toast('Arrastra sobre una distancia que conozcas');
  }
  const startRuler = () => (tools.active?.id === 'ruler' ? app.style.sync() : tools.activate('ruler'));
  const ruler = createRuler(app, { text, fixSegment, calibrateFrom });
  const options = createOptions(app, { units, setUnits, startCalibrate, startRuler });

  hooks.strokeLabels.push((points, ctx) => {
    const u = units(), brush = ctx?.brush?.id ?? ctx?.brush ?? ctx?.style?.brush;
    if (!u.on || !u.showLive || String(brush).startsWith('mask')) return null;
    const m = measureStroke(points, { fill: brush === 'fill' });
    return brush === 'fill' ? (m.area > 0 ? text('area', m.area) : null) : m.length > 0 ? text('length', m.length) : null;
  });

  // ── Interfaz ─────────────────────────────────────────────────────────────
  const toggle = (on = !units().on) => setUnits({ on });
  commands.register({ id: 'measure.toggle', title: 'Mostrar u ocultar medidas', group: 'Medidas', keys: ['m'], run: () => toggle() });
  commands.register({ id: 'measure.ruler', title: 'Regla', group: 'Medidas', keys: ['shift+m'], run: startRuler });
  commands.register({ id: 'measure.calibrate', title: 'Fijar escala', group: 'Medidas', run: startCalibrate });

  const grid = app.features.grid;
  if (grid?.addRow) {
    const row = grid.addRow({ id: 'measure', order: 30, label: 'Medidas', get: () => units().on, set: toggle, options: () => options.build() });
    sync = () => row?.sync?.(); refresh = () => row?.refresh?.();
  } else {
    const row = ui.toggleRow('Medidas', units().on, toggle);
    const more = ui.iconButton('settings', 'Opciones de medidas', () => options.open(more));
    const panel = ui.panel({ id: 'measure', title: 'Medidas', at: { right: 12, bottom: 12 }, width: 230,
      content: ui.h('div.measure-line', {}, ui.h('div.grow', {}, row), more) });
    ui.bar('end', ui.iconButton('measure', 'Medidas', () => panel.toggle()), 11);
    sync = refresh = () => row.setValue(units().on);
  }
  let shown = doc.settings.units;
  events.on('doc:change', ({ origin }) => {
    if (doc.settings.units === shown) return;
    shown = doc.settings.units;
    if (origin === 'local') sync(); else refresh();
  });
  events.on('doc:load', () => { shown = doc.settings.units; refresh(); });

  return {
    format: (length) => U.format(length, units()),
    formatArea: (area) => U.formatArea(area, units()),
    parse: (value, near) => U.parse(value, units(), near),
    get units() { return units(); },
    setUnits, toggle, options: options.open, tags, ruler, startCalibrate,
  };
}
