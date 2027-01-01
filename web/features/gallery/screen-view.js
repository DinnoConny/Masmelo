// Piezas de la galería: dibujos, carpetas y barra lateral. Los nombres siempre entran como texto.

import { HOME_NAME, formatDate, formatFull, plural } from './screen-model.js';

export const SCREEN_ICONS = {
  'gs-side': '<rect x="3.5" y="4.5" width="17" height="15" rx="3.500"/><path d="M9.500 4.500v15"/>',
  'gs-sort': '<path d="M7.500 5v14M4 15.500L7.500 19l3.500-3.500M14 7h6.500M14 12h4.500M14 17h2.500"/>',
  'gs-select': '<rect x="4" y="4" width="16" height="16" rx="5"/><path d="M8.500 12.300l2.500 2.500 4.700-5.300"/>',
  'gs-folder-plus': '<path d="M3.500 7.500a2 2 0 012-2h4l2 2.500h7a2 2 0 012 2v7.500a2 2 0 01-2 2h-13a2 2 0 01-2-2z"/><path d="M12 11v5M9.500 13.500h5"/>',
  'gs-move': '<path d="M20.500 11v-1a2 2 0 00-2-2h-7l-2-2.500h-4a2 2 0 00-2 2v10a2 2 0 002 2H11"/><path d="M14 16.500h7M18.300 13.700l2.800 2.800-2.800 2.800"/>',
  'gs-history': '<path d="M4.500 12a7.500 7.500 0 107.500-7.500A7.600 7.600 0 006 7.500L4.500 9"/><path d="M4.500 4.800V9h4.200M12 8v4.300l2.800 1.700"/>',
  'gs-restore': '<path d="M5 9.500h9.500a4.700 4.700 0 010 9.500H9"/><path d="M8.500 6L5 9.500 8.500 13"/>',
  'gs-backup': '<rect x="4" y="4.500" width="16" height="4.500" rx="1.800"/><path d="M5.500 9v8a2.500 2.500 0 002.500 2.500h8a2.500 2.500 0 002.500-2.500V9M12 11.500v5M9.800 14.500l2.200 2.200 2.200-2.200"/>',
  'gs-open': '<path d="M9.500 4.500H7A2.500 2.500 0 004.500 7v10A2.500 2.500 0 007 19.500h10a2.500 2.500 0 002.500-2.500v-2.500M13.500 4.500h6v6M19.500 4.500L11 13"/>',
  'gs-sketch': '<path d="M3.500 16.500c2.500-7 5-10.500 6.500-9.500 2 1.400-3.500 9-1.500 10 1.800.9 4-6.500 6-6 1.600.400-.8 4.500.7 5 1.300.400 2.800-1.500 5.300-2.500"/>',
};

const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

export function createTile(ui) {
  const { h, icon } = ui;
  const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', draggable: false });
  const name = h('span.gs-name'), date = h('span.gs-date'), lead = h('span.gs-lead', { hidden: true }, 'Continuar');
  const open = h('button.gs-open', { type: 'button', tabIndex: -1 });
  const check = h('button.gs-check', { type: 'button', tabIndex: -1 }, icon('check', 16));
  const more = h('button.gs-more', { type: 'button', tabIndex: -1 }, icon('more', 20));
  const thumb = h('div.gs-thumb', {}, img);
  const el = h('article.gs-tile', { role: 'listitem' }, open, thumb, h('div.gs-cap', {}, h('div.grow', {}, lead, name, date), more), check);
  img.addEventListener('load', () => thumb.classList.add('ready'));
  img.addEventListener('error', () => thumb.classList.remove('ready'));
  let src = null;
  return {
    el, open, thumb, img,
    /** where: nombre de su carpeta, si no se está viendo esa carpeta. */
    update(item, { selected, selecting, hero, by, where }) {
      el.dataset.id = item.id; open.dataset.key = `d:${item.id}`;
      el.classList.toggle('hero', hero); el.classList.toggle('sel', selected);
      const when = by === 'created' ? item.createdAt : item.updatedAt;
      setText(name, item.name || 'Sin título');
      setText(date, item.trashed && Number.isFinite(item.trashed) ? `Eliminado: ${formatDate(item.trashed).toLowerCase()}` : [formatDate(when), where].filter(Boolean).join(' · '));
      date.title = when ? formatFull(when) : '';
      lead.hidden = !hero;
      thumb.style.background = item.paper ?? '';
      open.setAttribute('aria-label', `${hero ? 'Continuar: ' : ''}${item.name || 'Sin título'}, ${date.textContent}`);
      if (selecting) open.setAttribute('aria-pressed', String(selected)); else open.removeAttribute('aria-pressed');
      check.setAttribute('aria-label', `Seleccionar ${item.name}`); check.setAttribute('aria-pressed', String(selected));
      more.setAttribute('aria-label', `Más acciones de ${item.name}`); more.title = 'Más acciones';
      if (item.thumb !== src) {
        src = item.thumb;
        if (src) img.src = src; else { img.removeAttribute('src'); thumb.classList.remove('ready'); }
      }
    },
  };
}

