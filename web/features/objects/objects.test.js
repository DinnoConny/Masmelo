import { test, assert, eq, near, mount, drag, wait } from '../../tests/harness.js';
import { mapPoints, applyMatrix, matrixScale, polylineDistance, inflate, boundsOfPoints, strokePoints, STRIDE } from '../../core/geom.js';
import { parsePath, partsToItems, R, C, F } from './path.js';
import { definePack, search, mergePacks, cleanPack, packsOf, reorder, parseTags, restyle, capture, placement, planScale, settingsFor, fold } from './model.js';
import { createStore } from './store.js';
import { createSync } from './sync.js';
import { packToFile, packsFromFile } from './files.js';
import { BUILTIN } from './packs/index.js';

const fakeStroke = {
  draw(ctx, it) { ctx.strokeStyle = it.color; ctx.lineWidth = it.size; ctx.beginPath(); for (let i = 0; i < it.points.length; i += STRIDE) ctx.lineTo(it.points[i], it.points[i + 1]); ctx.stroke(); },
  bounds: (it) => inflate(boundsOfPoints(it.points), it.size / 2),
  transform: (it, m, { size } = {}) => ({ ...it, points: mapPoints(it.points, (x, y) => applyMatrix(m, x, y)), size: size ? it.size * matrixScale(m) : it.size }),
  hit: (it, x, y, tol) => polylineDistance(it.points, x, y) < it.size + tol,
};
async function start() {
  const app = await mount(['objects']);
  app.kinds.register('stroke', fakeStroke);
  app.tools.register({ id: 'brush' });
  const api = app.features.objects;
  await api.ready;
  api.panel.toggle(true);
  for (const p of api.export().packs) if (!p.deleted) api.import({ packs: [{ id: p.id, deleted: true, updatedAt: p.updatedAt + 1 }] });
  await wait(60);
  return { app, api, el: api.panel.el, $: (s) => api.panel.el.querySelector(s), $$: (s) => [...api.panel.el.querySelectorAll(s)] };
}
const line = (x = 0, y = 0, extra = {}) => ({ type: 'stroke', brush: 'pen', color: '#ff0000', opacity: 1, size: 2, smoothing: 0.3, points: strokePoints([[x, y], [x + 40, y + 20]]), ...extra });
const draw = (app, ...items) => { const ids = []; app.doc.commit('d', (tx) => { for (const i of items) ids.push(tx.put(i).id); }); return ids; };
const packOf = (id, updatedAt, name = id) => ({ id, name, description: '', createdAt: 1, updatedAt, objects: [] });
const center = (r) => [r.x + r.w / 2, r.y + r.h / 2];
const point = (el, type, x, y, props = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, buttons: 1, clientX: x, clientY: y, ...props }));

