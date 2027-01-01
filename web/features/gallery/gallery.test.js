// Guardado en el dispositivo, sin servidor.
import { test, assert, eq, wait } from '../../tests/harness.js';
import { device, box, newDb, until, picture } from './testkit.js';
import * as M from './merge.js';
import { crc32, zip, pack } from './files.js';
import { frame } from './thumbs.js';
import { openStore } from './store.js';
import { createRouter, drawing, formatRoute, memoryWindow, parseRoute } from './route.js';
import { ALL, inFolder } from './screen-model.js';

test('reglas: lo pendiente se une y al fallar vuelve sin pisar lo nuevo', () => {
  const a = M.addPending(M.emptyPending(), { puts: [{ id: '1', v: 1 }, { id: '2', v: 1 }], meta: { name: 'a' } });
  M.addPending(a, { dels: ['2'] }); eq(M.packPending(a), { puts: [{ id: '1', v: 1 }], dels: ['2'], meta: { name: 'a' } });
  const b = M.addPending(M.emptyPending(), { puts: [{ id: '2', v: 2 }], meta: { name: 'b' } });
  eq(M.packPending(M.restorePending(b, a)), { puts: [{ id: '2', v: 2 }, { id: '1', v: 1 }], dels: [], meta: { name: 'b' } });
});
test('reglas: capas, carpetas, nombres, imágenes y estado', () => {
  const l = (id) => ({ id });
  eq(M.joinLayers([l('a')], [l('a'), l('b'), l('c')], new Set(['c'])).map((x) => x.id), ['a', 'c']);
  eq(M.parentsFirst([{ id: 'c', parent: 'b' }, { id: 'b', parent: 'a' }, { id: 'a', parent: null }]).map((f) => f.id), ['a', 'b', 'c']);
  eq(M.parentsFirst([{ id: 'x', parent: 'y' }, { id: 'y', parent: 'x' }]).length, 2);
  eq(M.freeName('A', ['A', 'A 2']), 'A 3');
  const h = 'ab'.repeat(32); eq(M.assetIds([{ asset: h, points: [1] }, { alpha: { mask: 'cd'.repeat(16) } }]), [h, 'cd'.repeat(16)]);
  eq(M.remapAssets([{ asset: h }], new Map([[h, 'z']])), [{ asset: 'z' }]);
  eq(M.describe({ server: 'ok', outbox: 1 }).id, 'saving'); eq(M.describe({ server: 'ok', outbox: 0 }).id, 'saved');
  eq(M.describe({ server: 'down', outbox: 3 }).id, 'offline'); eq(M.describe({ server: 'ok', outbox: 0, bad: 1 }).id, 'error'); eq(M.describe({ server: 'none', outbox: 9 }).id, 'local');
  assert(M.backoff(20) <= 75000 && M.backoff(0, 0) >= 750);
  const f = frame({ x: 0, y: 0, w: 1000, h: 10 }, null); assert(f.w / f.h < 1.71);
  eq(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});
test('lo dibujado sigue al volver a abrir, con su vista y su nombre', async () => {
  const a = await device(), one = a.put(box(10)); a.put(box(60)); a.put(box(110)); a.del(one.id);
  a.doc.undo(); a.doc.undo();                        // vuelve «one» y se va el de 110
  await a.lib.rename(a.g.current(), 'Mi casa');
  const id = a.g.current(); await a.close();
  const b = await device(a.db); eq(b.g.current(), id); eq(b.xs(), [10, 60]); eq(b.doc.meta.name, 'Mi casa');
  eq(b.app.root.querySelector('.gallery-name').value, 'Mi casa');
  b.app.view.set({ cx: 77, cy: 5, zoom: 2, rot: 0.3 }); await b.lib.create(); await b.lib.open(id); eq(b.app.view.get(), { cx: 77, cy: 5, zoom: 2, rot: 0.3 }); await b.close();
});
test('cerrar la página antes de los 250 ms no pierde el último trazo', async () => {
  const a = await device(); a.put(box(1)); await a.g.flush(); a.put(box(2));
  window.dispatchEvent(new Event('pagehide'));
  const key = Object.keys(localStorage).find((k) => k.includes(a.db)); assert(key, 'no dejó la copia síncrona');
  const saved = localStorage.getItem(key); await a.g.flush(); eq(localStorage.getItem(key), null, 'la copia sobra tras escribir'); await a.close();
  // Como si IndexedDB no hubiera llegado: se quita el trazo del almacén y se repone la copia.
  const s = openStore(a.db), { rows } = await s.read(a.g.current()); await s.del('items', [a.g.current(), rows.find((r) => r.data.x === 2).id]); await s.close();
  localStorage.setItem(`masmelo:journal:${a.db}:otra`, saved); localStorage.setItem(`masmelo:journal:${a.db}:rota`, '{"ba');
  const b = await device(a.db); eq(b.xs(), [1, 2]); eq(Object.keys(localStorage).filter((k) => k.includes(a.db)), []); await b.close();
});
test('los cambios derivados y remotos no se guardan como propios', async () => {
  const a = await device(), it = a.put(box(5)); await a.g.flush();
  a.app.events.emit('doc:change', { puts: [{ ...it, x: 999 }], dels: [], removed: [], meta: false, origin: 'refresh' });
  a.app.doc.applyRemote({ puts: [{ ...it, id: 'r', x: 888 }] }); await a.g.flush(); await a.close();
  const b = await device(a.db); eq(b.xs(), [5]); await b.close();
});
test('dos pestañas con el mismo dibujo acaban iguales', async () => {
  const a = await device(), it = a.put(box(0)); await a.g.flush();
  const b = await device(a.db); eq(b.g.current(), a.g.current());
  for (let i = 1; i <= 12; i++) { a.put(box(i * 10)); b.put(box(i * 10 + 5)); a.put({ ...a.doc.get(it.id), y: i }); b.put({ ...b.doc.get(it.id), y: 100 + i }); await wait(i % 3 ? 5 : 120); }
  a.del(it.id); await a.g.flush(); await b.g.flush();
  await until(() => a.doc.size === 24 && b.doc.size === 24, 'no convergen'); eq(a.xs(), b.xs());
  const y = (d) => [...d.doc.all()].map((i) => [i.id, i.y]).sort(); eq(y(a), y(b));
  await a.close(); await b.close(); const c = await device(a.db); eq(c.doc.size, 24); await c.close();
});
test('cambiar de dibujo guarda antes y no mezcla', async () => {
  const a = await device(); a.put(box(1)); const first = a.g.current();
  const second = await a.lib.create({ name: 'Otro' }); eq(a.doc.size, 0); a.put(box(2)); a.lib.open(first); await until(() => a.g.current() === first); eq(a.xs(), [1]);
  await a.lib.open(second); eq(a.xs(), [2]); eq((await a.lib.list()).map((d) => d.name).sort(), ['Otro', 'Sin título']); await a.close();
});
test('otro módulo puede cargar un dibujo y queda guardado', async () => {
  const a = await device(); a.put(box(1)); const old = a.g.current();
  a.doc.load({ name: 'Cargado', layers: [{ id: 'L', name: 'x', visible: true, opacity: 1 }], items: [{ id: 'i', layer: 'L', z: 1, ...box(7) }] });
  await a.g.flush(); const id = a.g.current(); assert(id !== old); await a.lib.open(old); eq(a.xs(), [1]); await a.lib.open(id); eq(a.xs(), [7]); await a.close();
});
test('papelera, duplicar, mover y carpetas', async () => {
  const a = await device(); a.put(box(1)); await a.g.flush(); const id = a.g.current();
  const copy = await a.lib.duplicate(id); eq((await a.lib.list()).find((d) => d.id === copy).name, 'Sin título (copia)');
  const f = await a.lib.createFolder({ name: 'Casa', description: 'planos' }), g = await a.lib.createFolder({ name: 'Cocina', parent: f });
  await a.lib.move([id, copy], g); await a.lib.deleteFolder(g); eq((await a.lib.list()).map((d) => d.folder), [f, f]); eq((await a.lib.folders()).map((x) => x.name), ['Casa']);
  let refusedLoop = false; await a.lib.updateFolder(f, { parent: f }).catch(() => { refusedLoop = true; }); assert(refusedLoop);
  await a.lib.trash([id]); assert(![id, copy].includes(a.g.current())); eq(a.doc.size, 0, 'al eliminar el abierto queda un lienzo en blanco:'); eq((await a.lib.list()).length, 2, 'que no se guarda:'); assert((await a.lib.list()).find((d) => d.id === id).trashed);
  await a.lib.restore([id]); assert(!(await a.lib.list()).find((d) => d.id === id).trashed);
  await a.lib.trash([id, copy]); assert(![id, copy].includes(a.g.current())); await a.lib.destroy([id, copy]); eq((await a.lib.list()).filter((d) => d.trashed).length, 0); await a.close();
});
test('imágenes y miniatura sobreviven al cierre', async () => {
  const a = await device(), { id } = await a.app.assets.put(await picture('#3f6b57')); a.put(box(1, 1, { asset: id }));
  await a.g.flush(); await a.g.show(); await a.g.home.idle(); assert((await a.lib.list())[0].thumb, 'sin miniatura al volver');
  const size = (await (await fetch((await a.lib.list())[0].thumb)).blob()).size; assert(size > 50); await a.close();
  const b = await device(a.db); assert((await b.app.assets.blob(id)).size > 20, 'la imagen no está'); await b.close();
});
test('importar crea un dibujo nuevo y no pisa el que existe', async () => {
  const a = await device(newDb(), ['export', 'gallery']); a.put(box(3)); await a.g.flush(); const id = a.g.current();
  const pic = await picture('#7a5c94'), { id: asset } = await a.app.assets.put(pic);
  const file = new File([await pack({ ...a.doc.toJSON(), items: [{ id: 'viejo', layer: 'perdida', z: 1, ...box(9), asset: 'e'.repeat(64) }] }, [['e'.repeat(64), pic]])], 'x.masmelo');
  const made = await a.g.importFile(file); assert(made !== id); eq(a.g.current(), made); eq(a.xs(), [9]); eq([...a.doc.all()][0].asset, asset);
  await a.lib.open(id); eq(a.xs(), [3]);
  let bad = false; await a.g.importFile(new File(['hola'], 'x.masmelo')).catch(() => { bad = true; }); assert(bad); eq((await a.lib.list()).length, 2); await a.close();
});
test('el zip local es correcto', async () => {
  const z = await zip([{ name: 'ñ.txt', data: new Blob(['hola']) }, { name: 'b', data: new Blob(['']) }]), v = new DataView(await z.arrayBuffer());
  eq(v.getUint32(0, true), 0x04034b50); eq(v.getUint16(v.byteLength - 12, true), 2); eq(v.getUint32(v.getUint32(v.byteLength - 6, true), true), 0x02014b50);
});
test('si el dispositivo no deja guardar se dice y al arreglarse se guarda todo', async () => {
  const a = await device(); a.put(box(1)); await a.g.flush();
  const real = IDBDatabase.prototype.transaction, log = console.error; console.error = () => {};
  IDBDatabase.prototype.transaction = () => { throw new DOMException('lleno', 'QuotaExceededError'); };
  a.put(box(2)); eq(await a.g.flush(), false); eq(a.g.sync.state.id, 'error'); a.put(box(3));
  IDBDatabase.prototype.transaction = real; console.error = log; eq(await a.g.flush(), true); assert(a.g.sync.state.id !== 'error'); await a.close();
  const b = await device(a.db); eq(b.xs(), [1, 2, 3]); await b.close();
});
test('sin servidor lo dice en voz baja', async () => {
  const a = await device(); a.put(box(1)); await a.g.flush(); await until(() => a.g.sync.state.text.includes('no hay servidor'));
  eq([a.g.sync.state.id, a.g.sync.state.label], ['local', 'En este dispositivo']); await a.close();
});

// Entrar y salir ----------------------------------------------------------------

test('dirección: cada lugar tiene la suya y Atrás sube un nivel', async () => {
  for (const r of [ALL, { type: 'trash', id: null }, inFolder('f1'), drawing('d1')]) eq(parseRoute(formatRoute(r)).type, r.type);
  eq(parseRoute('#d=../x').type, 'all'); eq(parseRoute('#otra').type, 'all');
  const seen = [], win = memoryWindow(), parent = (r) => (r.type === 'folder' && r.id === 'b' ? inFolder('a') : ALL);
  const r = createRouter({ win, parent, onRoute: async (to) => { seen.push(formatRoute(to)); } }); await r.start();
  await r.go(inFolder('a')); await r.go(inFolder('b')); await r.go(drawing('x')); eq(win.location.hash, '#d=x');
  win.history.back(); await wait(20); win.history.back(); await wait(20); win.history.back(); await wait(20);
  eq(seen, ['', '#f=a', '#f=b', '#d=x', '#f=b', '#f=a', '']); r.stop();
  const direct = memoryWindow('#d=x'), q = createRouter({ win: direct, parent, onRoute: async () => {} }); await q.start(); await q.up(); eq(direct.location.hash, '', 'sin nada detrás también sube:');
  await q.go(inFolder('a')); await q.go(drawing('x')); direct.history.pushState(null, '', '#d=y'); direct.history.replaceState({ masmelo: 3 }, '', '#d=y'); q.stop();
  const typed = createRouter({ win: direct, parent, onRoute: async () => {} }); await typed.start(); direct.history.back(); await wait(40); eq(direct.location.hash, '#f=a', 'de un dibujo no se vuelve a otro:'); typed.stop();
});
test('un dibujo nuevo sin tocar no se guarda; con contenido o con nombre, sí', async () => {
  const a = await device(), { home } = a.g, stored = async () => (await a.lib.list()).map((d) => d.name);
  await a.g.show(); eq(await stored(), []);
  await home.create(null); const blank = a.g.current(); a.app.view.set({ cx: 9, cy: 9, zoom: 2, rot: 0 }); await a.g.show(); eq(await stored(), [], 'intacto:');
  await home.nav.open(blank); eq([home.view, a.doc.size], [blank, 0], 'adelante vuelve al mismo lienzo en blanco:'); await a.g.show(); eq(await stored(), []);
  await home.nav.open('noexiste'); eq(home.view, null, 'un id desconocido:'); eq(await stored(), []);
  await home.create(null); a.put(box(4)); await a.g.show(); eq(await stored(), ['Sin título']);
  await home.create(null); await a.lib.rename(a.g.current(), 'Ideas'); await a.g.show(); eq((await stored()).sort(), ['Ideas', 'Sin título']);
  await home.create(null); const it = a.put(box(5)); a.del(it.id); await a.g.show(); eq((await stored()).length, 3, 'tuvo contenido, así que se conserva:'); await a.close();
});
test('abrir varios seguidos: gana el último y cada uno conserva lo suyo', async () => {
  const a = await device(), ids = [];
  for (const x of [1, 2, 3]) { ids.push(await a.lib.create({ name: `D${x}` })); a.put(box(x)); }
  await a.g.show();
  a.g.home.router.go(drawing(ids[0])); a.g.home.router.go(drawing(ids[1])); a.g.home.router.go(drawing(ids[2])); a.g.home.router.go(drawing(ids[0])); await a.g.home.idle();
  eq([a.g.current(), a.g.home.view], [ids[0], ids[0]]); eq(a.xs(), [1]);
  for (const [i, id] of ids.entries()) { await a.lib.open(id); eq(a.xs(), [i + 1]); } await a.close();
});
test('si no se puede guardar, no se cambia de dibujo', async () => {
  const a = await device(); a.put(box(1)); await a.g.flush(); const id = a.g.current(), other = await a.lib.create({ name: 'Otro' }); await a.lib.open(id);
  const real = IDBDatabase.prototype.transaction, log = console.error; console.error = () => {};
  a.put(box(2)); IDBDatabase.prototype.transaction = function (s, m, ...r) { if (m === 'readwrite') throw new DOMException('lleno', 'QuotaExceededError'); return real.call(this, s, m, ...r); };
  let failed = false; await a.lib.open(other).catch(() => { failed = true; }); IDBDatabase.prototype.transaction = real; console.error = log;
  assert(failed); eq(a.g.current(), id); eq(a.xs(), [1, 2]); await a.g.flush(); await a.lib.open(other); await a.lib.open(id); eq(a.xs(), [1, 2]); await a.close();
});
