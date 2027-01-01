// Tira de la paleta elegida: un toque y el color ya está puesto.

import { h, icon } from '../../core/ui.js';
import { luma } from './convert.js';

export function createStrip(app, store, { choosePalette, apply }) {
  const row = h('div.c-strip-row');
  const more = h('button.c-strip-more', { type: 'button', onclick: () => choosePalette(more) }, icon('down', 16));
  const el = h('div.c-strip', { 'data-ui': '', role: 'group' }, row, more);

  function render() {
    const p = store.active();
    const name = p ? `Paleta ${p.name}` : 'Paletas';
    el.setAttribute('aria-label', name); more.title = name; more.setAttribute('aria-label', `${name}. Cambiar de paleta`);
    row.replaceChildren(...(p?.colors ?? []).filter(Boolean).map((hex) =>
      h('button.c-chip', { type: 'button', title: hex, 'aria-label': `Color ${hex}`, style: { '--c': hex, '--on': luma(hex) > 0.5 ? '#1f1f1e' : '#fff' }, dataset: { hex },
        onclick: () => apply(hex) })));
    mark();
  }
  const mark = () => { const c = app.style.get().color; for (const b of row.children) b.classList.toggle('on', b.dataset.hex === c); };
  app.events.on('prefs:change', ({ key }) => { if (key === 'palettes' || key === 'palette' || key === '*') render(); });
  app.events.on('style:change', mark);
  render();
  return el;
}
