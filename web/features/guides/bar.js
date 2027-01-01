// Lectura junto a la guía: medidas que se pueden escribir, restricción y cerrar.
import { readings, LOCKS } from './model.js';

/** api: { guide(), set(id, valor), lock(), hide(), format(longitud), parse(texto, cerca) } */
export function createBar(ui, api) {
  const { h } = ui;
  const list = h('div.guides-values');
  const lock = ui.iconButton('unlock', 'Restricción', () => api.lock(), { 'aria-pressed': 'false' });
  const el = h('div.guides-bar', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Guía de forma', hidden: true },
    list, lock, ui.iconButton('close', 'Quitar la guía', () => api.hide()));
  ui.layer.append(el);
  let shown = '', chips = new Map(), editing = null;

  const show = (r) => (r.kind === 'length' ? api.format(r.value) : r.kind === 'angle' ? `${String(Math.round(r.value * 10) / 10).replace('.', ',')}°` : String(r.value));
  function read(r, text) {
    if (r.kind === 'length') return api.parse(text, r.value);
    return parseFloat(text.replace(',', '.').replace(/[^\d.+-]/g, ''));
  }
  function edit(r) {
    if (editing) return;
    const chip = chips.get(r.id), input = h('input.field', { type: 'text', inputMode: r.kind === 'length' ? 'text' : 'decimal', value: show(r), 'aria-label': r.label, autocomplete: 'off' });
    let done = false;
    const close = (save) => {
      if (done) return;
      const v = save ? read(r, input.value) : null;
      if (save && !Number.isFinite(v)) { input.setAttribute('aria-invalid', 'true'); input.select(); return; }
      done = true; editing = null; input.replaceWith(chip);
      if (save && input.value !== show(r)) api.set(r.id, v);
      sync();
    };
    editing = { cancel: () => close(false) };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') close(true);
      if (e.key === 'Escape') close(false);
    });
    input.addEventListener('blur', () => { if (Number.isFinite(read(r, input.value))) close(true); else close(false); });
    chip.replaceWith(input);
    input.focus(); input.select();
  }
  function build(items) {
    chips = new Map();
    list.replaceChildren(...items.map((r) => {
      const chip = h('button.guides-value', { type: 'button', title: `Escribir: ${r.label.toLowerCase()}`, onclick: () => edit(readings(api.guide()).find((q) => q.id === r.id)) },
        h('small', {}, r.label), h('span'));
      chips.set(r.id, chip);
      return chip;
    }));
  }
  function sync() {
    const g = api.guide();
    el.hidden = !g;
    if (!g) { editing?.cancel(); return; }
    const items = readings(g), key = g.type + items.map((r) => r.id + r.label);
    if (key !== shown && !editing) { shown = key; build(items); }
    for (const r of items) { const c = chips.get(r.id); if (c) c.lastChild.textContent = show(r); }
    lock.setAttribute('aria-pressed', String(g.lock));
    lock.title = LOCKS[g.type]; lock.setAttribute('aria-label', LOCKS[g.type]);
    lock.replaceChildren(ui.icon(g.lock ? 'lock' : 'unlock'));
  }
  /** Debajo de la guía; si no cabe, encima; si tampoco, abajo del todo. box en px de pantalla. */
  function place(box, view) {
    const w = el.offsetWidth, t = el.offsetHeight, gap = 28, x = box.x + box.w / 2 - w / 2;
    let y = box.y + box.h + gap;
    if (y + t > view.h - 8) y = box.y - t - gap;
    if (y < 60) y = view.h - t - 12;
    el.style.left = `${Math.round(Math.max(8, Math.min(view.w - w - 8, x)))}px`;
    el.style.top = `${Math.round(Math.min(view.h - t - 8, y))}px`;
  }
  return { el, sync, place, edit: (id) => edit(readings(api.guide()).find((r) => r.id === id)) };
}
