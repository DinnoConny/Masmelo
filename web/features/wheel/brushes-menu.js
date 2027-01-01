// Menú de pinceles y herramientas: muestras de verdad sobre fondo limpio, ordenadas en pocos grupos.

import { h, icon } from '../../core/ui.js';
import { glyphOf } from './glyphs.js';

/** Agrupa los pinceles por familia conservando el orden de registro. */
export function families(brushes) {
  const map = new Map();
  for (const b of brushes) {
    const id = b.family ?? b.id;
    if (!map.has(id)) map.set(id, { id, name: b.familyName ?? b.name, items: [] });
    map.get(id).items.push(b);
  }
  return [...map.values()];
}
/** Secciones del menú: la familia grande va sola, las pequeñas se juntan y las que borran van al final. */
export function sections(brushes) {
  const all = families(brushes), mask = all.filter((f) => f.items.every((b) => b.mask)), rest = all.filter((f) => !mask.includes(f));
  const big = rest.filter((f) => f.items.length > 2), small = rest.filter((f) => f.items.length <= 2);
  return [
    ...big.map((f) => ({ name: f.id === 'pen' ? 'Tinta' : f.name, items: f.items })),
    { name: big.length ? 'Lápiz y color' : 'Pinceles', items: small.flatMap((f) => f.items) },
    { name: 'Borrar', items: mask.flatMap((f) => f.items), mask: true },
  ].filter((x) => x.items.length);
}

/** slot: ranura que se va a cambiar. onPick({ tool, brush, defaults }). */
export function brushesMenu(app, sampler, slot, { width, light }, onPick) {
  const narrow = width < 560, cols = narrow ? 3 : 6, inner = width - 24, W = Math.floor(inner / cols) - 12, H = narrow ? 38 : 44;
  const jobs = [];
  const card = (b) => {
    const canvas = h('canvas.b-sample', { 'aria-hidden': 'true', style: { width: `${W}px`, height: `${H}px` } }), chip = h('span.b-chip', { class: b.mask ? 'mask' : '', style: { height: `${H}px` } }, icon(glyphOf(b.id) ?? b.icon ?? 'brush', 24));
    const d = b.defaults ?? {};
    jobs.push(() => { if (sampler.into(canvas, { brush: b.id, color: slot.color, opacity: d.opacity ?? 1, size: d.size ?? 4 }, { w: W, h: H, thick: b.mask ? 13 : undefined }, light)) chip.replaceChildren(canvas); });
    return h('button.b-card', { type: 'button', title: b.description ?? b.name, 'aria-pressed': String(slot.tool === 'brush' && slot.brush === b.id), dataset: { brush: b.id }, onclick: () => onPick({ tool: 'brush', brush: b.id, defaults: b.defaults }) },
      chip, h('span.b-name', {}, b.name));
  };
  const tool = (t) => h('button.b-tool', { type: 'button', title: t.description ?? t.name, 'aria-pressed': String(slot.tool === t.id), dataset: { tool: t.id }, onclick: () => onPick({ tool: t.id, brush: null, defaults: t.defaults }) },
    icon(glyphOf(t.id) ?? t.icon ?? 'dot', 23), h('span.b-name', {}, t.name));
  const section = (name, span, children, cls = '') => h('section.b-section', { role: 'group', 'aria-label': name, class: cls, style: { gridColumn: `span ${Math.min(span, cols)}`, '--n': Math.min(span, cols) } },
    h('h3', { 'aria-hidden': 'true' }, name), h('div.b-items', {}, children));

  const tools = app.tools.list().filter((t) => t.menu && t.id !== 'brush'), groups = sections(app.brushes.list());
  const tiles = groups.map((g) => section(g.name, g.mask && !narrow ? g.items.length : cols, g.items.map(card), g.mask ? 'masks' : ''));
  const side = groups.at(-1)?.mask && !narrow ? groups.at(-1).items.length : 0;
  if (tools.length) tiles.push(section('Herramientas', side && side < cols ? cols - side : cols, tools.map(tool), 'tools'));
  // Las muestras van por tandas: el menú aparece al momento.
  const next = () => { const t0 = performance.now(); while (jobs.length && performance.now() - t0 < 8) jobs.shift()(); if (jobs.length) requestAnimationFrame(next); };
  next();
  return h('div.b-grid', { class: narrow ? 'narrow' : '', role: 'group', 'aria-label': 'Pinceles y herramientas', style: { width: `${inner}px`, '--cols': cols } }, tiles);
}
