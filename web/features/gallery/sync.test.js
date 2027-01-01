// Cliente y servidor de verdad. Cada base de datos local hace de un dispositivo. Se ejecuta con «dev.py test-sync».
import { test as register, assert, eq, wait } from '../../tests/harness.js';
import { device, box, until, picture, closeAll } from './testkit.js';
import { openStore } from './store.js';

// Solo tiene sentido servido por server/: en el servidor de desarrollo no registra pruebas.
const real = location.pathname.endsWith('/sync-run.html');
// Red controlable: 'ok' · 'off' (no sale) · 'mute' (llega, pero la respuesta se pierde)
let net = 'ok';
const realFetch = window.fetch;
if (real) window.fetch = async (...a) => {
  if (net === 'off') throw new TypeError('sin red');
  const res = await realFetch(...a);
  if (net === 'mute') throw new TypeError('respuesta perdida');
  return res;
};
const test = (name, fn) => real && register(name, async () => { try { await fn(); } finally { net = 'ok'; await closeAll(); } });
const api = async (method, path, value) => { const r = await realFetch(`/api${path}`, { method, body: value && JSON.stringify(value) }); return r.json(); };
const full = (id) => api('GET', `/drawings/${id}`);
const synced = (d) => until(async () => (await d.g.sync.now()) && d.g.sync.state.id === 'saved', 'no termina de subir');
const on = async (d, id) => { await until(async () => (await d.lib.list()).some((x) => x.id === id), 'no llega a la lista'); await d.lib.open(id); };