test('trazados: rectas, arcos, relativos y cierre', () => {
  const [sq] = parsePath('M0 0h10v10h-10z'); assert(sq.closed); eq(sq.pairs[0], [0, 0]); eq(sq.pairs.at(-1), [0, 0]);
  const [c] = parsePath(C(50, 50, 20)); for (const [x, y] of c.pairs) near(Math.hypot(x - 50, y - 50), 20, 0.05);
  const [q] = parsePath('M0 0Q50 100 100 0'); near(Math.max(...q.pairs.map((p) => p[1])), 50, 0.5);
  eq(parsePath('M0 0L10 0M5 5L9 9').length, 2);
  const r = partsToItems([R(0, 0, 30, 20), F(R(0, 0, 5, 5))]); eq(r.map((i) => i.brush), ['pen', 'fill']); eq(r[0].smoothing, 0); eq(r[0].points.length % STRIDE, 0);
});
test('paquetes incluidos: cantidades, ids únicos y cajas válidas', () => {
  const min = { formas: 20, flechas: 14, software: 26, interfaz: 24, personas: 16, muebles: 18, globos: 12, naturaleza: 12 }, seen = new Set();
  for (const def of BUILTIN) {
    const p = definePack(def);
    assert(p.objects.length >= min[p.id], `${p.id}: ${p.objects.length}`);
    for (const o of p.objects) {
      assert(!seen.has(o.id), o.id); seen.add(o.id);
      assert(o.items.length && o.items.every((i) => i.points.every(Number.isFinite)), o.id);
      assert(o.box.w > 0 && o.box.h > 0 && Math.max(o.box.w, o.box.h) < 300 * (def.unit ?? 1), `${o.id} ${JSON.stringify(o.box)}`);
    }
  }
});
test('muebles a tamaño real: la cama doble mide 160 × 200 cm a escala 1:1', () => {
  const p = definePack(BUILTIN.find((b) => b.id === 'muebles')), bed = p.objects[0], cm = 96 / 2.54;
  near(bed.box.w - bed.items[0].size, 160 * cm, 1); near(bed.box.h - bed.items[0].size, 200 * cm, 1);
  eq(planScale(0, null), 50); eq(planScale(0, { scale: [1, 100] }), 100); eq(planScale(20, { scale: [1, 100] }), 20);
  const m = placement(bed, p, { ...settingsFor(p), scale: 50 }, { zoom: 3, rot: 1, w: 800, h: 600 }, [0, 0]); near(m[0], 0.02, 1e-9); near(m[1], 0, 1e-9);
});
test('búsqueda sin tildes, por etiqueta y por varias palabras', () => {
  const packs = BUILTIN.map(definePack), names = (q) => search(packs, q).objects.map((r) => r.object.name);
  eq(fold('Árbol'), 'arbol'); eq(names('arbol')[0], 'Árbol'); assert(names('movil').includes('Móvil')); assert(names('docker').includes('Contenedor'));
  eq(names('base datos')[0], 'Base de datos'); eq(names('zzzz'), []); eq(names('  '), []); eq(search(packs, 'muebles').packs[0].id, 'muebles');
});
test('fusión por paquete: gana el más reciente y el borrado en empate', () => {
  const m = mergePacks([packOf('a', 5, 'viejo'), packOf('b', 9)], [packOf('a', 7, 'nuevo'), { id: 'b', deleted: true, updatedAt: 9 }, packOf('c', 1)]);
  eq(m.map((p) => p.name ?? 'X'), ['nuevo', 'X', 'c']);
  eq(mergePacks([{ id: 'b', deleted: true, updatedAt: 3 }], [packOf('b', 4)])[0].deleted, undefined);
});
test('limpieza de datos de fuera', () => {
  eq(cleanPack(null), null); eq(packsOf({ packs: 'no' }), []);
  const p = cleanPack({ id: 'x', name: 5, objects: [{ items: [{ type: 'stroke', points: [1, 2], size: 1 }] }, { name: 'ok', items: [line()] }, null] });
  eq(p.name, 'Paquete'); eq(p.objects.map((o) => o.name), ['ok']); assert(p.objects[0].box.w > 30);
  eq(parseTags(' a, b,,a ;c'), ['a', 'b', 'c']);
  const l = [{ id: 1 }, { id: 2 }, { id: 3 }]; eq(reorder(l, 3, 1).map((o) => o.id), [3, 1, 2]); eq(reorder(l, 1, null).map((o) => o.id), [2, 3, 1]);
});
test('pincel activo u original, sin convertir líneas abiertas en relleno', () => {
  const b = { brush: 'marker', color: '#00ff00', size: 9, opacity: 0.5 }, all = { type: true, size: true, color: true };
  const a = restyle(line(), all, b); eq([a.brush, a.color, a.size, a.opacity], ['marker', '#00ff00', 9, 0.5]);
  eq(restyle(line(), { type: false, size: false, color: false }, b), line());
  eq(restyle(line(), all, { ...b, brush: 'fill' }).brush, 'pen');
  const fill = restyle(line(0, 0, { brush: 'fill' }), all, b); eq([fill.brush, fill.size, fill.color], ['fill', 2, '#00ff00']);
});
test('tocar inserta en el centro, agrupado, seleccionado y en un solo paso', async () => {
  const { app, api } = await start();
  for (const zoom of [0.05, 1, 40]) {
    app.view.set({ cx: 400, cy: 300, zoom, rot: 0.6 });
    const ids = api.insert('software/servidor'), items = ids.map(app.doc.get), b = app.kinds.boundsOf(items);
    eq(new Set(items.map((i) => i.group)).size, 1); assert(items[0].group); eq(app.selection.size, ids.length);
    near(center(b)[0], 400, 12 / zoom); near(center(b)[1], 300, 12 / zoom);
    assert(b.w * zoom > 90 && b.w * zoom < 260, `tamaño en pantalla ${b.w * zoom}`);
    eq(items[0].color, app.style.get().color); near(items[0].size * zoom, { 0.05: 0.7, 1: 3, 40: 17 }[zoom], 3);
    app.doc.undo(); eq(app.doc.size, 0);
  }
  app.destroy();
});
test('panel: paquete, ficha, recientes, favoritos y búsqueda', async () => {
  const { app, api, $, $$ } = await start();
  $('[data-pack="formas"]').click(); eq($$('.obj-tile').length, 26);
  $('[data-id="formas/corazon"]').click(); assert(app.selection.size > 0); await wait(60);
  assert(!api.panel.open, 'al insertar se cierra Objetos'); api.panel.toggle(true);
  const canvas = $('[data-id="formas/corazon"] canvas').getContext('2d').getImageData(0, 0, 176, 176).data; assert(canvas.some((v) => v), 'miniatura vacía');
  app.prefs.set('objects:fav', { objects: ['formas/cubo'], packs: ['naturaleza'] });
  $('[aria-label="Volver a los paquetes"]').click(); await wait(60);
  eq($$('.obj-section h3').map((t) => t.textContent), ['Recientes', 'Favoritos', 'Mis paquetes', 'Incluidos']);
  eq($$('[data-pack]')[0].dataset.pack, 'naturaleza');
  const input = $('input[type=search]'); input.value = 'nevera'; input.dispatchEvent(new Event('input')); eq($$('.obj-tile').map((t) => t.dataset.id), ['muebles/nevera']);
  app.destroy();
});
test('arrastrar una ficha al lienzo inserta donde se suelta; con el dedo también', async () => {
  for (const pointerType of ['mouse', 'touch', 'pen']) {
    const { app, api, $ } = await start(), p = { pointerType };
    $('[data-pack="formas"]').click();
    const t = $('[data-id="formas/circulo"]'), r = t.getBoundingClientRect(), x = r.left + 20, y = r.top + 20;
    point(t, 'pointerdown', x, y, p);
    if (pointerType === 'pen') {
      point(t, 'pointermove', x - 15, y, p); assert(!app.root.querySelector('.obj-ghost'), 'arrastre involuntario');
    }
    point(t, 'pointermove', x - 30, y, p); assert(app.root.querySelector('.obj-ghost'), 'sin fantasma');
    point(t, 'pointermove', 150, 420, p); point(t, 'pointerup', 150, 420, p); t.click(); await wait(10);
    eq(app.doc.size, 1, pointerType); assert(!app.root.querySelector('.obj-ghost')); assert(!api.panel.open);
    const c = center(app.kinds.boundsOf(app.doc.all())); near(c[0], 150, 1); near(c[1], 420, 1); app.destroy();
  }
});
test('pulsación larga abre el menú y no inserta', async () => {
  const { app, $ } = await start(); $('[data-pack="formas"]').click();
  const t = $('[data-id="formas/rombo"]'), r = t.getBoundingClientRect();
  point(t, 'pointerdown', r.left + 9, r.top + 9, { pointerType: 'pen' }); await wait(520); point(t, 'pointerup', r.left + 9, r.top + 9, { pointerType: 'pen' }); t.click();
  assert(app.root.querySelector('.menu'), 'sin menú'); eq(app.doc.size, 0); app.ui.closePopover(); app.destroy();
});
test('guardar la selección, reemplazar, reordenar y volver a insertar', async () => {
  const { app, api, $, $$ } = await start();
  api.import({ packs: [packOf('mio', Date.now(), 'Mío')] }); await wait(60);
  const ids = draw(app, line(100, 100), line(100, 150, { color: '#0000ff' })); app.selection.set(ids);
  const a = api.addSelection('mio'); eq(a.items.length, 2); assert(!('layer' in a.items[0]) && !('id' in a.items[0])); near(a.box.x, -a.box.w / 2);
  app.selection.set([ids[0]]); const b = api.addSelection('mio'); await wait(60);
  $('[data-pack="mio"]').click(); eq($$('.obj-tile').map((t) => t.dataset.id), [a.id, b.id]); assert(!$('.obj-add').disabled);
  const inserted = api.insert(a.id).map(app.doc.get); eq(inserted.map((i) => i.color), ['#ff0000', '#0000ff']);
  api.panel.toggle(true);
  const [A, B] = $$('.obj-tile'), ra = A.getBoundingClientRect(), rb = B.getBoundingClientRect();
  point(B, 'pointerdown', rb.left + 30, rb.top + 30); point(B, 'pointermove', rb.left + 10, rb.top + 30); point(B, 'pointermove', ra.left + 10, ra.top + 30); assert(A.classList.contains('before'));
  point(B, 'pointerup', ra.left + 10, ra.top + 30); await wait(60); eq($$('.obj-tile').map((t) => t.dataset.id), [b.id, a.id]);
  app.destroy();
});
test('arrastrar la selección hasta el panel la guarda y no la mueve', async () => {
  const { app, api, $, el } = await start(); const log = [];
  api.import({ packs: [packOf('soltar', Date.now())] }); await wait(60); $('[data-pack="soltar"]').click();
  app.input.intercept(() => ({ onMove: () => {}, onUp: () => log.push('up'), onCancel: () => log.push('cancel') }), 50);
  app.selection.set(draw(app, line(100, 100))); const r = el.getBoundingClientRect(), o = app.stage.getBoundingClientRect();
  const path = [[120, 110], [200, 200], [r.left - o.left + 60, r.top - o.top + 120]];
  await drag(app, path, { up: false }); assert(el.classList.contains('drop'), 'sin resaltar'); point(app.stage, 'pointerup', r.left + 60, r.top + 120, { pointerId: 1, pointerType: 'pen' });
  eq(log[0], 'cancel'); eq(api.export().packs.find((p) => p.id === 'soltar').objects.length, 1); assert(!el.classList.contains('drop')); app.destroy();
});
test('se guarda en IndexedDB y el borrado deja lápida', async () => {
  const dbName = `masmelo-objects-test-${Date.now()}`, s = createStore({ dbName });
  const p = s.put({ id: 'p', name: 'Uno', objects: [] }), q = s.put({ ...p, name: 'Dos' }); assert(q.updatedAt > p.updatedAt); s.put({ id: 'z', name: 'Z', objects: [] }); s.remove('z'); await s.saved(); s.close();
  const t = createStore({ dbName }); await t.ready; eq(t.list().map((x) => x.name), ['Dos']); assert(t.all().find((x) => x.id === 'z').deleted); t.close(); indexedDB.deleteDatabase(dbName);
});
test('sincroniza dos dispositivos, propaga borrados y reintenta', async () => {
  let server = null, fail = true;
  const remote = { get: async () => { if (fail) throw new Error('sin red'); return server && JSON.parse(server); }, set: async (k, v) => { eq(k, 'objects'); server = JSON.stringify(v); } };
  const names = ['a', 'b'].map((n) => `masmelo-objects-test-${n}-${Date.now()}`), [A, B] = await Promise.all(names.map((dbName) => createStore({ dbName })));
  const a = createSync(A, remote, { delay: 10, retry: 40 }), b = createSync(B, remote, { delay: 10, retry: 40 });
  A.put({ id: 'x', name: 'De A', objects: [] }); eq(await a.sync(), false); fail = false; await wait(120); assert(server, 'no reintentó');
  B.put({ id: 'y', name: 'De B', objects: [] }); await wait(60); await a.sync(); eq(A.list().length, 2); eq(B.list().length, 2);
  A.remove('x'); await wait(60); await b.sync(); eq(B.list().map((p) => p.name), ['De B']);
  a.stop(); b.stop(); A.close(); B.close(); names.forEach((n) => indexedDB.deleteDatabase(n));
});
test('exportar e importar un paquete con una imagen', async () => {
  const { app } = await start();
  const c = document.createElement('canvas'); c.width = c.height = 4; const blob = await new Promise((r) => c.toBlob(r)), { id } = await app.assets.put(blob);
  const pack = { ...packOf('img', 3, 'Con imagen'), objects: [{ id: 'o', name: 'Foto', tags: ['t'], box: { x: 0, y: 0, w: 4, h: 4 }, items: [{ type: 'image', asset: id, w: 4, h: 4, m: [1, 0, 0, 1, 0, 0] }] }] };
  const json = JSON.parse(JSON.stringify(await packToFile(pack, app.assets))); assert(json.images[id].startsWith('data:image/png'));
  const [back] = await packsFromFile(json, app.assets); eq(back.objects[0].items[0].asset, id); eq(back.name, 'Con imagen');
  let error = null; try { await packsFromFile({ hola: 1 }, app.assets); } catch (e) { error = e; } assert(error); app.destroy();
});
test('ancho de 2 a 6 columnas con el teclado, orden y tecla O', async () => {
  const { app, api, $ } = await start(), grip = $('.obj-grip'), key = (k) => grip.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  for (let i = 0; i < 6; i++) key('ArrowLeft'); eq(grip.getAttribute('aria-valuenow'), '6'); for (let i = 0; i < 6; i++) key('ArrowRight'); eq(grip.getAttribute('aria-valuenow'), '2');
  eq(app.commands.keysOf(app.commands.get('objects.toggle')), ['o']); app.commands.run('objects.toggle'); assert(!api.panel.open); app.destroy();
});
test('captura diminuta conserva el detalle', async () => {
  const { app } = await start(); const o = capture([line(0, 0, { points: strokePoints([[1, 1], [1.00012, 1.00005]]), size: 0.00001 })], { kinds: app.kinds });
  near(o.items[0].points[STRIDE] - o.items[0].points[0], 0.00012, 1e-8); app.destroy();
});

