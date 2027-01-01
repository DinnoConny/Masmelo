// Pantalla de la galería contra un almacén falso en memoria.
import { test, assert, eq, mount, wait } from '../../tests/harness.js';
import { createScreen } from './screen.js';
import * as M from './screen-model.js';

const DAY = 864e5, INKS = ['#37424d', '#a0524a', '#3f6b57', '#7a5c94', '#b07a33'];
const PAPERS = ['#fbfaf7', '#f3ece0', '#e9eef0', '#fbfaf7', '#26282b', '#f4e3de'];
/** Miniatura distinta para cada dibujo. */
export function fakeThumb(n) {
  const r = (k) => { const v = Math.sin(n * 91.7 + k * 47.3) * 1e4; return v - Math.floor(v); };
  const dark = n % 6 === 4, ink = dark ? '#e7ddd0' : INKS[n % 5];
  const line = (k) => `<path d="M${40 + r(k) * 90} ${60 + r(k + 1) * 180}C${120 + r(k + 2) * 100} ${r(k + 3) * 300} ${180 + r(k + 4) * 120} ${r(k + 5) * 300} ${270 + r(k + 6) * 90} ${60 + r(k + 7) * 180}" stroke="${ink}" stroke-width="${2 + r(k + 8) * 5}" opacity="${0.5 + r(k + 9) / 2}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300"><rect width="400" height="300" fill="${PAPERS[n % 6]}"/><g fill="none" stroke-linecap="round"><circle cx="${120 + r(1) * 160}" cy="${100 + r(2) * 100}" r="${30 + r(3) * 50}" fill="${INKS[(n + 2) % 5]}" opacity=".28"/>${[10, 20, 30, 40].map(line).join('')}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
const NAMES = ['Casa del árbol', 'Fachada norte', 'Estudio de manos', 'Plano de la cocina', 'Logotipo, tercera vuelta', 'Árbol', 'Paisaje de Guatapé', 'Silla de lectura', 'Retrato de Inés', 'Ideas para el patio', 'Mapa del jardín', 'Lámpara de papel'];

export function fakeLib({ count = 14, folders = true, fail = null, current = 'd0' } = {}) {
  const now = Date.now(), calls = [], subs = new Set();
  const state = {
    fail, cur: current,
    folders: folders ? [
      { id: 'f1', name: 'Arquitectura', parent: null, description: 'Encargos y planos en curso' }, { id: 'f2', name: 'Casa Ríos', parent: 'f1', description: '' },
      { id: 'f3', name: 'Cocina', parent: 'f2', description: 'Medidas y alzados' }, { id: 'f4', name: 'Bocetos sueltos', parent: null, description: '' },
    ] : [],
    items: Array.from({ length: count }, (_, i) => ({
      id: `d${i}`, name: NAMES[i % NAMES.length] + (i >= NAMES.length ? ` ${1 + Math.floor(i / NAMES.length)}` : ''), folder: folders ? [null, 'f1', 'f4', 'f2', null][i % 5] : null,
      createdAt: now - i * DAY * 3 - 6e6, updatedAt: now - i * i * DAY * 0.3 - 4e5, trashed: false, thumb: i === 7 ? null : fakeThumb(i), paper: PAPERS[i % 6],
    })),
  };
  const get = (id) => { const it = state.items.find((i) => i.id === id); if (!it) throw new Error(`no existe ${id}`); return it; };
  let n = 0;
  const fns = {
    list: () => state.items.map((i) => ({ ...i })), folders: () => state.folders.map((f) => ({ ...f })), currentId: () => state.cur,
    open: (id) => { get(id); state.cur = id; },
    create: ({ name, folder }) => { const id = `n${++n}`; state.items.push({ id, name, folder, createdAt: Date.now(), updatedAt: Date.now(), trashed: false, thumb: null }); return { id }; },
    rename: (id, name) => { get(id).name = name; },
    duplicate: (id) => { const c = { ...get(id), id: `n${++n}`, name: `${get(id).name} (copia)`, updatedAt: Date.now() }; state.items.push(c); return { id: c.id }; },
    move: (ids, f) => ids.forEach((id) => { get(id).folder = f; }), trash: (ids) => ids.forEach((id) => { get(id).trashed = true; }), restore: (ids) => ids.forEach((id) => { get(id).trashed = false; }),
    destroy: (ids) => { state.items = state.items.filter((i) => !ids.includes(i.id)); },
    createFolder: (f) => { const id = `g${++n}`; state.folders.push({ id, ...f }); return { id }; }, updateFolder: (id, p) => Object.assign(state.folders.find((f) => f.id === id), p),
    deleteFolder: (id) => { const { parent } = state.folders.find((f) => f.id === id); for (const i of state.items) if (i.folder === id) i.folder = parent; for (const f of state.folders) if (f.parent === id) f.parent = parent; state.folders = state.folders.filter((f) => f.id !== id); },
    versions: () => [0, 1, 2, 3].map((i) => ({ id: `v${i}`, at: now - i * 5e6, size: 48000 + i * 9100 })),
    versionDoc: (id, v) => ({ settings: { background: '#f3ece0' }, layers: [{ id: 'a', visible: true, opacity: 1 }], items: [0, 1, 2].slice(0, 3 - Number(v[1]) % 3).map((k) => ({ id: `s${k}`, type: 'box', layer: 'a', z: k, x: k * 90, y: k * 50, w: 120, h: 80, color: INKS[k] })) }),
    restoreVersion: (id, v, { asCopy }) => { if (asCopy) fns.duplicate(id); }, importFile: (f, { folder }) => fns.create({ name: f.name.replace(/\.masmelo$/i, ''), folder }), backup: () => true,
  };
  const lib = { state, calls, emit: () => subs.forEach((f) => f()), onChange: (f) => { subs.add(f); return () => subs.delete(f); } };
  for (const [name, fn] of Object.entries(fns)) lib[name] = async (...a) => { calls.push([name, ...a]); await wait(0); if (state.fail === name || state.fail === '*') throw new Error('fallo de prueba'); return fn(...a); };
  return lib;
}

export const boxKind = { draw: (c, i) => { c.fillStyle = i.color; c.fillRect(i.x, i.y, i.w, i.h); }, bounds: (i) => ({ x: i.x, y: i.y, w: i.w, h: i.h }) };
async function setup(opts) {
  const app = await mount([]), lib = fakeLib(opts); let at = M.ALL;
  const go = (to, info) => { at = to; screen.enter(to, info); };
  const nav = { open: (id) => lib.calls.push(['open', id]), create: (folder) => lib.calls.push(['create', folder]), go, up: () => go(screen.parentOf(at.id), { back: true }) };
  const screen = createScreen(app, lib, nav);
  app.kinds.register('box', boxKind);
  await screen.show();
  const $ = (q) => app.root.querySelector(q), $$ = (q) => [...app.root.querySelectorAll(q)];
  const key = async (k, mods = {}) => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods })); await wait(60); };
  const press = async (text, scope = '') => { const b = $$(`${scope} button`).find((x) => x.textContent.trim().startsWith(text) || x.getAttribute('aria-label') === text); assert(b, `no está el botón «${text}»`); b.click(); await wait(60); };
  const until = async (fn, msg) => { for (let i = 0; i < 100; i++) { if (fn()) return; await wait(25); } const e = new Error(typeof msg === 'function' ? msg() : msg ?? 'no llegó a pasar'); e.stack = `${e.message}\n${e.stack}`; throw e; };
  const tile = (id) => $(`.gs-tile[data-id="${id}"]`);
  const ptr = (type, target, x, y, pt = 'touch', id = 5) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: pt, isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y }));
  const mid = (e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + Math.min(r.height / 2, 60)]; };
  const did = (name) => lib.calls.filter((c) => c[0] === name).map((c) => c.slice(1));
  return { app, lib, screen, nav, $, $$, key, press, until, tile, ptr, mid, did, end: async () => { await screen.hide(); app.destroy(); } };
}

test('modelo: árbol, ciclos y carpetas huérfanas', () => {
  const fs = [{ id: 'a', name: 'B', parent: null }, { id: 'b', name: 'A', parent: null }, { id: 'c', name: 'C', parent: 'a' }, { id: 'd', name: 'D', parent: 'x' }, { id: 'e', name: 'E', parent: 'f' }, { id: 'f', name: 'F', parent: 'e' }];
  const flat = M.flatten(M.folderTree(fs)).map((n) => n.folder.id);
  eq([...flat].sort(), ['a', 'b', 'c', 'd', 'e', 'f']); eq(flat.slice(0, 3), ['b', 'a', 'c']);
  eq(M.pathOf(fs, 'c').map((f) => f.id), ['a', 'c']);
  assert(!M.canNest(fs, 'a', 'c')); assert(M.canNest(fs, 'c', 'b')); assert(M.canNest(fs, 'c', null));
});
test('modelo: buscar sin tildes, ordenar y agrupar', () => {
  const now = new Date(2026, 5, 15, 12).getTime();
  const items = [{ id: '1', name: 'Árbol 10', updatedAt: now, createdAt: 1, folder: 'a' }, { id: '2', name: 'arbol 2', updatedAt: now - DAY, createdAt: 3, folder: null }, { id: '3', name: 'Zorro', updatedAt: now - 90 * DAY, createdAt: 2, folder: 'a', trashed: true }];
  const folders = [{ id: 'a', name: 'Cartón', parent: null }];
  eq(M.visible({ items, folders, place: M.ALL, query: 'ARBOL' }).items.map((i) => i.id), ['1', '2']);
  eq(M.visible({ items, folders, place: M.ALL, query: 'carton' }).folders.length, 1);
  eq(M.visible({ items, folders, place: M.TRASH, query: '' }).items.map((i) => i.id), ['3']);
  eq(M.sortItems(items, { by: 'name', dir: 'asc' }).map((i) => i.id), ['2', '1', '3']);
  eq(M.sortItems(items, { by: 'created', dir: 'desc' }).map((i) => i.id), ['2', '3', '1']);
  eq(M.groupItems(items, { group: 'date', by: 'updated', dir: 'desc' }, folders, now).map((g) => g.title), ['Hoy', 'Ayer', 'Marzo de 2026']);
  eq(M.groupItems(items, { group: 'folder' }, folders, now).map((g) => g.title), ['Cartón', 'Sin carpeta']);
  eq(M.nextName([{ name: 'Sin título' }, { name: 'sin titulo 2' }]), 'Sin título 3');
});
test('modelo: flechas con una tarjeta grande', () => {
  const r = [{ x: 0, y: 0, w: 200, h: 200 }, { x: 210, y: 0, w: 95, h: 95 }, { x: 315, y: 0, w: 95, h: 95 }, { x: 210, y: 105, w: 95, h: 95 }, { x: 0, y: 210, w: 95, h: 95 }, { x: 105, y: 210, w: 95, h: 95 }];
  eq([M.neighbour(r, 1, 'ArrowDown'), M.neighbour(r, 0, 'ArrowRight'), M.neighbour(r, 3, 'ArrowUp'), M.neighbour(r, 4, 'ArrowUp'), M.neighbour(r, 5, 'ArrowDown')], [3, 1, 1, 0, 5]);
});

test('enseña los dibujos y pide abrir el que se toca', async () => {
  const t = await setup();
  eq(t.$$('.gs-tile[data-id]').length, 14); assert(t.$('.gs[data-ui]')); eq(t.$('.gs-tile .gs-name').textContent, 'Nuevo dibujo', 'la primera casilla:');
  eq(t.$$('.hero').map((e) => e.dataset.id), ['d0']); assert(t.tile('d0').textContent.includes('Continuar'));
  assert(t.tile('d0').textContent.includes('Casa del árbol'));
  t.tile('d3').querySelector('.gs-open').click(); eq(t.did('open'), [['d3']]);
  t.$('.gs-blank .gs-open').click(); eq(t.did('create'), [[null]]); await t.end();
});
test('los nombres nunca se interpretan como HTML', async () => {
  const t = await setup({ count: 2 });
  t.lib.state.items[0].name = '<img src=x onerror="window.pwned=1"><b>hola</b>';
  t.lib.state.folders[0].name = '<b>carpeta</b>'; t.lib.emit(); await wait(80);
  assert(!t.$('.gs b') && !window.pwned); assert(t.tile('d0').textContent.includes('<b>hola</b>'));
  await t.end();
});
test('teclado: flechas, F2, suprimir, seleccionar todo; el lienzo no se entera', async () => {
  const t = await setup(); let leaked = 0;
  t.app.commands.register({ id: 'espia', title: 'x', keys: ['ctrl+a', 'delete', 'b', 'ctrl+z'], run: () => leaked++ });
  await t.key('ArrowRight'); eq(document.activeElement.dataset.key, 'n:'); t.tile('d0').querySelector('.gs-open').focus(); await t.key('End'); await t.key('Home'); eq(document.activeElement.dataset.key, 'n:');
  const d1 = t.tile('d1').querySelector('.gs-open'); d1.focus(); d1.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  await t.key('F2'); const input = t.$('dialog.dialog input'); input.value = 'Otro'; await t.press('Guardar', 'dialog.dialog');
  await t.until(() => t.tile('d1').textContent.includes('Otro'));
  await t.key('Delete'); await t.until(() => !t.tile('d1')); eq(t.did('trash'), [[['d1']]]);
  await t.press('Deshacer', '.toasts'); await t.until(() => t.tile('d1'));
  await t.key('a', { ctrlKey: true }); eq(t.$$('.gs-tile.sel').length, 14);
  await t.key('z', { ctrlKey: true }); await t.key('b');
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
  eq(leaked, 0, 'atajos del lienzo');
  await t.key('Escape'); eq(t.$$('.gs-tile.sel').length, 0); assert(t.screen.open);
  await t.key('Escape'); assert(t.screen.open, 'Esc no saca de la página de entrada'); t.screen.hide();
  await t.key('b'); eq(leaked, 1, 'al cerrar vuelven');
  t.app.destroy();
});
test('dedo: mantener y arrastrar a una carpeta mueve; se puede deshacer', async () => {
  const t = await setup(), src = t.tile('d0'), [x, y] = t.mid(src), dst = t.$('.gs-folder[data-folder="f1"]'), [u, v] = t.mid(dst);
  t.ptr('pointerdown', src.querySelector('.gs-open'), x, y); await wait(420); assert(src.classList.contains('lift'));
  t.ptr('pointermove', window, x + 20, y - 20); await wait(40); assert(t.$('.gs-ghost'));
  t.ptr('pointermove', window, u, v); await t.until(() => dst.classList.contains('drop'), () => `el destino no reacciona en ${[u, v].map(Math.round)}: hay ${document.elementFromPoint(u, v)?.className}, caja ${JSON.stringify(dst.getBoundingClientRect())}`);
  t.ptr('pointerup', window, u, v); await t.until(() => t.did('move').length); eq(t.did('move')[0], [['d0'], 'f1']);
  await t.until(() => !t.$('.gs-ghost')); await t.press('Deshacer', '.toasts'); await t.until(() => t.lib.state.items[0].folder === null);
  eq(t.did('open').length, 0); await t.end();
});
test('dedo: moverse enseguida es desplazar; mantener quieto abre el menú', async () => {
  const t = await setup(), src = t.tile('d0').querySelector('.gs-open'), [x, y] = t.mid(src);
  t.ptr('pointerdown', src, x, y); t.ptr('pointermove', window, x, y - 40); await wait(700); assert(!t.$('.gs-ghost') && !t.$('.popover'));
  t.ptr('pointerup', window, x, y - 40);
  t.ptr('pointerdown', src, x, y); await wait(700); assert(t.$('.popover .menu')); t.ptr('pointerup', window, x, y); src.click(); await wait(40);
  eq(t.did('open').length, 0); eq(t.$$('.popover .menu-item').map((b) => b.querySelector('.grow').textContent), ['Abrir', 'Cambiar nombre', 'Duplicar', 'Mover a…', 'Versiones', 'Seleccionar', 'Eliminar']);
  t.app.ui.closePopover(); await t.end();
});
test('lápiz: un toque tembloroso abre, aunque el navegador lo anule o cambie a dedo', async () => {
  const t = await setup(), on = t.tile('d1').querySelector('.gs-open'), [x, y] = t.mid(on), opened = () => t.did('open').length;
  const touch = (type, tx, ty) => { const p = new Touch({ identifier: 1, target: on, clientX: tx, clientY: ty }); on.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [p], changedTouches: [p] })); };
  t.ptr('pointerdown', on, x, y, 'pen'); t.ptr('pointermove', on, x + 9, y - 6, 'pen'); t.ptr('pointerup', on, x + 9, y - 6, 'pen'); on.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x + 9, clientY: y - 6 })); eq(opened(), 1, 'un toque, una vez:');
  await wait(750);
  if (window.Touch && window.TouchEvent) {
    t.ptr('pointerdown', on, x, y, 'pen'); touch('touchstart', x, y); t.ptr('pointercancel', on, x, y, 'pen'); touch('touchmove', x + 8, y + 9); touch('touchend', x + 8, y + 9); eq(opened(), 2, 'anulado por el navegador:'); await wait(750);
    t.ptr('pointerdown', on, x, y, 'pen'); touch('touchstart', x, y); touch('touchmove', x, y - 60); t.ptr('pointercancel', on, x, y, 'pen'); touch('touchend', x, y - 60); eq(opened(), 2, 'desplazar no abre:');
  }
  t.ptr('pointerdown', on, x, y, 'pen'); t.ptr('pointermove', on, x, y + 50, 'pen'); t.ptr('pointerup', on, x, y + 50, 'pen'); eq(opened(), window.Touch ? 2 : 1, 'moverse no abre:');
  await wait(600); assert(!t.$('.popover'), 'ni deja un menú pendiente'); await t.end();
});
test('ratón: arrastrar una carpeta a otra, nunca dentro de sí misma', async () => {
  const t = await setup(), src = t.$('.gs-folder[data-folder="f1"]'); src.scrollIntoView({ block: 'start' }); const [x, y] = t.mid(src), dst = t.$('.gs-folder[data-folder="f4"]'), [u, v] = t.mid(dst);
  t.ptr('pointerdown', src.querySelector('.gs-open'), x, y, 'mouse'); t.ptr('pointermove', window, u, v, 'mouse'); await t.until(() => dst.classList.contains('drop'));
  t.ptr('pointerup', window, u, v, 'mouse'); await t.until(() => t.did('updateFolder').length); eq(t.did('updateFolder')[0], ['f1', { parent: 'f4' }]);
  await wait(150); await t.end();                      // el clic que sigue a un arrastre se descarta
});
test('selección múltiple: mover, duplicar y eliminar', async () => {
  const t = await setup(); await t.press('Seleccionar varios');
  for (const id of ['d1', 'd2']) t.tile(id).querySelector('.gs-open').click();
  eq(t.$('.gs-bar-count').textContent, '2'); await t.press('Mover a…', '.gs-actions'); await t.press('Cocina', 'dialog.dialog');
  await t.until(() => t.did('move').length); eq(t.did('move')[0], [['d1', 'd2'], 'f3']); assert(t.$('.gs-actions').hidden);
  t.tile('d1').querySelector('.gs-open').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); eq(t.$$('.gs-tile.sel').length, 1);
  t.tile('d4').querySelector('.gs-open').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); eq(t.$$('.gs-tile.sel').length, 4);
  await t.press('Eliminar', '.gs-actions'); await t.until(() => t.$$('.gs-tile[data-id]').length === 10); await t.end();
});
test('papelera: restaurar y eliminar para siempre con confirmación', async () => {
  const t = await setup(); t.lib.state.items[1].trashed = t.lib.state.items[2].trashed = true; t.lib.emit(); await wait(60);
  await t.press('Eliminados recientemente', '.gs-side'); eq(t.$$('.gs-tile').length, 2);
  t.tile('d1').querySelector('.gs-more').click(); await t.press('Restaurar', '.popover'); await t.until(() => !t.tile('d1')); eq(t.did('restore'), [[['d1']]]);
  t.tile('d2').querySelector('.gs-more').click(); await t.press('Eliminar para siempre', '.popover'); eq(t.did('destroy').length, 0);
  await t.press('Cancelar', 'dialog.dialog'); eq(t.did('destroy').length, 0);
  await t.press('Vaciar', '.gs-title'); await t.press('Eliminar para siempre', 'dialog.dialog'); await t.until(() => t.$('.gs-message')); eq(t.did('destroy'), [[['d2']]]); await t.end();
});
test('carpetas: entrar, migas, volver, crear dentro y eliminar sin perder dibujos', async () => {
  const t = await setup(); t.$('.gs-folder[data-folder="f1"] .gs-open').click(); await wait(30);
  eq(t.$('.gs-title h1').textContent, 'Arquitectura'); assert(t.$('.gs-title').textContent.includes('Encargos')); t.$('.gs-folder[data-folder="f2"] .gs-open').click(); await wait(30);
  eq(t.$$('.gs-crumb').map((c) => c.textContent), ['Mis dibujos', 'Arquitectura', 'Casa Ríos']); await t.key('Backspace'); eq(t.$('.gs-title h1').textContent, 'Arquitectura'); eq(document.activeElement.dataset.key, 'f:f2');
  await t.press('Nueva carpeta dentro', '.gs-title'); assert(t.$('dialog.dialog .primary').disabled); const i = t.$('dialog.dialog input'); i.value = 'Baño'; i.dispatchEvent(new Event('input')); await t.press('Crear carpeta', 'dialog.dialog');
  await t.until(() => t.did('createFolder').length); eq(t.did('createFolder')[0][0].parent, 'f1');
  await t.press('Más acciones de la carpeta', '.gs-title'); await t.press('Eliminar carpeta', '.popover'); await t.press('Eliminar carpeta', 'dialog.dialog');
  await t.until(() => t.did('deleteFolder').length); eq(t.$('.gs-title h1').textContent, 'Mis dibujos'); eq(t.lib.state.folders.find((f) => f.id === 'f2').parent, null); eq(t.lib.state.items.length, 14); await t.end();
});
test('buscar, vacío y borrar la búsqueda', async () => {
  const t = await setup(), s = t.$('.gs-search-input'), type = async (v) => { s.value = v; s.dispatchEvent(new Event('input')); await wait(150); };
  await type('arbol'); eq(t.$$('.gs-tile').length, 3, 'sin la de crear:'); await type('zzz'); assert(t.$('.gs-message').textContent.includes('Sin resultados')); await t.press('Borrar la búsqueda', '.gs-message'); eq(t.$$('.gs-tile[data-id]').length, 14); await t.end();
});
test('ordenar y agrupar se recuerda', async () => {
  const t = await setup(); await t.press('Ordenar y agrupar'); await t.press('Nombre', '.popover'); await t.press('Ascendente', '.popover'); eq(t.$('.gs-tile[data-id] .gs-name').textContent, 'Árbol');
  await t.press('Carpeta', '.popover'); assert(t.$$('.gs-group > h2').length === 4); eq(t.app.prefs.get('gallery:screen').group, 'folder'); t.app.ui.closePopover(); await t.end();
});
test('versiones: vista previa, copia y reemplazo con confirmación', async () => {
  const t = await setup(); t.tile('d0').querySelector('.gs-more').click(); await t.press('Versiones', '.popover'); await t.until(() => !t.$('.gs-preview-foot .primary')?.disabled);
  eq(t.$$('.gs-version').length, 4); const c = t.$('.gs-preview-cv'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let painted = 0; for (let i = 0; i < d.length; i += 4000) if (d[i] < 200) painted++; assert(painted > 10, 'la vista previa tiene dibujo');
  await t.press('Reemplazar el actual', 'dialog.dialog'); eq(t.did('restoreVersion').length, 0); await t.press('Cancelar', 'dialog.dialog:last-of-type'); eq(t.did('restoreVersion').length, 0);
  await t.press('Restaurar como copia', 'dialog.dialog'); await t.until(() => t.did('restoreVersion').length); eq(t.did('restoreVersion')[0], ['d0', 'v0', { asCopy: true }]); await t.until(() => !t.$('dialog.dialog')); await t.end();
});
test('errores: al cargar con reintento, y al actuar sin perder nada', async () => {
  const t = await setup({ fail: 'list' }); assert(t.$('.gs-message').textContent.includes('No se pudo abrir')); t.lib.state.fail = null; await t.press('Reintentar', '.gs-message'); await t.until(() => t.$$('.gs-tile[data-id]').length === 14);
  t.lib.state.fail = 'trash'; t.tile('d2').querySelector('.gs-more').click(); await t.press('Eliminar', '.popover'); await t.until(() => t.$('.toast.error')); assert(t.tile('d2')); await t.end();
});
test('importar: solo .masmelo y en la carpeta abierta', async () => {
  const t = await setup(); t.$('.gs-folder[data-folder="f4"] .gs-open').click(); await wait(30);
  const dt = new DataTransfer(); dt.items.add(new File(['{}'], 'Nube.masmelo')); dt.items.add(new File(['x'], 'foto.png'));
  t.$('.gs-body').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); await t.until(() => t.$$('.gs-name').some((n) => n.textContent === 'Nube')); eq(t.did('importFile').length, 1); eq(t.did('importFile')[0][1], { folder: 'f4' }); await t.end();
});
test('nuevo dibujo en la carpeta abierta; sin dibujos hay una invitación', async () => {
  const t = await setup({ count: 0, folders: false, current: null }); assert(t.$('.gs-message') && !t.$('.gs-blank'));
  await t.press('Nuevo dibujo', '.gs-message'); eq(t.did('create'), [[null]]); await t.end();
  const u = await setup(); u.$('.gs-folder[data-folder="f4"] .gs-open').click(); await wait(30); u.$('.gs-blank .gs-open').click(); eq(u.did('create'), [['f4']]); await u.end();
});
test('500 dibujos: abrir y refrescar sin atascos', async () => {
  const t0 = performance.now(), t = await setup({ count: 500 }), shown = performance.now() - t0; eq(t.$$('.gs-tile[data-id]').length, 500); const node = t.tile('d400');
  const t1 = performance.now(); await t.press('Seleccionar varios'); const paint = performance.now() - t1 - 60; assert(t.tile('d400') === node, 'reutiliza las tarjetas');
  assert(shown < 2500 && paint < 800, `mostrar ${shown.toFixed()} ms, repintar ${paint.toFixed()} ms`); await t.end();
});