test('lo dibujado llega al servidor y al otro dispositivo, en vivo y en los dos sentidos', async () => {
  const pc = await device(), id = (pc.put(box(10)), pc.g.current()); await synced(pc);
  eq((await full(id)).items.map((i) => i.x), [10]);
  const tablet = await device(); await on(tablet, id); eq(tablet.xs(), [10]);
  await wait(300);
  const it = pc.put(box(20)); await until(() => tablet.xs().length === 2, 'no llega por SSE', 4000);
  tablet.put(box(30)); tablet.del(it.id); await tablet.lib.rename(id, 'Patio');
  await until(() => pc.xs().join() === '10,30' && pc.doc.meta.name === 'Patio', 'no vuelve al PC', 4000);
  await pc.close(); await tablet.close();
});
test('sin conexión se sigue dibujando; al volver se mezcla y nadie pierde nada', async () => {
  const pc = await device(), same = pc.put(box(1)), id = pc.g.current(); await synced(pc);
  const tablet = await device(); await on(tablet, id);
  net = 'off';
  for (let i = 0; i < 30; i++) { pc.put(box(100 + i)); tablet.put(box(500 + i)); }
  pc.put({ ...same, y: 77 }); await pc.g.flush(); await tablet.g.flush();
  await tablet.g.sync.now(); eq(tablet.g.sync.state.id, 'offline'); assert(tablet.g.sync.state.text.startsWith('Guardado en este dispositivo.'));
  const db = tablet.db; await tablet.close();                // se cierra la app sin conexión
  net = 'ok'; await synced(pc);
  const again = await device(db); eq(again.g.current(), id); await synced(again); await synced(pc); await until(() => pc.doc.size === 61 && again.doc.size === 61, 'no convergen');
  eq(pc.xs(), again.xs()); eq(again.doc.get(same.id).y, 77); eq((await full(id)).items.length, 61); await pc.close(); await again.close();
});
test('si se pierde la respuesta no se repite el cambio', async () => {
  const pc = await device(), it = pc.put(box(1)), id = pc.g.current(); await synced(pc); const { rev } = await full(id);
  pc.put({ ...it, x: 2 }); await pc.g.flush(); net = 'mute'; await wait(900); net = 'ok';
  // El primer envío llegó aunque el cliente no lo sepa; otro dispositivo cambia lo mismo después.
  await until(async () => (await full(id)).rev > rev, 'no llegó');
  await api('PATCH', `/drawings/${id}`, { opId: 'ajeno', puts: [{ ...it, x: 3 }] });
  await synced(pc); eq((await full(id)).items[0].x, 3); await until(() => pc.xs()[0] === 3, 'no recibe el cambio'); await pc.close();
});
test('lo pendiente gana a lo remoto hasta que se confirma', async () => {
  const pc = await device(), it = pc.put(box(1)), id = pc.g.current(); await synced(pc);
  await api('PATCH', `/drawings/${id}`, { opId: 'r1', puts: [{ ...it, x: 50 }, { ...it, id: 'nuevo', x: 60 }] });
  pc.put({ ...it, x: 2 }); await synced(pc); eq(pc.xs(), [2, 60]); eq((await full(id)).items.map((i) => i.x).sort(), [2, 60]); await pc.close();
});
test('capas creadas a la vez en dos dispositivos se conservan', async () => {
  const pc = await device(); pc.put(box(1)); const id = pc.g.current(); await synced(pc); const tablet = await device(); await on(tablet, id);
  net = 'off';
  for (const [d, n] of [[pc, 'A'], [tablet, 'B']]) { d.app.doc.commit('capa', (tx) => { tx.layers([...d.doc.layers, { id: `capa${n}`, name: n, visible: true, locked: false, opacity: 1, auto: null }]); tx.put(box(n === 'A' ? 2 : 3, 0, { layer: `capa${n}` })); }); await d.g.flush(); }
  net = 'ok'; await synced(pc); await synced(tablet); await synced(pc);
  for (const d of [pc, tablet]) { await until(() => d.doc.layers.length === 3, 'falta una capa'); eq(d.xs(), [1, 2, 3]); assert([...d.doc.all()].every((i) => d.doc.layer(i.layer))); }
  await pc.close(); await tablet.close();
});
test('imágenes y miniaturas llegan al otro dispositivo y sirven sin conexión', async () => {
  const pc = await device(), { id: asset } = await pc.app.assets.put(await picture('#123456')); pc.put(box(1, 1, { asset })); await pc.g.flush(); const id = pc.g.current();
  await pc.g.show(); await until(async () => (await pc.lib.list()).find((d) => d.id === id)?.thumb, 'sin miniatura'); await synced(pc);
  const tablet = await device(); await on(tablet, id); await synced(tablet); await until(async () => (await tablet.lib.list()).find((d) => d.id === id)?.thumb, 'no baja la miniatura');
  net = 'off'; assert((await tablet.app.assets.blob(asset))?.size > 20, 'no está sin conexión'); net = 'ok'; await pc.close(); await tablet.close();
});
test('carpetas, papelera y borrado definitivo', async () => {
  const pc = await device(); pc.put(box(1)); const id = pc.g.current(), f = await pc.lib.createFolder({ name: 'Obra' }), g = await pc.lib.createFolder({ name: 'Baños', parent: f }); await pc.lib.move([id], g); await synced(pc);
  const tablet = await device(); await on(tablet, id); await synced(tablet); eq((await tablet.lib.list()).find((d) => d.id === id).folder, g); eq((await tablet.lib.folders()).find((x) => x.id === g).parent, f);
  await tablet.lib.deleteFolder(g); await synced(tablet); await synced(pc); eq((await pc.lib.list()).find((d) => d.id === id).folder, f); assert(!(await pc.lib.folders()).some((x) => x.id === g));
  await pc.lib.trash([id]); await synced(pc); await synced(tablet); assert((await tablet.lib.list()).find((d) => d.id === id).trashed);
  await pc.lib.destroy([id]); await synced(pc); await synced(tablet); await until(async () => !(await tablet.lib.list()).some((d) => d.id === id), 'sigue en el otro dispositivo'); assert(tablet.g.current() !== id);
  await pc.close(); await tablet.close();
});
test('un dibujo eliminado en otro sitio vuelve si aquí tenía cambios sin subir', async () => {
  const pc = await device(); pc.put(box(1)); const id = pc.g.current(); await synced(pc); net = 'off'; pc.put(box(2)); await pc.g.flush();
  await api('DELETE', `/drawings/${id}`); await api('DELETE', `/drawings/${id}?permanent=1`); net = 'ok'; await synced(pc);
  eq((await full(id)).items.map((i) => i.x).sort(), [1, 2]); await pc.close();
});
test('si el servidor vuelve a una copia antigua, el dispositivo repone lo que falta', async () => {
  const pc = await device(), it = pc.put(box(1)); pc.put(box(2)); const id = pc.g.current(); await synced(pc); const db = pc.db; await pc.close();
  // Mismo efecto que restaurar una copia: al servidor le falta un trazo y su identificador es otro.
  await api('PATCH', `/drawings/${id}`, { opId: 'atras', dels: [it.id] }); const s = openStore(db); await s.setState('epoch', 'anterior'); await s.update('drawings', id, (r) => ({ ...r, rev: 900 })); await s.close();
  const again = await device(db); await synced(again); eq((await full(id)).items.map((i) => i.x).sort(), [1, 2]); eq(again.xs(), [1, 2]); await again.close();
});
test('un cambio que el servidor rechaza no bloquea a los demás y se avisa', async () => {
  const pc = await device(); pc.put(box(1)); const id = pc.g.current(); await synced(pc); const warn = console.warn; console.warn = () => {};
  pc.app.doc.commit('mezcla', (tx) => { for (let i = 0; i < 9; i++) tx.put(box(10 + i)); tx.put({ ...box(99), id: 'id con espacios' }); });
  await pc.g.flush(); await until(async () => { await pc.g.sync.now(); return pc.g.sync.state.label === 'Sin subir'; }, 'no avisa'); eq((await full(id)).items.length, 10); console.warn = warn; await pc.close();
});
test('muchos elementos suben por partes', async () => {
  const pc = await device(), pad = Array.from({ length: 300 }, (_, i) => i * 1.37); pc.app.doc.commit('muchos', (tx) => { for (let i = 0; i < 1500; i++) tx.put(box(i, 0, { points: pad })); });
  const id = pc.g.current(); await synced(pc); eq((await full(id)).items.length, 1500); const tablet = await device(); await on(tablet, id); eq(tablet.doc.size, 1500); await pc.close(); await tablet.close();
});
test('historial: ver, restaurar como copia y reemplazar', async () => {
  const pc = await device(); pc.app.doc.commit('muchos', (tx) => { for (let i = 0; i < 25; i++) tx.put(box(i)); }); const id = pc.g.current(); await synced(pc);
  pc.app.doc.commit('borrar', (tx) => { for (const i of [...pc.doc.all()]) tx.del(i.id); }); await synced(pc);
  const versions = await pc.lib.versions(id);
  eq((await pc.lib.versionDoc(id, versions[0].id)).items.length, 25);
  const copy = await pc.lib.restoreVersion(id, versions[0].id, { asCopy: true }); await pc.lib.open(copy); eq(pc.doc.size, 25);
  await pc.lib.open(id); await pc.lib.restoreVersion(id, versions[0].id); await until(() => pc.doc.size === 25, 'no reemplaza');
  await pc.close();
});
test('los datos sueltos no se pisan entre dispositivos', async () => {
  const a = await api('PUT', '/kv/objects', { value: ['a'], expected: 0 }); eq(typeof a.updatedAt, 'number'); assert((await api('PUT', '/kv/objects', { value: ['b'], expected: 0 })).error); eq((await api('GET', '/kv/objects')).value, ['a']);
});