test('trazar una flecha de lado a lado, mover, girar, borrar y deshacer en un paso', async () => {
  const app = await mount(['ink', 'selection', 'objects']), api = app.features.objects, { doc } = app;
  const [left] = api.insert('formas/rectangulo', [200, 350]), [right] = api.insert('formas/circulo', [620, 350]);
  api.panel.toggle(true); api.panel.el.querySelector('[aria-label="Trazar una flecha"]').click();
  assert(!api.panel.open); eq(app.tools.active.id, 'connector');
  const ports = api.anchors(), a = ports.find((p) => p.id === left && p.port === 1), b = ports.find((p) => p.id === right && p.port === 3);
  eq(ports.length, 8); near(a.x, 272); near(a.y, 350);
  await drag(app, [[a.x + 5, 346], [450, 370], [b.x - 4, 350]], { type: 'mouse' });
  eq(app.tools.active.id, 'edit');
  const ids = app.selection.ids, items = () => ids.map(doc.get), points = () => api.endpoints(items());
  eq(ids.length, 2); eq(items()[0].connector.a.id, left); eq(items()[0].connector.b.id, right);
  near(points()[0][0], a.x); near(points()[1][0], b.x);
  doc.commit('Girar', (tx) => tx.put(app.kinds.transform(doc.get(left), [0, 1, -1, 0, 550, 150])));
  near(points()[0][0], 200); near(points()[0][1], 422);
  doc.undo(); near(points()[0][0], 272); doc.redo(); near(points()[0][0], 200);
  doc.commit('Borrar', (tx) => tx.del(right)); eq(items()[0].connector.b, null); near(points()[1][0], b.x);
  doc.undo(); eq(items()[0].connector.b.id, right);
  doc.commit('Mover solo la flecha', (tx) => items().forEach((it) => tx.put(app.kinds.transform(it, [1, 0, 0, 1, 10, 10]))));
  eq([items()[0].connector.a, items()[0].connector.b], [null, null]); near(points()[0][0], 210);
  app.destroy();
});

