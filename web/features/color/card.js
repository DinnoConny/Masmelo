// Tarjeta de la estrella: hexadecimal, recientes y paletas. Se abre a petición, nunca está fija.

import { h, icon } from '../../core/ui.js';
import { clamp } from '../../core/util.js';
import { parseColor, colorName } from './convert.js';
import { press } from './press.js';
import * as ops from './palettes.js';

/** Campo de texto que se confirma con Intro o al salir y se deshace con Esc. */
function textField(cls, props, { read, write }) {
  const el = h(`input.${cls}`, { type: 'text', spellcheck: false, autocomplete: 'off', ...props });
  el.addEventListener('focus', () => el.select());
  el.addEventListener('change', () => write(el.value));
  el.addEventListener('blur', () => { el.value = read(); });
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') el.value = read();
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); el.blur(); }
  });
  el.value = read();
  return Object.assign(el, { refresh() { if (document.activeElement !== el) el.value = read(); } });
}

/**
 * api: { hex(), alpha(), choose(hex), setAlpha(v), commit(), changed() tras tocar las paletas, toast }
 * before: color que había al abrir. opacity: añade su control (cuando no lo lleva ya la rueda).
 */
export function createCard(api, store, { before, opacity }) {
  const hex = textField('cw-hex', { maxLength: 24, 'aria-label': 'Color en hexadecimal' }, { read: api.hex, write: (t) => { const c = parseColor(t); if (c) api.choose(c); } });
  let range = null, amount = null, fade = null;
  if (opacity) {
    range = h('input.cw-range', { type: 'range', min: 0, max: 100, step: 1, 'aria-label': 'Opacidad', oninput: () => api.setAlpha(range.value / 100), onchange: () => api.commit() });
    amount = textField('cw-amount', { inputMode: 'numeric', 'aria-label': 'Opacidad, valor' }, {
      read: () => `${Math.round(api.alpha() * 100)} %`,
      write: (t) => { const v = parseFloat(t.replace(',', '.')); if (Number.isFinite(v)) { api.setAlpha(clamp(v, 0, 100) / 100); api.commit(); } },
    });
    fade = h('div.cw-fade', {}, range, amount);
  }
  const swatch = h('i.cw-swatch'), recents = h('div.cw-dots', { role: 'group', 'aria-label': 'Recientes' }), list = h('div.cw-pals');
  const add = h('button.cw-new', { type: 'button', onclick: () => create([api.hex()]) }, icon('plus', 16), 'Nueva');
  const el = h('div.cw-card', { role: 'group', 'aria-label': 'Recientes y paletas' },
    h('div.cw-row', {}, swatch, hex, fade), h('small', {}, 'Recientes'), recents, h('div.cw-row', {}, h('small.grow', {}, 'Paletas'), add), list);
  el.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); });

  const dot = (c, props, on) => press(h('button.cw-dot', { type: 'button', ...props, style: c ? { '--c': c } : {} }), on);
  const save = (next) => { store.setPalettes(next); render(); api.changed(); };
  function create(colors) { const id = store.newId(), all = store.palettes(); store.setActive(id); save(ops.add(all, id, `Paleta ${all.length + 1}`, colors, 0)); el.scrollTop = 0; }
  const undoable = (text, old, id) => api.toast(text, { ms: 5000, action: 'Deshacer', run: () => { store.setPalettes(old); store.setActive(id); render(); api.changed(); } });
  function put(p, i, c) {
    const old = store.palettes(), was = old.find((x) => x.id === p.id)?.colors[i], id = store.active()?.id;
    save(ops.setColor(old, p.id, i, c));
    if (was && was !== c) undoable(c ? `Color cambiado en «${p.name}»` : `Color quitado de «${p.name}»`, old, id);
  }
  const slotAt = (e) => document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.matches?.('.cw-dot[data-pal]') && el.contains(n)) ?? null;

  /** Arrastrar un color: a otro hueco se mueve; fuera de la tarjeta se quita de su paleta. */
  const carrying = (c, from) => {
    let ghost = null, over = null;
    const aim = (n) => { over?.classList.remove('drop'); over = n; over?.classList.add('drop'); };
    return {
      start: () => { ghost = h('i.cw-ghost', { style: { '--c': c } }); el.parentElement.append(ghost); },
      move: (e) => { ghost.style.left = `${e.clientX}px`; ghost.style.top = `${e.clientY - (e.pointerType === 'mouse' ? 0 : 28)}px`; aim(slotAt(e)); },
      end: (e, cancelled) => {
        const to = over; ghost.remove(); aim(null);
        if (cancelled) return;
        const target = to && store.palettes().find((p) => p.id === to.dataset.pal);
        if (target && from) save(ops.moveColor(store.palettes(), { id: from.p.id, i: from.i }, { id: target.id, i: +to.dataset.i }));
        else if (target) put(target, +to.dataset.i, c);
        else if (from && !el.contains(document.elementFromPoint(e.clientX, e.clientY))) put(from.p, from.i, null);
      },
    };
  };
  function section(p, at) {
    const on = store.active()?.id === p.id, name = textField('cw-name', { maxLength: 40, 'aria-label': 'Nombre de la paleta' }, { read: () => store.palettes().find((x) => x.id === p.id)?.name ?? '', write: (t) => save(ops.rename(store.palettes(), p.id, t)) });
    const act = (ic, title, run, props) => h('button.cw-btn', { type: 'button', title, 'aria-label': `${title}: ${p.name}`, onclick: run, ...props }, icon(ic, 16));
    return h('section', { class: on ? 'on' : '', 'aria-label': p.name },
      h('div.cw-row', {}, name,
        at > 0 && act('color-up', 'Subir', () => save(ops.movePalette(store.palettes(), p.id, at - 1))),
        act('trash', 'Eliminar', () => { const old = store.palettes(), id = store.active()?.id; save(ops.remove(old, p.id)); undoable(`Paleta «${p.name}» eliminada`, old, id); }),
        act('color-star', 'Usar como favorita', () => { store.setActive(p.id); render(); api.changed(); }, { 'aria-pressed': String(on) })),
      h('div.cw-dots', {}, p.colors.map((c, i) => dot(c, { class: c ? '' : 'empty', dataset: { pal: p.id, i, hex: c ?? '' }, title: c ? `${c} · mantén pulsado para poner el actual` : 'Guardar aquí el color actual', 'aria-label': c ? colorName(c) : 'Hueco vacío: guardar el color actual' },
        { tap: () => (c ? api.choose(c) : put(p, i, api.hex())), hold: () => put(p, i, api.hex()), ...(c && carrying(c, { p, i })) }))));
  }
  function paint() {
    const c = api.hex();
    swatch.style.setProperty('--c', c); hex.refresh();
    for (const d of el.querySelectorAll('.cw-dot')) d.classList.toggle('on', d.dataset.hex === c);
    if (fade) { fade.style.setProperty('--c', c); range.value = Math.round(api.alpha() * 100); amount.refresh(); }
  }
  function render() {
    recents.replaceChildren(...[before, ...store.recents().filter((c) => c !== before)].slice(0, 8).map((c, i) =>
      dot(c, { title: i ? c : `${c} · el de antes`, 'aria-label': `${colorName(c)}${i ? '' : ', el de antes'}`, dataset: { hex: c } }, { tap: () => api.choose(c), ...carrying(c, null) })));
    list.replaceChildren(...store.palettes().map(section));
    paint();
  }
  render();
  return { el, paint, render, create, typed: () => (document.activeElement === hex ? parseColor(hex.value) : null) };
}
