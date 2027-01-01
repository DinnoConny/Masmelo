// Barra acoplada a un borde (modo barra) y barra mínima en una esquina (modo compacto). Mismas piezas y mismo lenguaje que la rueda.

import { h, icon as iconEl } from '../../core/ui.js';
import { barLines, cellWidth, TOP, EDGE } from './geometry.js';
import { put } from './ring.js';

const CELL = 46, INK = { w: 42, h: 24 };
const PROPS = ['size', 'opacity', 'smoothing'];

export function createDock(compact, sampler) {
  const parts = compact
    ? ['current', 'size', 'color', 'undo', 'redo']
    : [...Array.from({ length: 8 }, (_, i) => `slot:${i}`), ...PROPS, 'color', 'undo', 'redo'];
  const cells = new Map(parts.map((id) => {
    const isProp = PROPS.includes(id), isSlot = id === 'current' || id.startsWith('slot');
    const extra = isProp ? [h('span.d-value')] : isSlot ? [h('canvas.d-ink', { hidden: true }), h('span.d-number')] : id === 'color' ? [h('i.d-color')] : [];
    return [id, h('div.d-cell', { dataset: { part: id }, role: isProp ? 'slider' : 'button', tabindex: -1, class: isProp ? 'prop' : isSlot ? 'slot' : '' }, h('span.d-icon'), extra)];
  }));
  const el = h('div.wheel-dock', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Barra de herramientas', class: compact ? 'compact' : '' }, [...cells.values()]);
  const show = (cell, name, size, line = 1.5) => {
    if (cell.dataset.icon === name) return;
    cell.dataset.icon = name;
    const svg = iconEl(name, size); svg.style.setProperty('--line', (line * 24 / size).toFixed(2));
    cell.firstChild.replaceChildren(svg);
  };
  show(cells.get('undo'), 'w-undo', 22); show(cells.get('redo'), 'w-redo', 22);

  /** Coloca la barra y devuelve su caja. */
  function place({ edge, along }, w, h2) {
    const upright = edge === 'left' || edge === 'right';
    const { lines, per } = barLines(parts.length, (upright ? h2 - TOP - EDGE : w - 2 * EDGE) - 8, CELL);
    const long = per * CELL + 8, short = lines * CELL + 8;
    el.style.gridTemplate = upright ? `repeat(${per}, ${CELL}px) / repeat(${lines}, ${CELL}px)` : `repeat(${lines}, ${CELL}px) / repeat(${per}, ${CELL}px)`;
    el.style.gridAutoFlow = upright ? 'column' : 'row';
    const slide = (lo, hi) => Math.max(lo, Math.min(hi - long, lo + along * (hi - lo) - long / 2));
    const x = Math.round(edge === 'left' ? EDGE : edge === 'right' ? w - EDGE - short : slide(EDGE, w - EDGE));
    const y = Math.round(edge === 'top' ? TOP : edge === 'bottom' ? h2 - EDGE - short : slide(TOP, h2 - EDGE));
    el.dataset.edge = edge; el.style.transform = `translate(${x}px, ${y}px)`;
    return { edge, x, y, width: upright ? short : long, height: upright ? long : short };
  }

  const painted = new Map();
  function update(st) {
    const slot = (cell, t, on) => {
      const canvas = cell.querySelector('.d-ink'), seen = on ? { ...t, color: t.contrast, opacity: Math.max(0.75, t.opacity ?? 1) } : t;
      const light = on ? t.contrast !== '#ffffff' : st.light, key = t.ink ? [t.brush, seen.color, seen.opacity, t.size, light].join() : '';
      put(cell, 'aria-label', t.label); put(cell, 'aria-pressed', on); cell.classList.toggle('on', on); cell.title = t.name;
      cell.style.background = on ? t.fill : ''; cell.style.color = on ? t.contrast : ''; cell.classList.toggle('faint', !!on && !!t.faint);
      cell.querySelector('.d-number').textContent = t.number ?? ''; canvas.hidden = !t.ink; cell.firstChild.hidden = !!t.ink;
      if (!t.ink) show(cell, t.icon, 25);
      else if (painted.get(cell) !== key) { painted.set(cell, key); sampler.into(canvas, seen, { ...INK, thick: Math.min(8, cellWidth(t.size)) }, light); }
    };
    if (compact) slot(cells.get('current'), st.guest ? { ...st.guest, label: st.guest.name, uses: {}, fill: 'transparent', contrast: 'inherit' } : st.slots[st.index], true);
    else st.slots.forEach((t, i) => slot(cells.get(`slot:${i}`), t, i === st.index && !st.guest));
    for (const id of PROPS) {
      const cell = cells.get(id), p = st.props[id];
      if (!cell) continue;
      show(cell, p.icon, 17, 1.4);
      cell.querySelector('.d-value').textContent = p.enabled ? p.short : '';
      for (const [k, v] of [['label', p.label], ['valuetext', p.text], ['valuenow', Math.round(p.t * 100)], ['valuemin', 0], ['valuemax', 100], ['disabled', !p.enabled]]) put(cell, `aria-${k}`, v);
    }
    const color = cells.get('color'), sw = color.querySelector('.d-color');
    sw.style.setProperty('--c', st.color); sw.classList.toggle('faint', st.faint);
    put(color, 'aria-label', st.colorLabel); color.classList.toggle('off', !st.colorUsed);
    color.classList.toggle('guest', !!st.guest && !compact); if (st.guest) show(color, st.guest.icon, 23);
    for (const id of ['undo', 'redo']) { put(cells.get(id), 'aria-label', st.titles[id]); put(cells.get(id), 'aria-disabled', !(id === 'undo' ? st.canUndo : st.canRedo)); }
  }
  return { el, place, update, parts: () => parts };
}