test('cada conector conserva origen y destino, aunque la punta esté en otra capa', async () => {
  const { app, api } = await start();
  for (const { name, id } of definePack(BUILTIN.find((p) => p.id === 'flechas')).objects) {
    if (['Ciclo', 'Bifurcación'].includes(name)) continue;
    const ids = api.connect(id, { x: 100, y: 220 }, { x: 610, y: 400 });
    const pair = api.endpoints(ids.map(app.doc.get).reverse()); assert(pair, id);
    near(pair[0][0], 100, 0.01, name); near(pair[0][1], 220, 0.01, name);
    near(pair[1][0], 610, 0.01, name); near(pair[1][1], 400, 0.01, name);
  }
  app.destroy();
});

test('quitar una capa libera el extremo y deshacer recupera el enlace', async () => {
  const { app, api } = await start(), { doc } = app;
  const [target] = api.insert('formas/cuadrado', [200, 350]);
  doc.commit('Otra capa', (tx) => {
    tx.layers([...doc.layers, { id: 'otra', name: 'Otra', visible: true, opacity: 1 }]);
    tx.put({ ...doc.get(target), layer: 'otra' });
  });
  const [wire] = api.connect('flechas/linea', api.anchors()[1], { x: 620, y: 340 });
  doc.commit('Borrar capa', (tx) => tx.layers(doc.layers.filter((l) => l.id !== 'otra')));
  eq(doc.get(wire).connector.a, null);
  doc.undo(); eq(doc.get(wire).connector.a.id, target);
  app.destroy();
});

