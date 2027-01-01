// Pantalla de la galería. El estado vive aquí; los cálculos en screen-model, las piezas en screen-view.
// No decide adónde se va: se lo pide a nav, que cambia la dirección y vuelve a llamar.

import { ALL, HOME_NAME, TRASH, inFolder, canNest, folderTree, groupItems, neighbour, pathOf, plural, rangeOf, sortItems, visible } from './screen-model.js';
import { SCREEN_ICONS, createNewTile, createTile, folderCard, sidebar } from './screen-view.js';
import { createDrag } from './screen-drag.js';
import { createTap } from './tap.js';
import { reduced } from './flight.js';
import { explain, folderDialog, moveDialog, versionsDialog } from './screen-dialogs.js';

const PREF = 'gallery:screen', NARROW = 1100;

/** nav: { open(id, casilla), create(carpeta, casilla), go(lugar), up() } */
export function createScreen(app, lib, nav) {
  const { ui, prefs, root } = app, { h, icon, iconButton } = ui;
  for (const [name, markup] of Object.entries(SCREEN_ICONS)) ui.registerIcon(name, markup);

  const saved = { by: 'updated', dir: 'desc', group: 'none', places: false, expanded: [], ...prefs.get(PREF, {}) };
  const expanded = new Set(saved.expanded);
  const savePrefs = (patch = {}) => prefs.set(PREF, Object.assign(saved, patch, { expanded: [...expanded] }));

  let isOpen = false, place = ALL, query = '', status = 'loading';
  let data = { items: [], folders: [] };
  let selecting = false, selected = new Set(), anchor = null, focusKey = null;
  let order = [], ticket = 0, stale = false, unsubscribe = null, drawer = false;
  const tiles = new Map(), blank = createNewTile(ui);

  // Estructura fija
  const side = h('nav.gs-side', { 'aria-label': 'Lugares' });
  const scrim = h('div.gs-scrim', { onclick: () => setDrawer(false) });
  const crumbs = h('nav.gs-crumbs', { 'aria-label': 'Ruta' });
  const brand = h('span.gs-brand', {}, 'Masmelo');
  const back = iconButton('back', 'Volver a la carpeta anterior', () => nav.up());
  const search = h('input.gs-search-input', { type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar dibujos y carpetas', autocomplete: 'off', spellcheck: false });
  const clear = iconButton('close', 'Borrar la búsqueda', () => { setQuery(''); search.focus(); });
  const sortBtn = iconButton('gs-sort', 'Ordenar y agrupar', () => sortMenu());
  const selectBtn = iconButton('gs-select', 'Seleccionar varios', () => (selecting ? endSelect() : beginSelect()));
  const importBtn = iconButton('import', 'Importar un dibujo .masmelo', () => pickFile(), { class: 'gs-wide' });
  const newBtn = h('button.btn.primary.gs-new', { type: 'button', onclick: () => newDrawing() }, icon('plus', 20), h('span', {}, 'Nuevo dibujo'));
  const body = h('div.gs-body');
  const scroller = h('div.gs-scroll', { 'data-scroll': '' }, body);
  const bar = h('div.gs-actions', { role: 'toolbar', 'aria-label': 'Acciones de la selección', hidden: true });
  const dropHint = h('div.gs-drop-hint', { hidden: true }, icon('import', 34), h('strong', {}, 'Suelta para importar'), h('span.muted', {}, 'Archivos .masmelo'));
  const head = h('header.gs-head', {},
    iconButton('gs-side', 'Carpetas, eliminados y copia de seguridad', () => toggleSide()), brand, back, crumbs,
    h('div.gs-search', {}, icon('search', 18), search, clear), h('div.gs-tools', {}, sortBtn, selectBtn, importBtn), newBtn);
  // <dialog> no modal: el resto de la app ya sabe que con uno abierto no debe pegar ni soltar en el lienzo.
  const el = h('dialog.gs', { 'data-ui': '', 'aria-label': 'Galería', tabIndex: -1, hidden: true, class: saved.places ? '' : 'no-side' }, side, scrim, h('main.gs-main', {}, head, scroller), bar, dropHint);
  root.append(el);

  // ---------- Datos ----------
  async function refresh() {
    if (!isOpen) return;
    if (drag.active) { stale = true; return; }
    const mine = ++ticket;
    try {
      const [items, folders] = await Promise.all([lib.list(), lib.folders()]);
      if (mine !== ticket) return;
      data = { items, folders }; status = 'ready';
    } catch (err) {
      if (mine !== ticket) return;
      console.error('[galería] no se pudo leer', err);
      if (status === 'ready') ui.toast('No se pudo actualizar la galería', { error: true, action: 'Reintentar', run: refresh });
      else status = 'error';
    }
    if (drag.active) stale = true; else render();
  }
  function retry() { status = 'loading'; render(); return refresh(); }

  /** Ejecuta una acción, avisa si falla y refresca. Devuelve { ok, value }. */
  async function act(run, failure, { quiet = false } = {}) {
    try {
      const value = await run();
      if (!quiet) await refresh();
      return { ok: true, value };
    } catch (err) {
      console.error(`[galería] ${failure}`, err);
      ui.toast(explain(failure, err), { error: true, ms: 6000, action: 'Reintentar', run: () => act(run, failure) });
      return { ok: false };
    }
  }

  // ---------- Pintado ----------
  const itemOf = (id) => data.items.find((i) => i.id === id);
  const folderOf = (id) => data.folders.find((f) => f.id === id);
  const keys = () => [...body.querySelectorAll('.gs-open')];

  function render() {
    if (place.type === 'folder' && status === 'ready' && !folderOf(place.id)) { nav.go(ALL); return; }
    const ids = new Set(data.items.map((i) => i.id));
    for (const id of tiles.keys()) if (!ids.has(id)) tiles.delete(id);
    renderSide(); renderHead(); renderBody(); renderBar();
  }

  function renderSide() {
    const alive = data.items.filter((i) => !i.trashed), counts = new Map();
    for (const i of alive) counts.set(i.folder, (counts.get(i.folder) ?? 0) + 1);
    const at = side.querySelector('.gs-tree')?.scrollTop ?? 0, focus = side.contains(document.activeElement) ? document.activeElement.dataset.side : null;
    side.replaceChildren(...sidebar(ui, {
      tree: folderTree(data.folders), counts, total: alive.length, trashed: data.items.length - alive.length, place, expanded,
      go: (to) => { setDrawer(false); nav.go(to); }, newFolder: () => newFolder(null), backup, importFile: pickFile,
      toggle: (id) => { if (!expanded.delete(id)) expanded.add(id); savePrefs(); renderSide(); },
    }));
    side.querySelector('.gs-tree').scrollTop = at;
    if (focus) [...side.querySelectorAll('[data-side]')].find((b) => b.dataset.side === focus)?.focus({ preventScroll: true });
    el.classList.toggle('no-side', !saved.places); el.classList.toggle('drawer', drawer);
  }

  function renderHead() {
    const trail = place.type === 'folder' ? pathOf(data.folders, place.id) : [];
    const crumb = (label, to, drop, last) => h('button.gs-crumb', { type: 'button', 'aria-current': last ? 'page' : null, dataset: drop ? { drop } : {}, onclick: () => nav.go(to) }, label);
    const parts = place.type === 'trash' ? [crumb('Eliminados recientemente', TRASH, null, true)]
      : [crumb(HOME_NAME, ALL, 'root', !trail.length), ...trail.map((f, i) => crumb(f.name, inFolder(f.id), f.id, i === trail.length - 1))];
    crumbs.replaceChildren(...parts.flatMap((p, i) => (i ? [icon('forward', 14), p] : [p])));
    crumbs.scrollLeft = crumbs.scrollWidth;
    brand.hidden = place.type !== 'all'; crumbs.hidden = !brand.hidden; back.hidden = !brand.hidden;
    clear.hidden = !query;
    selectBtn.setAttribute('aria-pressed', String(selecting));
    newBtn.hidden = place.type === 'trash';
  }

  function renderBody() {
    el.classList.toggle('selecting', selecting);
    body.setAttribute('aria-busy', String(status === 'loading'));
    if (status === 'loading') { order = []; body.replaceChildren(h('div.gs-grid', { 'aria-hidden': 'true' }, Array.from({ length: 10 }, (_, i) => h('div.gs-tile.ghosted', {}, h('div.gs-thumb'))))); return; }
    if (status === 'error') { order = []; body.replaceChildren(message('help', 'No se pudo abrir la galería', 'Tus dibujos siguen guardados. Comprueba la conexión y vuelve a intentarlo.', 'Reintentar', retry)); return; }

    const inTrash = place.type === 'trash', shown = visible({ ...data, place, query });
    const items = inTrash ? [...shown.items].sort((a, b) => b.trashed - a.trashed) : sortItems(shown.items, saved);
    // Lo último en lo que se trabajó va destacado, salvo que se pida otro orden.
    const hero = place.type === 'all' && !query && items.length > 2 && saved.by === 'updated' && saved.dir === 'desc' && saved.group === 'none' ? items[0] : null;
    const groups = groupItems(hero ? items.slice(1) : items, inTrash ? {} : saved, data.folders);
    order = [...(hero ? [hero.id] : []), ...groups.flatMap((g) => g.items.map((i) => i.id))];
    for (const id of selected) if (!order.includes(id)) selected.delete(id);

    const names = new Map(place.type === 'folder' && !query ? [] : data.folders.map((f) => [f.id, f.name]));
    const cell = (item) => {
      let tile = tiles.get(item.id);
      if (!tile) tiles.set(item.id, tile = createTile(ui));
      tile.update(item, { selected: selected.has(item.id), selecting, hero: item === hero, by: saved.by, where: names.get(item.folder) });
      return tile.el;
    };
    const grid = (...cells) => h('div.gs-grid', { role: 'list' }, cells);
    const first = [!inTrash && !query && items.length > 0 && blank.el, hero && cell(hero), shown.folders.map((f) => folderCard(ui, f, {
      items: sortItems(data.items.filter((i) => i.folder === f.id && !i.trashed)), subfolders: data.folders.filter((c) => c.parent === f.id).length,
    }))];
    const nodes = [heading(shown, items.length)], plain = groups.length === 1 && !groups[0].title;
    if (items.length || shown.folders.length) nodes.push(grid(first, plain && groups[0].items.map(cell)));
    if (!plain) for (const g of groups) nodes.push(h('section.gs-group', { 'aria-label': g.title }, h('h2', {}, g.title, h('span.gs-count', {}, String(g.items.length))), grid(g.items.map(cell))));
    if (!items.length) {
      if (query) nodes.push(message('search', 'Sin resultados', shown.folders.length ? 'Ningún dibujo coincide, pero sí estas carpetas.' : `Nada coincide con «${query}».`, 'Borrar la búsqueda', () => setQuery('')));
      else if (inTrash) nodes.push(message('trash', 'No hay nada eliminado', 'Lo que elimines aparecerá aquí y podrás recuperarlo.'));
      else if (place.type === 'folder') nodes.push(message('folder', 'Esta carpeta no tiene dibujos', 'Crea uno aquí o arrastra dibujos hasta su nombre.', 'Nuevo dibujo', newDrawing));
      else if (lib.searching?.()) nodes.push(message('gs-sketch', 'Buscando tus dibujos…', 'También puedes empezar uno ya.', 'Nuevo dibujo', newDrawing));
      else nodes.push(message('gs-sketch', 'Tu primer dibujo empieza aquí', 'Un lienzo sin bordes, listo para el lápiz.', 'Nuevo dibujo', newDrawing));
    }
    const hadFocus = body.contains(document.activeElement), top = scroller.scrollTop;
    body.replaceChildren(...nodes);
    scroller.scrollTop = top;
    rove(hadFocus);
  }

  function heading(shown, count) {
    const folder = place.type === 'folder' ? folderOf(place.id) : null, trash = place.type === 'trash';
    const title = query ? 'Resultados' : folder?.name ?? (trash ? 'Eliminados recientemente' : HOME_NAME);
    return h('div.gs-title', {}, h('div.grow', {}, h('h1', {}, title),
      h('p.muted', {}, [!query && folder?.description, count > 0 && plural(count, 'dibujo'), lib.trouble?.()].filter(Boolean).join(' · '))),
    folder && !query && iconButton('edit', 'Editar la carpeta', () => editFolder(folder.id)),
    folder && !query && iconButton('more', 'Más acciones de la carpeta', (e) => folderMenu(folder.id, e.currentTarget)),
    !trash && !query && iconButton('gs-folder-plus', folder ? 'Nueva carpeta dentro' : 'Nueva carpeta', () => newFolder(folder?.id ?? null)),
    trash && count > 0 && h('button.btn.gs-quiet', { type: 'button', onclick: () => destroy(data.items.filter((i) => i.trashed).map((i) => i.id)) }, 'Vaciar'));
  }
  const message = (ic, title, text, action, run) => h('div.gs-message', {}, h('div.gs-message-art', {}, icon(ic, 40)), h('h2', {}, title), h('p.muted', {}, text), action && h('button.btn', { type: 'button', class: run === newDrawing ? 'primary' : '', onclick: run }, action));

  function renderBar() {
    bar.hidden = !selecting;
    el.classList.toggle('has-bar', selecting);
    if (!selecting) return;
    const ids = [...selected], none = !ids.length, all = order.length > 0 && ids.length === order.length;
    const btn = (ic, label, run, cls = '') => h('button.gs-act', { type: 'button', disabled: none, class: cls, 'aria-label': label, title: label, onclick: run }, icon(ic, 20), h('span', {}, label));
    bar.replaceChildren(iconButton('close', 'Terminar la selección', endSelect),
      h('strong.gs-bar-count', { 'aria-live': 'polite' }, none ? 'Elige dibujos' : String(ids.length)),
      h('button.gs-act', { type: 'button', onclick: () => { selected = new Set(all ? [] : order); renderBody(); renderBar(); } }, all ? 'Ninguno' : 'Todos'), h('i.gs-sep'),
      ...(place.type === 'trash'
        ? [btn('gs-restore', 'Restaurar', () => restore(ids)), btn('trash', 'Eliminar para siempre', () => destroy(ids), 'danger')]
        : [btn('gs-move', 'Mover a…', () => moveTo(ids)), btn('copy', 'Duplicar', () => duplicate(ids)), btn('trash', 'Eliminar', () => trash(ids), 'danger')]));
  }

  // ---------- Foco y navegación ----------
  /** Un solo elemento de la cuadrícula entra en el orden de tabulación. */
  function rove(focus = false, scroll = false) {
    const list = keys();
    const now = list.find((b) => b.dataset.key === focusKey) ?? list[0];
    for (const b of list) b.tabIndex = b === now ? 0 : -1;
    if (!now) return;
    focusKey = now.dataset.key;
    if (focus) { now.focus({ preventScroll: true }); if (scroll) now.parentElement.scrollIntoView({ block: 'nearest' }); }
  }
  /** Cambia de carpeta. back: se sube, y se deja marcado de dónde se viene. */
  function enter(next, { back = false } = {}) {
    const from = place, same = next.type === from.type && next.id === from.id;
    place = next; drawer = false;
    if (!same || query) { query = search.value = ''; selecting = false; selected.clear(); focusKey = null; scroller.scrollTop = 0; }
    if (place.type === 'folder') { for (const f of pathOf(data.folders, place.id).slice(0, -1)) expanded.add(f.id); savePrefs(); }
    render();
    if (same) return;
    if (back && from.type === 'folder') { focusKey = `f:${from.id}`; rove(true, true); } else if (!modal()) el.focus({ preventScroll: true });
    if (!reduced()) body.animate?.([{ opacity: 0, transform: `translateY(${back ? -8 : 8}px)` }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
  function setQuery(text) {
    if (search.value !== text) search.value = text;
    query = text.trim(); scroller.scrollTop = 0; renderHead(); renderBody(); renderBar();
  }
  let typing = 0;
  search.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => setQuery(search.value), 90); });

  const narrow = () => el.clientWidth <= NARROW;
  function setDrawer(on) { drawer = on; el.classList.toggle('drawer', on); }
  function toggleSide() { if (narrow()) setDrawer(!drawer); else { savePrefs({ places: !saved.places }); el.classList.toggle('no-side', !saved.places); } }

  // ---------- Selección ----------
  function beginSelect(ids = []) { selecting = true; selected = new Set(ids); renderHead(); renderBody(); renderBar(); }
  function endSelect() { selecting = false; selected.clear(); renderHead(); renderBody(); renderBar(); }
  function pick(id, { range = false } = {}) {
    selecting = true;
    if (range && anchor) for (const k of rangeOf(order, anchor, id)) selected.add(k);
    else if (!selected.delete(id)) selected.add(id);
    anchor = id; focusKey = `d:${id}`;
    renderHead(); renderBody(); renderBar();
  }

  // ---------- Acciones ----------
  const label = (ids) => (ids.length === 1 ? `«${itemOf(ids[0])?.name ?? 'Dibujo'}»` : plural(ids.length, 'dibujo'));
  /** Deja el foco en el vecino de lo que va a desaparecer. */
  function stepFocus(ids) {
    const gone = new Set(ids), i = order.findIndex((id) => gone.has(id)), next = order.slice(i).find((id) => !gone.has(id)) ?? order.slice(0, Math.max(0, i)).reverse().find((id) => !gone.has(id));
    if (next) focusKey = `d:${next}`;
  }

  const open = (id) => nav.open(id, tiles.get(id)?.el.isConnected ? tiles.get(id) : null);
  const newDrawing = () => nav.create(place.type === 'folder' ? place.id : null, blank.el.isConnected ? blank : null);
  async function rename(id) {
    const name = (await ui.prompt('Cambiar nombre', itemOf(id)?.name ?? ''))?.trim();
    if (name && name !== itemOf(id)?.name) await act(() => lib.rename(id, name), 'No se pudo cambiar el nombre');
  }
  const each = async (ids, fn) => { for (const id of ids) await fn(id); };
  async function duplicate(ids) {
    const { ok } = await act(() => each(ids, (id) => lib.duplicate(id)), 'No se pudo duplicar');
    if (ok) { if (selecting) endSelect(); ui.toast(ids.length === 1 ? 'Dibujo duplicado' : `${ids.length} dibujos duplicados`); }
  }
  async function move(ids, folder) {
    const before = ids.map((id) => [id, itemOf(id)?.folder ?? null]).filter(([, f]) => f !== folder);
    if (!before.length) return;
    const moved = before.map(([id]) => id);
    const { ok } = await act(() => lib.move(moved, folder), 'No se pudo mover');
    if (!ok) return;
    if (selecting) endSelect();
    const undo = () => act(async () => { for (const f of new Set(before.map(([, v]) => v))) await lib.move(before.filter(([, v]) => v === f).map(([id]) => id), f); }, 'No se pudo deshacer');
    ui.toast(`${label(moved)} en ${folder ? `«${folderOf(folder)?.name ?? 'la carpeta'}»` : 'Mis dibujos, sin carpeta'}`, { action: 'Deshacer', run: undo, ms: 6000 });
  }
  async function moveTo(ids) {
    const places = new Set(ids.map((id) => itemOf(id)?.folder ?? null));
    const to = await moveDialog(app, { title: `Mover ${label(ids)}`, folders: data.folders, current: places.size === 1 ? [...places][0] : undefined });
    if (!to) return;
    const folder = to.create ? await newFolder(place.type === 'folder' ? place.id : null) : to.folder;
    if (folder !== undefined) await move(ids, folder);
  }
  async function trash(ids) {
    const text = ids.length === 1 ? `${label(ids)} está en Eliminados` : `${ids.length} dibujos en Eliminados`;
    stepFocus(ids);
    const { ok } = await act(() => lib.trash(ids), 'No se pudo eliminar');
    if (!ok) return;
    if (selecting) endSelect();
    ui.toast(text, { action: 'Deshacer', run: () => act(() => lib.restore(ids), 'No se pudo deshacer'), ms: 7000 });
  }
  async function restore(ids) {
    const text = ids.length === 1 ? `${label(ids)} restaurado` : `${ids.length} dibujos restaurados`;
    stepFocus(ids);
    const { ok } = await act(() => lib.restore(ids), 'No se pudo restaurar');
    if (ok) { if (selecting) endSelect(); ui.toast(text); }
  }
  async function destroy(ids) {
    if (!await ui.confirm('Eliminar para siempre', `${ids.length === 1 ? `${label(ids)} se borrará` : `${ids.length} dibujos se borrarán`} con todas sus versiones. No se puede deshacer.`, 'Eliminar para siempre', true)) return;
    stepFocus(ids);
    const { ok } = await act(() => lib.destroy(ids), 'No se pudo eliminar');
    if (ok && selecting) endSelect();
  }
  async function history(id) {
    await versionsDialog(app, {
      item: itemOf(id), lib,
      restore: async (version, opts) => {
        const { ok } = await act(() => lib.restoreVersion(id, version, opts), 'No se pudo restaurar la versión');
        if (ok) ui.toast(opts.asCopy ? 'Versión restaurada como copia' : 'Versión restaurada');
        return ok;
      },
    });
  }

  /** Devuelve el id de la carpeta creada, o undefined. */
  async function newFolder(parent) {
    const info = await folderDialog(app);
    if (!info?.name) return undefined;
    const known = new Set(data.folders.map((f) => f.id));
    const { ok, value } = await act(() => lib.createFolder({ ...info, parent }), 'No se pudo crear la carpeta');
    if (!ok) return undefined;
    if (parent) { expanded.add(parent); savePrefs(); renderSide(); }
    return (typeof value === 'string' ? value : value?.id) ?? data.folders.find((f) => !known.has(f.id))?.id;
  }
  async function editFolder(id) {
    const info = await folderDialog(app, folderOf(id));
    if (info?.name) await act(() => lib.updateFolder(id, info), 'No se pudo guardar la carpeta');
  }
  const nest = (id, parent) => act(() => lib.updateFolder(id, { parent }), 'No se pudo mover la carpeta');
  async function moveFolder(id) {
    const to = await moveDialog(app, { title: `Mover «${folderOf(id).name}»`, folders: data.folders, current: folderOf(id).parent ?? null, moving: id });
    if (!to) return;
    const parent = to.create ? await newFolder(null) : to.folder;
    if (parent !== undefined) await nest(id, parent);
  }
  /** Solo se elimina la carpeta: su contenido sube al nivel donde estaba. */
  async function removeFolder(id) {
    const f = folderOf(id), parent = f.parent ?? null, up = parent ? `«${folderOf(parent)?.name}»` : HOME_NAME;
    const full = data.items.some((i) => i.folder === id) || data.folders.some((c) => c.parent === id);
    const text = full ? `Se elimina solo la carpeta. Lo que contiene pasa a ${up}.` : 'La carpeta está vacía.';
    if (!await ui.confirm(`Eliminar la carpeta «${f.name}»`, text, 'Eliminar carpeta', true)) return;
    if (place.type === 'folder' && place.id === id) await nav.go(parent ? inFolder(parent) : ALL);
    await act(() => lib.deleteFolder(id), 'No se pudo eliminar la carpeta');
  }

  function pickFile() {
    setDrawer(false);
    // Android no conoce la extensión y dejaría los archivos en gris: allí se filtra después.
    const input = h('input', { type: 'file', multiple: true, accept: /Android/.test(navigator.userAgent) ? '' : '.masmelo' });
    input.addEventListener('change', () => importFiles([...input.files]));
    input.click();
  }
  async function importFiles(files) {
    const good = files.filter((f) => /\.masmelo$/i.test(f.name));
    if (!good.length) { if (files.length) ui.toast('Aquí solo se importan archivos .masmelo', { error: true }); return; }
    const folder = place.type === 'folder' ? place.id : null, done = ui.toast('Importando…', { ms: 6e5 });
    let n = 0;
    for (const file of good) {
      const { ok } = await act(() => lib.importFile(file, { folder }), `No se pudo importar «${file.name}»`);
      if (ok) n++;
    }
    done();
    if (n) ui.toast(n === 1 ? 'Dibujo importado' : `${n} dibujos importados`);
  }
  async function backup() {
    setDrawer(false);
    const done = ui.toast('Preparando la copia de seguridad…', { ms: 6e5 });
    const { ok } = await act(() => lib.backup(), 'No se pudo hacer la copia de seguridad', { quiet: true });
    done();
    if (ok) ui.toast('Copia de seguridad lista');
  }

  // ---------- Menús ----------
  const refocus = { onClose: () => setTimeout(() => { if (isOpen && document.activeElement === document.body && !modal()) rove(true); }) };
  function showMenu(at, items) {
    const p = ui.menu(at, items, refocus);
    p.el.querySelector('.menu-item:not(:disabled)')?.focus({ preventScroll: true });
  }
  function itemMenu(id, at) {
    focusKey = `d:${id}`; rove();
    const many = selecting && selected.has(id) && selected.size > 1, ids = many ? [...selected] : [id];
    if (place.type === 'trash') return showMenu(at, [{ icon: 'gs-restore', label: 'Restaurar', run: () => restore(ids) }, '-', { icon: 'trash', label: 'Eliminar para siempre', danger: true, run: () => destroy(ids) }]);
    showMenu(at, [
      !many && { icon: 'gs-open', label: 'Abrir', hint: 'Intro', run: () => open(id) },
      !many && { icon: 'edit', label: 'Cambiar nombre', hint: 'F2', run: () => rename(id) },
      { icon: 'copy', label: 'Duplicar', run: () => duplicate(ids) },
      { icon: 'gs-move', label: 'Mover a…', run: () => moveTo(ids) },
      !many && { icon: 'gs-history', label: 'Versiones', run: () => history(id) },
      !many && { icon: 'gs-select', label: 'Seleccionar', run: () => { anchor = id; beginSelect([...selected, id]); } },
      '-', { icon: 'trash', label: 'Eliminar', hint: 'Supr', danger: true, run: () => trash(ids) },
    ].filter(Boolean));
  }
  function folderMenu(id, at) {
    showMenu(at, [
      { icon: 'folder', label: 'Abrir', run: () => nav.go(inFolder(id)) },
      { icon: 'edit', label: 'Nombre y descripción', run: () => editFolder(id) },
      { icon: 'gs-folder-plus', label: 'Nueva carpeta dentro', run: () => newFolder(id) },
      { icon: 'gs-move', label: 'Mover a…', run: () => moveFolder(id) },
      '-', { icon: 'trash', label: 'Eliminar carpeta', danger: true, run: () => removeFolder(id) },
    ]);
  }
  function sortMenu() {
    const set = (key) => (value) => { savePrefs({ [key]: value }); scroller.scrollTop = 0; renderBody(); };
    const row = (title, key, options) => h('div.gs-opt', {}, h('span.muted', {}, title), ui.segmented(title, options, saved[key], set(key)));
    ui.popover(sortBtn, h('div.gs-opts', {},
      row('Ordenar por', 'by', [['updated', 'Modificado'], ['created', 'Creado'], ['name', 'Nombre']]),
      row('Sentido', 'dir', [['asc', 'Ascendente'], ['desc', 'Descendente']]),
      row('Agrupar por', 'group', [['none', 'Nada'], ['date', 'Fecha'], ['folder', 'Carpeta']])));
  }

  // ---------- Contacto ----------
  el.addEventListener('click', (e) => {
    const tile = e.target.closest('.gs-tile[data-id]'), card = e.target.closest('.gs-folder');
    if (tile) {
      const id = tile.dataset.id;
      if (e.target.closest('.gs-more')) return itemMenu(id, e.target.closest('.gs-more'));
      if (e.target.closest('.gs-check') || selecting || e.ctrlKey || e.metaKey || e.shiftKey) return pick(id, { range: e.shiftKey });
      focusKey = `d:${id}`;
      if (place.type === 'trash') return itemMenu(id, { x: e.clientX, y: e.clientY });
      open(id);
    } else if (card) {
      if (e.target.closest('.gs-more')) folderMenu(card.dataset.folder, e.target.closest('.gs-more'));
      else nav.go(inFolder(card.dataset.folder));
    } else if (e.target.closest('.gs-blank')) newDrawing();
  });
  const sourceOf = (target) => {
    if (target.closest('.gs-more, .gs-check, .gs-twist')) return null;
    const tile = target.closest('.gs-tile[data-id]'), card = target.closest('[data-folder]');
    if (tile) { const id = tile.dataset.id; return { el: tile, data: { type: 'items', id, ids: selected.has(id) ? [...selected] : [id] } }; }
    return card ? { el: card, data: { type: 'folder', id: card.dataset.folder } } : null;
  };
  const library = () => data;
  const openMenu = (data, at) => (data.type === 'items' ? itemMenu(data.id, at) : folderMenu(data.id, at));
  const drag = createDrag(el, {
    source: sourceOf,
    ghost(data) {
      const item = data.type === 'items' ? itemOf(data.id) : null;
      return h('div.gs-ghost', {}, h('div.gs-ghost-card', {}, item?.thumb ? h('img', { src: item.thumb, alt: '' }) : icon(item ? 'gs-sketch' : 'folder', 34), h('span', {}, item?.name ?? folderOf(data.id)?.name ?? '')),
        data.ids?.length > 1 && h('b', {}, String(data.ids.length)));
    },
    accepts(data, drop) {
      const all = library();
      if (data.type === 'folder') return drop !== 'trash' && drop !== data.id && (folderOf(data.id)?.parent ?? null) !== (drop === 'root' ? null : drop) && canNest(all.folders, data.id, drop === 'root' ? null : drop);
      const list = data.ids.map(itemOf).filter(Boolean);
      if (drop === 'trash') return list.some((i) => !i.trashed);
      return list.some((i) => i.trashed || (i.folder ?? null) !== (drop === 'root' ? null : drop));
    },
    onDrop(data, drop) {
      const to = drop === 'root' ? null : drop;
      if (data.type === 'folder') return nest(data.id, to);
      if (drop === 'trash') return trash(data.ids);
      return place.type === 'trash' ? act(async () => { await lib.restore(data.ids); await lib.move(data.ids, to); }, 'No se pudo restaurar') : move(data.ids, to);
    },
    onMenu: (src, at) => openMenu(src.data, at),
    closeMenu: () => ui.closePopover(),
    onEnd: () => { if (stale) { stale = false; refresh(); } },
    onHover: (drop) => { if (folderOf(drop) && !expanded.has(drop) && side.contains(el.querySelector('.gs-row.drop'))) { expanded.add(drop); savePrefs(); renderSide(); } },
    onEdge: () => { if (narrow() && !drawer) setDrawer(true); },
  });
  body.addEventListener('focusin', (e) => { const key = e.target.dataset?.key; if (key && key !== focusKey) { focusKey = key; rove(); } });
  createTap(el, { blocked: () => drag.taken, onTap: () => drag.cancel() });
  el.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea')) return;
    e.preventDefault();
    if (drag.pressed || drag.active) return;               // dedo o lápiz: lo lleva el gesto
    const src = e.target.closest('.gs-tile[data-id], [data-folder]');
    if (!src) return;
    const r = src.getBoundingClientRect(), at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    openMenu(src.dataset.id ? { type: 'items', id: src.dataset.id } : { type: 'folder', id: src.dataset.folder }, at);
  });

  // Archivos del sistema
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  let leaving = 0;
  el.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy';
    dropHint.hidden = false; clearTimeout(leaving); leaving = setTimeout(() => { dropHint.hidden = true; }, 250);
  });
  el.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopPropagation(); dropHint.hidden = true;
    importFiles([...e.dataTransfer.files]);
  });

  // ---------- Teclado ----------
  const modal = () => root.querySelector('dialog.dialog[open]');
  function onKey(e) {
    if (modal()) return;
    const k = e.key, ctrl = e.ctrlKey || e.metaKey, pop = root.querySelector('.popover');
    if (pop) {
      const list = [...pop.querySelectorAll('.menu-item:not(:disabled)')];
      if (list.length && (k === 'ArrowDown' || k === 'ArrowUp')) { e.preventDefault(); list[(list.indexOf(document.activeElement) + (k === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus(); }
      return;
    }
    const done = () => e.preventDefault();
    if (k === 'Escape') {
      done();
      if (drag.active) drag.cancel();
      else if (drawer) setDrawer(false);
      else if (query || search.value) { setQuery(''); rove(true); }
      else if (selecting) endSelect();
      return;
    }
    if (ctrl && k.toLowerCase() === 's') { done(); return; }      // que no salga el «Guardar página» del navegador
    if (ctrl && k.toLowerCase() === 'f') { done(); search.focus(); search.select(); return; }
    if (e.target === search) {
      if (k === 'ArrowDown' || k === 'Enter') { done(); clearTimeout(typing); setQuery(search.value); rove(true, true); }
      return;
    }
    if (e.target.closest?.('input, textarea') || drag.active) return;
    if (ctrl && k.toLowerCase() === 'a') { done(); if (order.length) beginSelect(order); return; }
    if (k === '/') { done(); search.focus(); return; }
    if (k === 'Backspace' && place.type === 'folder') { done(); nav.up(); return; }
    const inChrome = e.target !== document.body && e.target !== el && !body.contains(e.target);
    if (/^Arrow|^Home$|^End$/.test(k) && !inChrome && !ctrl && !e.altKey) {
      const list = keys(), i = list.findIndex((b) => b.dataset.key === focusKey);
      if (!list.length) return;
      done();
      const onGrid = body.contains(document.activeElement) && document.activeElement.classList.contains('gs-open');
      const j = onGrid ? neighbour(list.map((b) => { const r = b.parentElement.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }), i, k) : Math.max(0, i);
      focusKey = list[j].dataset.key;
      if (e.shiftKey && focusKey[0] === 'd') {
        const id = focusKey.slice(2), from = list[i]?.dataset.key;
        anchor ??= from?.[0] === 'd' ? from.slice(2) : id;
        selecting = true; selected = new Set(rangeOf(order, anchor, id));
        renderHead(); renderBody(); renderBar();
      } else if (!selecting) anchor = focusKey[0] === 'd' ? focusKey.slice(2) : null;
      rove(true, true);
      return;
    }
    if (inChrome) return;
    const [type, id] = focusKey ? [focusKey[0], focusKey.slice(2)] : [];
    if (!id) return;
    if (k === 'Enter' && !e.target.closest?.('button:not(.gs-open)')) { done(); if (type === 'f') nav.go(inFolder(id)); else if (place.type === 'trash') itemMenu(id, tiles.get(id).el); else open(id); }
    else if (k === ' ' && type === 'd' && !e.target.closest?.('button:not(.gs-open)')) { done(); pick(id, { range: e.shiftKey }); }
    else if (k === 'F2') { done(); if (type === 'f') editFolder(id); else if (place.type !== 'trash') rename(id); }
    else if (k === 'Delete') {
      done();
      const ids = selected.size ? [...selected] : type === 'd' ? [id] : [];
      if (!ids.length) { if (type === 'f') removeFolder(id); return; }
      if (place.type === 'trash') destroy(ids); else trash(ids);
    }
  }
  // Las órdenes del lienzo escuchan en window: nada de lo que se teclea aquí debe llegarles.
  const mute = (e) => e.stopPropagation();

  // ---------- Mostrar y ocultar ----------
  /** Aparece en un lugar. last: dibujo del que se vuelve, para dejarlo a la vista. */
  async function show(next = ALL, { last = null } = {}) {
    if (!isOpen) {
      isOpen = true;
      ui.closePopover();
      window.addEventListener('keydown', onKey, true); document.addEventListener('keydown', mute);
      unsubscribe = lib.onChange(() => refresh());
      el.hidden = false; el.open = true;
    }
    drawer = false; place = next;
    focusKey = last ? `d:${last}` : null;
    if (status !== 'ready') render();
    await refresh();
    if (!isOpen) return;
    const tile = tiles.get(last)?.el;
    if (tile?.isConnected) {
      const r = tile.getBoundingClientRect(), box = scroller.getBoundingClientRect();
      if (r.top < box.top || r.bottom > box.bottom) tile.scrollIntoView({ block: 'center' });
    }
    if (!modal()) el.focus({ preventScroll: true });
  }
  function hide() {
    if (!isOpen) return;
    isOpen = false; ticket++;
    drag.cancel(); ui.closePopover(); clearTimeout(typing);
    window.removeEventListener('keydown', onKey, true); document.removeEventListener('keydown', mute);
    unsubscribe?.(); unsubscribe = null;
    el.open = false; el.hidden = true;
    selecting = false; selected.clear(); query = search.value = '';
  }

  return {
    show, hide, el, enter, refresh, get open() { return isOpen; },
    /** Casilla de un dibujo, si se ve, o la de «Nuevo dibujo». */
    tile: (id) => { const t = id ? tiles.get(id) : blank; return t?.el.isConnected && t.el.getClientRects().length ? t : null; },
    parentOf: (id) => { const up = folderOf(id)?.parent; return up && folderOf(up) ? inFolder(up) : ALL; },
  };
}