/** Primera casilla: una hoja en blanco. */
export function createNewTile(ui) {
  const { h, icon } = ui;
  const thumb = h('div.gs-thumb', {}, icon('plus', 34));
  const el = h('article.gs-tile.gs-blank', { role: 'listitem' }, h('button.gs-open', { type: 'button', tabIndex: -1, dataset: { key: 'n:' }, 'aria-label': 'Nuevo dibujo' }), thumb, h('div.gs-cap', {}, h('div.grow', {}, h('span.gs-name', {}, 'Nuevo dibujo'))));
  return { el, thumb };
}

/** Carpeta con lo más reciente de dentro. */
export function folderCard(ui, folder, { items, subfolders }) {
  const { h, icon } = ui;
  const inside = items.slice(0, 4);
  const count = [items.length || !subfolders ? plural(items.length, 'dibujo') : '', subfolders ? plural(subfolders, 'carpeta') : ''].filter(Boolean).join(' · ');
  return h('article.gs-folder', { role: 'listitem', dataset: { folder: folder.id, drop: folder.id } },
    h('button.gs-open', { type: 'button', tabIndex: -1, dataset: { key: `f:${folder.id}` }, 'aria-label': `Carpeta ${folder.name}, ${count}` }),
    h('div.gs-collage', {}, [0, 1, 2, 3].map((n) => h('span', { style: { background: inside[n]?.paper ?? '' }, class: inside[n] ? 'paper' : '' }, inside[n]?.thumb && h('img', { src: inside[n].thumb, alt: '', loading: 'lazy', decoding: 'async', draggable: false })))),
    h('div.gs-cap', {}, icon('folder', 20), h('div.grow', {}, h('span.gs-name', {}, folder.name), h('span.gs-date', {}, count)),
      h('button.gs-more', { type: 'button', tabIndex: -1, title: 'Más acciones', 'aria-label': `Más acciones de la carpeta ${folder.name}` }, icon('more', 20))));
}

/** Barra lateral. tree de folderTree; counts: Map id → dibujos. */
export function sidebar(ui, { tree, counts, total, trashed, place, expanded, go, toggle, newFolder, backup, importFile }) {
  const { h, icon, iconButton } = ui;
  const row = ({ key, ic, label, count, on, depth = 0, drop, folder, twist, run }) => h('div.gs-row', { class: on ? 'on' : '', style: { '--depth': depth }, dataset: { ...(drop && { drop }), ...(folder && { folder }) } },
    twist ?? null,
    h('button.gs-row-open', { type: 'button', 'aria-current': on ? 'page' : null, dataset: { side: key }, onclick: run }, icon(ic, 20), h('span.gs-row-name', {}, label), count != null && h('span.gs-count', {}, String(count))));
  const branch = (nodes, depth) => nodes.flatMap(({ folder: f, children }) => {
    const isOpen = expanded.has(f.id);
    const twist = children.length ? h('button.gs-twist', { type: 'button', class: isOpen ? 'open' : '', 'aria-expanded': String(isOpen), 'aria-label': `${isOpen ? 'Contraer' : 'Desplegar'} ${f.name}`, dataset: { side: `t:${f.id}` }, onclick: () => toggle(f.id) }, icon('forward', 16)) : h('span.gs-twist');
    return [row({ key: f.id, ic: 'folder', label: f.name, count: counts.get(f.id) || null, on: place.type === 'folder' && place.id === f.id, depth, drop: f.id, folder: f.id, twist, run: () => go({ type: 'folder', id: f.id }) }),
      ...(isOpen ? branch(children, depth + 1) : [])];
  });
  return [
    row({ key: 'all', ic: 'gallery', label: HOME_NAME, count: total, on: place.type === 'all', drop: 'root', run: () => go({ type: 'all' }) }),
    h('div.gs-side-head', {}, h('h2', {}, 'Carpetas'), h('span.grow'), iconButton('plus', 'Nueva carpeta', newFolder)),
    h('div.gs-tree', { 'data-scroll': '' }, tree.length ? branch(tree, 0) : h('p.gs-hint', {}, 'Crea carpetas para ordenar tus dibujos por proyecto.')),
    h('div.gs-side-foot', {},
      row({ key: 'trash', ic: 'trash', label: 'Eliminados recientemente', count: trashed || null, on: place.type === 'trash', drop: 'trash', run: () => go({ type: 'trash' }) }),
      row({ key: 'import', ic: 'import', label: 'Importar', run: importFile }),
      row({ key: 'backup', ic: 'gs-backup', label: 'Copia de seguridad', run: backup })),
  ];
}