test('guardar y reinsertar un diagrama conserva enlaces internos sin referencias al original', async () => {
  const { app, api } = await start();
  api.import({ packs: [packOf('diagrama', Date.now())] });
  const [target] = api.insert('formas/cuadrado', [200, 350]);
  const link = api.connect('flechas/linea', api.anchors()[1], { x: 600, y: 350 });
  app.selection.set([target, ...link]);
  const saved = api.addSelection('diagrama');
  const [copy, wire] = api.insert(saved.id, [420, 150]).map(app.doc.get);
  eq(wire.connector.id, wire.id); eq(wire.connector.a.id, copy.id); assert(copy.id !== target);
  app.destroy();
});
test('con tinta y selección reales: insertar, guardar arrastrando al panel y volver a insertar a otro zoom', async () => {
  const app = await mount(['ink', 'selection', 'objects']), api = app.features.objects;
  if (!app.features.ink?.make || !app.features.selection?.addAction) return app.destroy();
  await api.ready; api.panel.toggle(true); api.import({ packs: [packOf('real', Date.now())] }); await wait(60);
  api.panel.el.querySelector('[data-pack="real"]').click();
  const ids = api.insert('formas/cuadrado', [200, 350]); api.panel.toggle(true);
  const before = app.kinds.boundsOf(ids.map(app.doc.get)), r = api.panel.el.getBoundingClientRect(), o = app.stage.getBoundingClientRect();
  assert(app.features.selection, 'sin selección'); eq(app.doc.get(ids[0]).smoothing, 0);
  await drag(app, [[200, 350], [260, 340], [r.left - o.left + 60, r.top - o.top + 130]], { up: false, type: 'mouse' });
  assert(api.panel.el.classList.contains('drop'), 'sin resaltar');
  point(app.stage, 'pointerup', r.left + 60, r.top + 130, { pointerId: 1 }); await wait(60);
  const saved = api.export().packs.find((p) => p.id === 'real').objects; eq(saved.length, 1);
  eq(app.kinds.boundsOf(ids.map(app.doc.get)), before, 'la selección se movió');
  app.view.set({ zoom: 20 }); const again = api.insert(saved[0].id).map(app.doc.get), b = app.kinds.boundsOf(again);
  assert(b.w * 20 > 90 && b.w * 20 < 260, `${b.w * 20}`); app.destroy();
});
