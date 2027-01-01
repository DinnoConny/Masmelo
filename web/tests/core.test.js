import { test, assert, eq, near, mount, drag, pixel, wait } from './harness.js';
import { boundsOfPoints, mapPoints, applyMatrix, polylineDistance, inflate } from '../core/geom.js';
import { rebaseLayers } from '../core/doc.js';
import { createAssets } from '../core/assets.js';
import { createEmitter } from '../core/util.js';
import { createStyle, defaultSlots } from '../core/tools.js';
import { createInput } from '../core/input.js';
import { lean, penClue, learnFingers } from '../core/contact.js';
import { createView } from '../core/view.js';

test('la goma anterior migra sin perder tamaño ni modificar otros accesos', () => {
  const slots = defaultSlots();
  slots[6] = { ...slots[6], tool: 'brush', brush: 'mask-hard', size: 120 };
  slots[1] = { ...slots[1], tool: 'brush', brush: 'mask-soft', size: 52 };
  const prefs = new Map([['slots', slots], ['slot', 6], ['penEraser', 'mask'], ['penButton', 'select']]);
  const style = createStyle({ prefs });
  eq([style.get().tool, style.get().brush, style.get().size], ['slice', null, 120]);
  eq([style.slots[1].tool, style.slots[1].size], ['slice', 52]);
  eq([prefs.get('penEraser'), prefs.get('penButton')], ['slice', 'select']);
});

// Tipo y herramienta mínimos para probar el núcleo sin módulos.
function addLine(app, log = []) {
  app.kinds.register('linea', {
    draw(ctx, it) { ctx.fillStyle = it.color; ctx.fillRect(it.x, it.y, it.w, it.h); },
    bounds: (it) => ({ x: it.x, y: it.y, w: it.w, h: it.h }),
    transform: (it, m) => { const [x, y] = applyMatrix(m, it.x, it.y); return { ...it, x, y }; },
    hit: () => true,
  });
  app.tools.register({ id: 't', onDown: (e) => log.push(['down', e.x, e.y]), onMove: (e) => log.push(['move', e.x, e.y]), onUp: () => log.push(['up']), onCancel: () => log.push(['cancel']) });
  app.tools.register({ id: 'select', onDown: () => log.push(['select']), onUp: () => log.push(['select-up']) });
  app.tools.activate('t');
  return log;
}
const box = (x, y, color = '#ff0000') => ({ type: 'linea', x, y, w: 40, h: 40, color });

test('commit, deshacer y rehacer', async () => {
  const app = await mount(); addLine(app);
  let it; app.doc.commit('a', (tx) => { it = tx.put(box(10, 10)); });
  app.doc.commit('b', (tx) => tx.put({ ...it, x: 50 }));
  eq(app.doc.get(it.id).x, 50); app.doc.undo(); eq(app.doc.get(it.id).x, 10);
  app.doc.undo(); eq(app.doc.size, 0); app.doc.redo(); app.doc.redo(); eq(app.doc.get(it.id).x, 50);
  app.destroy();
});
test('los cambios dependientes se guardan, deshacen y rehacen juntos sin repetir el cálculo', async () => {
  const app = await mount(); addLine(app);
  const { doc, events } = app;
  let calls = 0;
  events.on('doc:beforecommit', ({ tx, puts, dels }) => {
    calls++;
    if (puts.has('a')) tx.put({ ...box(tx.get('a').x + 10, 20), id: 'b' });
    if (dels.has('a')) tx.del('b');
  });
  doc.commit('crear', (tx) => tx.put({ ...box(5, 20), id: 'a' }));
  eq(doc.get('b').x, 15);
  doc.commit('mover', (tx) => tx.put({ ...tx.get('a'), x: 50 }));
  eq(doc.get('b').x, 60);
  doc.undo(); eq(doc.get('b').x, 15);
  doc.redo(); eq(doc.get('b').x, 60);
  doc.commit('quitar', (tx) => tx.del('a')); eq(doc.size, 0);
  doc.undo(); eq(doc.size, 2); eq(calls, 3);
  app.destroy();
});
test('los cambios con la misma clave se unen en un paso', async () => {
  const app = await mount(); addLine(app);
  let it; app.doc.commit('a', (tx) => { it = tx.put(box(0, 0)); });
  for (let i = 1; i < 5; i++) app.doc.commit('mover', (tx) => tx.put({ ...app.doc.get(it.id), x: i }), { merge: 'm' });
  app.doc.undo(); eq(app.doc.get(it.id).x, 0); app.destroy();
});
test('borrar una capa se lleva sus elementos y deshacer los trae', async () => {
  const app = await mount(); addLine(app);
  const first = app.doc.layers[0];
  app.doc.commit('capa', (tx) => tx.layers([...app.doc.layers, { ...first, id: 'L2', name: 'Dos' }]));
  app.doc.commit('a', (tx) => tx.put({ ...box(0, 0), layer: 'L2' }));
  app.doc.commit('del', (tx) => tx.layers([first])); eq(app.doc.size, 0);
  app.doc.undo(); eq(app.doc.size, 1); eq(app.doc.layers.length, 2); app.destroy();
});
test('pinta, mueve la cámara y borra', async () => {
  const app = await mount(); addLine(app);
  let it; app.doc.commit('a', (tx) => { it = tx.put(box(100, 100)); });
  eq((await pixel(app, 120, 120)).slice(0, 3), [255, 0, 0]);
  app.view.panBy(200, 50); await app.scene.settled();
  eq((await pixel(app, 320, 170)).slice(0, 3), [255, 0, 0]); eq((await pixel(app, 120, 120))[3], 0);
  app.doc.commit('d', (tx) => tx.del(it.id)); eq((await pixel(app, 320, 170))[3], 0); app.destroy();
});
test('opacidad de capa', async () => {
  const app = await mount(); addLine(app);
  app.doc.commit('a', (tx) => tx.put(box(100, 100)));
  app.doc.commit('o', (tx) => tx.layers(app.doc.layers.map((l) => ({ ...l, opacity: 0.5 }))));
  near((await pixel(app, 120, 120))[3], 128, 3); app.destroy();
});
test('cámara: pantalla ↔ mundo con giro y zoom', async () => {
  const app = await mount(); app.view.set({ cx: 33, cy: -7, zoom: 2.5, rot: 0.7 });
  const [x, y] = app.view.toWorld(123, 456), [sx, sy] = app.view.toScreen(x, y); near(sx, 123); near(sy, 456);
  app.view.zoomAt(123, 456, 3); const q = app.view.toScreen(x, y); near(q[0], 123); near(q[1], 456); app.destroy();
});
test('el lápiz llega a la herramienta y mantener pulsado selecciona', async () => {
  const app = await mount(); const log = addLine(app);
  await drag(app, [[10, 10], [60, 60]]); eq(log.map((l) => l[0]), ['down', 'move', 'up']);
  log.length = 0; await drag(app, [[10, 10]], { pause: 600 }); eq(log.map((l) => l[0]), ['down', 'cancel', 'select', 'select-up']);
  eq(app.tools.active.id, 't'); app.destroy();
});
test('dos dedos deshacen y pellizcar amplía', async () => {
  const app = await mount(); addLine(app); app.prefs.set('fingerAction', 'draw');
  app.doc.commit('a', (tx) => tx.put(box(0, 0)));
  const t = { type: 'touch' };
  await drag(app, [[300, 300]], { ...t, id: 11, up: false }); await drag(app, [[400, 300]], { ...t, id: 12, up: true });
  app.stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 11, pointerType: 'touch' })); eq(app.doc.size, 0);
  await drag(app, [[300, 300]], { ...t, id: 11, up: false });
  await drag(app, [[400, 300], [420, 300], [460, 300], [500, 300]], { ...t, id: 12 }); assert(app.view.zoom > 1.3, `zoom ${app.view.zoom}`); app.destroy();
});
test('geometría', async () => {
  const p = [0, 0, .5, 0, 0, 0, 10, 0, .5, 0, 0, 1]; eq(boundsOfPoints(p), { x: 0, y: 0, w: 10, h: 0 });
  near(polylineDistance(p, 5, 3), 3); eq(mapPoints(p, (x, y) => [x + 1, y])[6], 11); eq(inflate({ x: 0, y: 0, w: 1, h: 1 }, 1).w, 3);
});

// ── Documento ───────────────────────────────────────────────────────────────
const addLayer = (app, patch) => { const l = { ...app.doc.layers[0], auto: null, ...patch }; app.doc.commit('capa', (tx) => tx.layers([...app.doc.layers, l])); return l; };
const setLayer = (app, id, patch, opts) => app.doc.commit('capa', (tx) => tx.layers(app.doc.layers.map((l) => (l.id === id ? { ...l, ...patch } : l))), opts);

test('deshacer un cambio de capas respeta lo que llegó de otro dispositivo y lo que no se deshace', async () => {
  const app = await mount(); addLine(app); const { doc } = app, a = doc.layers[0].id;
  setLayer(app, a, { opacity: 0.5 });
  doc.applyRemote({ meta: { name: 'Remoto', layers: [...doc.layers, { ...doc.layers[0], id: 'R', name: 'De fuera', opacity: 1 }] }, puts: [{ id: 'r1', locked: false, group: null, z: 1, ...box(0, 0), layer: 'R' }] });
  setLayer(app, a, { visible: false }, { undo: false });
  doc.undo(); eq(doc.layer(a).opacity, 1); eq(doc.layer(a).visible, false); eq(doc.meta.name, 'Remoto'); assert(doc.layer('R')); eq(doc.size, 1);
  doc.redo(); eq(doc.layer(a).opacity, 0.5); assert(doc.layer('R')); app.destroy();
});
test('mezcla de listas de capas: altas, bajas y orden', async () => {
  const L = (...ids) => ids.map((id) => ({ id })), ids = (l) => l.map((x) => x.id).join('');
  eq(ids(rebaseLayers(L('a', 'b', 'R'), L('a', 'b'), L('a'))), 'aR'); eq(ids(rebaseLayers(L('a', 'R'), L('a'), L('b', 'a'))), 'baR');
  eq(ids(rebaseLayers(L('R', 'a', 'b'), L('a', 'b'), L('b', 'a'))), 'Rba'); eq(ids(rebaseLayers(L('a'), L('a', 'b'), L('b', 'a'))), 'a'); eq(ids(rebaseLayers(L('a'), L('a', 'b'), L('b'))), 'a');
});
test('lo que borró otro dispositivo no resucita al deshacer, y ese paso vacío se salta', async () => {
  const app = await mount(); addLine(app); const { doc } = app; let a, b;
  doc.commit('a', (tx) => { a = tx.put(box(0, 0)); }); doc.commit('b', (tx) => { b = tx.put(box(50, 0)); }); doc.commit('mover', (tx) => tx.put({ ...b, x: 90 }));
  doc.applyRemote({ dels: [b.id] }); doc.undo(); eq(doc.get(b.id), null); eq(doc.size, 0); eq(doc.canUndo, false); app.destroy();
});
test('nada queda en una capa que no existe', async () => {
  const app = await mount(); addLine(app); const { doc } = app, first = doc.layers[0]; addLayer(app, { id: 'L2' }); let it;
  doc.commit('a', (tx) => { it = tx.put({ ...box(0, 0), layer: 'L2' }); }); doc.commit('del', (tx) => tx.del(it.id));
  doc.applyRemote({ meta: { layers: [first] } }); doc.undo(); eq(doc.get(it.id).layer, first.id);
  doc.commit('vacía', (tx) => tx.layers([])); eq(doc.layers.length, 1); eq(doc.size, 0); app.destroy();
});
test('orden z: dentro de una transacción, al reemplazar y en bloque', async () => {
  const app = await mount(); addLine(app); const { doc } = app, id = doc.layers[0].id, made = [];
  doc.commit('a', (tx) => { made.push(tx.put({ ...box(0, 0), z: 50 }), tx.put(box(0, 0))); }); assert(made[1].z > 50);
  doc.commit('b', (tx) => { for (let i = 0; i < 200; i++) made.push(tx.put(box(i, 0))); });
  const sane = () => { const l = doc.list(id); eq(l.length, doc.size); for (let i = 1; i < l.length; i++) assert(l[i - 1].z <= l[i].z); for (const it of l) assert(doc.get(it.id) === it); };
  sane(); doc.commit('c', (tx) => tx.put({ ...made[1], z: 200.5 })); sane(); doc.commit('d', (tx) => { for (const it of made.slice(50, 150)) tx.put({ ...it, z: -it.z }); }); sane();
  doc.commit('e', (tx) => { tx.del(made[3].id); tx.put({ ...made[4], x: 7 }); }); sane(); while (doc.canUndo) { doc.undo(); if (doc.size) sane(); } while (doc.canRedo) { doc.redo(); sane(); } app.destroy();
});
test('capas automáticas: una por familia en la misma transacción y en su sitio', async () => {
  const app = await mount(); addLine(app); const { doc } = app, autos = () => doc.layers.map((l) => l.auto ?? l.id).join(' ');
  doc.commit('a', (tx) => { for (const f of ['pen', 'fill', 'pen']) tx.put({ ...box(0, 0), layer: doc.layerFor(tx, f, f) }); }); eq(autos(), 'fill pen'); eq(doc.size, 3);
  addLayer(app, { id: 'mia' });
  for (const f of ['measure', 'marker', 'otra', 'images', 'text']) doc.commit('b', (tx) => tx.put({ ...box(0, 0), layer: doc.layerFor(tx, f, f) }));
  eq(autos(), 'images fill marker pen text measure otra mia'); app.destroy();
});
test('refresh recrea elementos sin historial ni fecha', async () => {
  const app = await mount(); addLine(app); const { doc } = app; let it, got; doc.commit('a', (tx) => { it = tx.put(box(0, 0)); });
  const at = doc.meta; app.events.on('doc:change', (c) => { got = c; }); doc.refresh([it.id, 'no']);
  eq([got.origin, got.puts.length, got.removed.length, got.dirty], ['refresh', 1, 1, { x: 0, y: 0, w: 40, h: 40 }]); assert(doc.get(it.id) !== it); eq(doc.get(it.id), it); assert(doc.meta === at);
  doc.undo(); eq(doc.size, 0); app.destroy();
});

// ── Pintado ─────────────────────────────────────────────────────────────────
const red = async (app, x, y) => (await pixel(app, x, y)).slice(0, 3).join() === '255,0,0';
const alphaAt = async (app, x, y) => (await pixel(app, x, y))[3];

test('desplazar reaprovecha el búfer y lo que asoma se pinta', async () => {
  const app = await mount(); addLine(app); app.doc.commit('a', (tx) => { for (let x = -2000; x < 3000; x += 100) tx.put(box(x, 100)); });
  for (let i = 0; i < 40; i++) { app.view.panBy(-23.4, 1.3); if (i % 5 === 0) await wait(8); }
  const [sx, sy] = app.view.toScreen(1620, 120); assert(await red(app, sx, sy)); const [ex, ey] = app.view.toScreen(1660, 120); eq(await alphaAt(app, ex, ey), 0);
  app.view.set({ rot: 0.6, zoom: 2 }); const [rx, ry] = app.view.toScreen(app.view.center[0] - (app.view.center[0] % 100) + 20, 120); if (rx > 0 && rx < 800 && ry > 0 && ry < 600) assert(await red(app, rx, ry)); app.destroy();
});
test('zona sucia con la vista girada; dibujar y borrar a mitad de un repintado largo', async () => {
  const app = await mount(); addLine(app); app.view.set({ rot: 0.7 }); let it; app.doc.commit('a', (tx) => { it = tx.put(box(380, 280)); tx.put(box(440, 280, '#0000ff')); });
  assert(await red(app, 400, 300)); app.doc.commit('d', (tx) => tx.del(it.id)); eq(await alphaAt(app, 400, 300), 0);
  const slow = app.kinds.get('linea'), draw = slow.draw; slow.draw = (...a) => { const t = performance.now() + 1; while (performance.now() < t); draw(...a); };
  let many; app.doc.commit('b', (tx) => { many = Array.from({ length: 60 }, (_, i) => tx.put(box(300 + i, 200))); });
  app.scene.redraw(); await wait(25); app.doc.commit('c', (tx) => { tx.del(many[59].id); tx.put(box(500, 400)); }); const [x, y] = app.view.toScreen(520, 420), [gx, gy] = app.view.toScreen(398.5, 220);
  assert(await red(app, x, y)); eq(await alphaAt(app, gx, gy), 0); app.destroy();
});
test('máscara provisional, capa aislada y elementos ocultos', async () => {
  const app = await mount(); addLine(app); const k = app.kinds.get('linea'); k.composite = (it) => it.mix ?? 'source-over'; const { doc, scene } = app, L1 = doc.layers[0].id; addLayer(app, { id: 'L2' });
  let a; doc.commit('a', (tx) => { a = tx.put({ ...box(100, 100), layer: L1 }); tx.put({ ...box(200, 100, '#00ff00'), layer: 'L2' }); });
  const hole = { ...box(90, 90), id: 'g', w: 200, h: 100, mix: 'destination-out' }, zone = { x: 90, y: 90, w: 200, h: 100 };
  scene.setVirtual('L2', hole, zone); eq(await alphaAt(app, 220, 120), 0); assert(await red(app, 120, 120), 'solo afecta a su capa');
  scene.setVirtual('L2', null, zone); eq(await alphaAt(app, 220, 120), 255);
  doc.commit('v', (tx) => tx.del(doc.list('L2')[0].id)); scene.setVirtual('L2', { ...box(300, 300), id: 'v' }, { x: 300, y: 300, w: 40, h: 40 }); assert(await red(app, 320, 320), 'capa vacía'); scene.setVirtual('L2', null, { x: 300, y: 300, w: 40, h: 40 });
  scene.setHidden([a.id]); eq(await alphaAt(app, 120, 120), 0); scene.setHidden([]); assert(await red(app, 120, 120)); app.destroy();
});
test('setHidden repinta solo lo que cambia', async () => {
  const app = await mount(); addLine(app); let a, b; app.doc.commit('a', (tx) => { a = tx.put(box(100, 100)); b = tx.put(box(500, 400)); }); await app.scene.settled();
  const drawn = [], k = app.kinds.get('linea'), draw = k.draw; k.draw = (c, it, e) => { drawn.push(it.id); draw(c, it, e); };
  app.scene.setHidden([a.id]); app.scene.setHidden([a.id, b.id]); await app.scene.settled(); eq(drawn, []); app.scene.setHidden([a.id]); await app.scene.settled(); eq(drawn, [b.id]); app.destroy();
});
test('atenuar capas tiene una clave por módulo y se multiplican', async () => {
  const app = await mount(); addLine(app); app.doc.commit('a', (tx) => tx.put(box(100, 100)));
  app.scene.setLayerAlpha(() => 0.5); app.scene.setLayerAlpha(() => 0.5, 'selection'); near(await alphaAt(app, 120, 120), 64, 3);
  app.scene.setLayerAlpha(null, 'selection'); near(await alphaAt(app, 120, 120), 128, 3); app.scene.setLayerAlpha(null); eq(await alphaAt(app, 120, 120), 255); app.destroy();
});
test('fondos por orden de id; exportar con matriz y fondos elegidos', async () => {
  const app = await mount(); addLine(app); const order = [];
  for (const id of ['20-b', '10-a', '15-c']) app.scene.underlay(id, () => order.push(id)); await app.scene.settled(); eq(order.slice(-3), ['10-a', '15-c', '20-b']);
  app.doc.commit('a', (tx) => tx.put(box(100, 100))); const ctx = document.createElement('canvas').getContext('2d'); ctx.canvas.width = ctx.canvas.height = 100;
  order.length = 0; app.scene.renderTo(ctx, { rect: { x: 100, y: 100, w: 100, h: 100 }, scale: 1, background: false, underlays: ['20-b', '10-a'] }); eq(order, ['10-a', '20-b']); eq(ctx.getImageData(20, 20, 1, 1).data[0], 255);
  order.length = 0; ctx.clearRect(0, 0, 100, 100); app.scene.renderTo(ctx, { matrix: [0, 1, -1, 0, 150, -90], background: false }); eq(order, []); eq(ctx.getImageData(30, 30, 1, 1).data[0], 255); eq(ctx.getImageData(70, 30, 1, 1).data[3], 0); app.destroy();
});
test('un elemento dañado o de un tipo que aún no existe no detiene el pintado', async () => {
  const app = await mount(); addLine(app); app.kinds.register('roto', { draw() {}, bounds() { return null; }, transform: (i) => i, hit: () => false });
  app.doc.commit('a', (tx) => { tx.put({ type: 'roto' }); tx.put({ type: 'tarde', x: 200 }); tx.put(box(100, 100)); }); assert(await red(app, 120, 120));
  app.kinds.register('tarde', { ...app.kinds.get('linea'), bounds: () => ({ x: 1, y: 1, w: 1, h: 1 }) }); eq(app.kinds.bounds([...app.doc.all()].find((i) => i.type === 'tarde')).x, 1); app.destroy();
});
test('cambiar el tamaño no deja la pantalla en blanco; zoom extremo', async () => {
  const app = await mount(); addLine(app); app.doc.commit('a', (tx) => tx.put(box(380, 280))); assert(await red(app, 400, 300));
  app.root.style.width = '600px'; app.scene.resize(); const c = app.stage.querySelector('.cv-base'); eq([...c.getContext('2d').getImageData(300 * app.scene.dpr, 300 * app.scene.dpr, 1, 1).data][0], 255);
  app.view.set({ zoom: 200 }); assert(await red(app, 300, 300)); app.view.set({ zoom: 0.005 }); await app.scene.settled(); app.view.set({ zoom: 1 }); assert(await red(app, 300, 300)); app.destroy();
});

// ── Entrada ─────────────────────────────────────────────────────────────────
const fire = (app, name, x, y, o = {}) => app.stage.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'pen', buttons: name === 'pointerup' ? 0 : 1, button: 0, pressure: 0.5, clientX: x, clientY: y, ...o }));
const finger = { pointerType: 'touch', pointerId: 21 };

test('la palma apoyada no mueve la cámara ni roba el trazo del lápiz', async () => {
  const app = await mount(); const log = addLine(app); app.prefs.set('fingerAction', 'pan'); app.prefs.set('holdMs', 60); app.prefs.set('holdAction', 'select');
  fire(app, 'pointerdown', 300, 300, finger); fire(app, 'pointerdown', 100, 100); fire(app, 'pointermove', 150, 100); const at = app.view.center;
  fire(app, 'pointermove', 340, 340, finger); await wait(120); eq(app.view.center, at); fire(app, 'pointerup', 150, 100); eq(log.map((l) => l[0]), ['down', 'move', 'up']); app.destroy();
});
test('un roce a mitad de un trazo de dedo no lo cancela; si desplazó, soltar no deshace', async () => {
  const app = await mount(); const log = addLine(app); app.prefs.set('fingerAction', 'draw'); app.doc.commit('a', (tx) => tx.put(box(0, 0)));
  fire(app, 'pointerdown', 100, 100, finger); fire(app, 'pointermove', 200, 100, finger); await wait(400); fire(app, 'pointerdown', 400, 400, { ...finger, pointerId: 22 }); fire(app, 'pointerup', 400, 400, { ...finger, pointerId: 22 }); fire(app, 'pointerup', 200, 100, finger);
  eq(log.map((l) => l[0]), ['down', 'move', 'up']); app.prefs.set('fingerAction', 'pan');
  fire(app, 'pointerdown', 100, 100, finger); fire(app, 'pointermove', 200, 100, finger); fire(app, 'pointerdown', 400, 400, { ...finger, pointerId: 22 }); fire(app, 'pointerup', 400, 400, { ...finger, pointerId: 22 }); fire(app, 'pointerup', 200, 100, finger); eq(app.doc.size, 1); app.destroy();
});
test('el segundo dedo no hace saltar la vista que el primero ya desplazó', async () => {
  const app = await mount(); addLine(app); app.prefs.set('fingerAction', 'pan'); const two = { ...finger, pointerId: 22 };
  fire(app, 'pointerdown', 100, 300, finger); fire(app, 'pointermove', 300, 300, finger); fire(app, 'pointerdown', 500, 300, two); const [x] = app.view.toScreen(0, 0);
  fire(app, 'pointermove', 501, 300, two); fire(app, 'pointermove', 301, 300, finger); near(app.view.toScreen(0, 0)[0], x, 3); near(app.view.zoom, 1, 0.02); app.destroy();
});
test('soltar fuera de la ventana termina el trazo; perder el foco no lo corta', async () => {
  const app = await mount(); const log = addLine(app), mouse = { pointerType: 'mouse' };
  fire(app, 'pointerdown', 100, 100, mouse); window.dispatchEvent(new Event('blur')); fire(app, 'pointermove', 150, 100, mouse); fire(app, 'pointermove', 180, 100, { ...mouse, buttons: 0 });
  eq(log.map((l) => l[0]), ['down', 'move', 'up']); eq(app.input.busy, false); app.destroy();
});
test('un toque cancelado no cuenta, y una herramienta que falla no deja puesta la temporal', async () => {
  const app = await mount(); addLine(app); app.prefs.set('fingerAction', 'pan'); let taps = 0; app.events.on('input:tap', () => taps++);
  fire(app, 'pointerdown', 100, 100, finger); fire(app, 'pointercancel', 100, 100, finger); eq(taps, 0); fire(app, 'pointerdown', 100, 100, finger); fire(app, 'pointerup', 100, 100, finger); eq(taps, 1);
  app.prefs.set('penButton', 'rota'); app.tools.register({ id: 'rota', onUp() { throw new Error('a propósito'); } }); const err = console.error; console.error = () => {};
  fire(app, 'pointerdown', 9, 9, { buttons: 2 }); eq(app.tools.active.id, 'rota'); fire(app, 'pointerup', 9, 9); console.error = err; eq(app.tools.active.id, 't');
  app.prefs.set('penButton', 'none'); fire(app, 'pointerdown', 9, 9, { buttons: 2 }); eq(app.input.busy, false); app.destroy();
});
test('inclinación y rumbo iguales con y sin altitudeAngle', async () => {
  const app = await mount(); addLine(app); let ev; app.tools.register({ id: 'x', onDown: (e) => { ev = e; } }); app.tools.activate('x');
  fire(app, 'pointerdown', 9, 9, { tiltX: 45, tiltY: 45 }); near(ev.tilt, 0.608, 0.02); near(ev.azimuth, Math.PI / 4, 0.02); app.input.cancel(); fire(app, 'pointerdown', 9, 9); near(ev.tilt, 0); app.destroy();
});

// ── Lápiz que el navegador informa mal (Firefox en Android) ─────────────────
const asTouch = { pointerType: 'touch' }, wide = { pointerType: 'touch', width: 26, height: 26 };
/** TouchEvent de reserva; no todos los navegadores de escritorio tienen el constructor. */
function touchEvent(app, name, x, y, { id = 5, force = 0.6, radius = 1 } = {}) {
  const t = { identifier: id, clientX: x, clientY: y, force, radiusX: radius, radiusY: radius }, e = new Event(name, { bubbles: true, cancelable: true }), gone = name === 'touchend' || name === 'touchcancel';
  Object.defineProperties(e, { changedTouches: { value: [t] }, touches: { value: gone ? [] : [t] } });
  app.stage.dispatchEvent(e); return e;
}
/** Herramienta que apunta los trazos: [{ pts: [[x, y]], end, press, tilts }]. */
async function scribe(prefs = {}) {
  const app = await mount(), strokes = [], all = []; let s = null;
  const add = (ev) => { for (const c of ev.coalesced ?? [ev]) { s.pts.push([c.sx, c.sy]); s.press.push(c.pressure); s.tilts.push(c.tilt); all.push(c); } };
  app.tools.register({ id: 'scribe', holdable: false, onDown(ev) { s = { pts: [], press: [], tilts: [], end: null, type: ev.pointerType }; strokes.push(s); add(ev); }, onMove: add, onUp(ev) { s.end = 'up'; all.push(ev); }, onCancel() { s.end = 'cancel'; } });
  app.tools.activate('scribe'); app.prefs.set('penSeen', true);
  for (const [k, v] of Object.entries(prefs)) app.prefs.set(k, v);
  return { app, strokes, all, kept: () => strokes.filter((t) => t.end !== 'cancel'), xs: (i = 0) => strokes[i].pts.map((p) => p[0]) };
}
/** Como fire, con la hora del evento puesta a mano: el resultado no depende de la carga del equipo. */
function fireAt(app, ms, name, x, y, o = {}) {
  const e = new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'pen', buttons: name === 'pointerup' ? 0 : 1, button: 0, pressure: 0.5, clientX: x, clientY: y, ...o });
  Object.defineProperty(e, 'timeStamp', { value: ms }); app.stage.dispatchEvent(e);
}
const finish = async (app) => { await wait(130); eq(app.input.busy, false, 'sigue ocupado'); app.destroy(); };

test('lápiz inclinado: los ejes válidos prevalecen si la altitud se queda vacía o vertical', () => {
  for (const altitudeAngle of [0, Math.PI / 2, NaN]) {
    const e = { ...wide, altitudeAngle, azimuthAngle: 0, tiltX: 0, tiltY: 45 };
    eq(penClue(e), 'pen'); near(lean(e).tilt, 0.5, 0.01); near(lean(e).azimuth, Math.PI / 2, 0.01);
    eq(penClue({ ...e, tiltY: 0 }), 'no');
  }
});
test('lápiz inclinado: una huella que crece con inclinación conserva el trazo', async () => {
  const r = await scribe({ fingerProfile: { size: 24, force: false } }), t = performance.now(), center = r.app.view.center;
  fireAt(r.app, t, 'pointerdown', 100, 100, asTouch);
  fireAt(r.app, t + 10, 'pointermove', 120, 100, { ...wide, tiltX: 42 });
  fireAt(r.app, t + 20, 'pointermove', 160, 100, wide);
  fireAt(r.app, t + 25, 'pointerup', 160, 100, wide);
  eq(r.kept().length, 1); eq(r.xs(), [100, 120, 160]); eq(r.app.view.center, center);
  await finish(r.app);
});
test('lápiz inclinado: el perfil de los dedos no descarta un contacto junto a la punta', async () => {
  const r = await scribe({ fingerAction: 'pan', fingerProfile: { size: 20, force: false } });
  const t = performance.now(), o = { ...asTouch, width: 10, height: 8 };
  fireAt(r.app, t, 'pointermove', 90, 100, { buttons: 0, pressure: 0, tiltY: 35 });
  fireAt(r.app, t + 8, 'pointerdown', 100, 100, o);
  fireAt(r.app, t + 16, 'pointermove', 145, 100, o);
  fireAt(r.app, t + 24, 'pointerup', 145, 100, o);
  eq(r.kept().length, 1); eq(r.xs(), [100, 145]); await finish(r.app);
});
test('una punta ancha tras el vuelo sigue siendo lápiz aunque se pierda la inclinación', async () => {
  const r = await scribe({ fingerAction: 'pan', fingerProfile: { size: 20, force: false } });
  const t = performance.now(), o = { ...asTouch, width: 18, height: 9 };
  fireAt(r.app, t, 'pointermove', 90, 100, { buttons: 0, pressure: 0, tiltY: 35 });
  fireAt(r.app, t + 8, 'pointerdown', 100, 100, o);
  fireAt(r.app, t + 16, 'pointermove', 106, 100, o);
  fireAt(r.app, t + 24, 'pointerup', 106, 100, o);
  eq(r.kept().length, 1); eq(r.xs(), [100, 106]); await finish(r.app);
});
test('lápiz a: el tipo cambia a mitad con el mismo id, y se conserva la presión', async () => {
  for (const type of ['touch', 'mouse']) {
    const { app, strokes, xs } = await scribe(), flip = { pointerType: type, pressure: type === 'mouse' ? 0 : 1 };
    fire(app, 'pointerdown', 100, 100, { pressure: 0.8 }); fire(app, 'pointermove', 200, 100, { pressure: 0.8 });
    fire(app, 'pointermove', 300, 100, flip); fire(app, 'pointermove', 400, 100, flip); fire(app, 'pointerup', 400, 100, flip);
    eq(strokes.length, 1); eq(xs(), [100, 200, 300, 400]); eq(strokes[0].end, 'up'); for (const p of strokes[0].press) near(p, 0.8, 0.01); await finish(app);
  }
});
test('lápiz b: el id cambia, con o sin pointerdown, y sigue siendo un trazo', async () => {
  for (const o of [{ pointerId: 7 }, { pointerId: 7, ...asTouch }]) for (const down of [true, false]) {
    const { app, strokes, xs } = await scribe(), t = performance.now();
    fireAt(app, t, 'pointerdown', 100, 100); fireAt(app, t + 30, down ? 'pointerdown' : 'pointermove', 180, 100, o); fireAt(app, t + 60, 'pointermove', 260, 100, o); fireAt(app, t + 90, 'pointermove', 340, 100, o);
    fireAt(app, t + 91, 'pointercancel', 100, 100); fireAt(app, t + 99, 'pointerup', 340, 100, o);
    await wait(120); eq(strokes.length, 1, JSON.stringify([o, down])); eq(strokes[0].end, 'up'); eq(xs().at(-1), 340); assert(xs().includes(260)); await finish(app);
  }
  const { app, strokes, xs } = await scribe(), t = performance.now();   // un id distinto en cada movimiento
  fireAt(app, t, 'pointerdown', 100, 100); for (let i = 1; i < 6; i++) fireAt(app, t + i * 8, 'pointermove', 100 + i * 40, 100, { pointerId: 30 + i });
  fireAt(app, t + 48, 'pointerup', 300, 100); await wait(130); eq(strokes.length, 1); eq(xs(), [100, 140, 180, 220, 260, 300]); await finish(app);
});
test('lápiz c: un táctil en la punta antes o después del lápiz', async () => {
  let r = await scribe(), center = r.app.view.center, t = performance.now();
  fireAt(r.app, t, 'pointerdown', 102, 100, { ...asTouch, pointerId: 9 }); fireAt(r.app, t + 2, 'pointerdown', 100, 100); fireAt(r.app, t + 10, 'pointermove', 200, 100); fireAt(r.app, t + 10, 'pointermove', 200, 102, { ...asTouch, pointerId: 9 }); fireAt(r.app, t + 18, 'pointerup', 200, 100);
  await wait(120); eq(r.kept().length, 1); eq(r.kept()[0].pts.at(-1), [200, 100]); eq(r.app.view.center, center); await finish(r.app);
  for (const id of [1, 9]) {                                            // el lápiz se calla y sigue el táctil
    r = await scribe(); center = r.app.view.center; t = performance.now(); const o = { ...asTouch, pointerId: id };
    fireAt(r.app, t, 'pointerdown', 100, 100); fireAt(r.app, t + 1, 'pointerdown', 101, 100, o);
    [150, 200, 250, 300, 350].forEach((x, i) => fireAt(r.app, t + 14 * (i + 1), 'pointermove', x, 100, o));
    fireAt(r.app, t + 84, 'pointerup', 350, 100, o); await wait(120); eq(r.strokes.length, 1); eq(r.xs().slice(-5), [150, 200, 250, 300, 350]); eq(r.app.view.center, center); await finish(r.app);
  }
});
test('lápiz d: cancelar o perder la captura espera al contacto, y si no vuelve se guarda lo dibujado', async () => {
  for (const name of ['pointercancel', 'lostpointercapture']) {
    let r = await scribe();
    fire(r.app, 'pointerdown', 100, 100); fire(r.app, name, 100, 100); await wait(0); fire(r.app, 'pointermove', 200, 100); fire(r.app, 'pointermove', 300, 100); fire(r.app, 'pointerup', 300, 100);
    eq(r.strokes.length, 1); eq(r.xs(), [100, 200, 300]); await finish(r.app);
    r = await scribe(); fire(r.app, 'pointerdown', 100, 100); fire(r.app, 'pointermove', 200, 100); fire(r.app, name, 200, 100); eq(r.strokes[0].end, null); await wait(130); eq(r.strokes[0].end, 'up'); eq(r.xs(), [100, 200]);
    fire(r.app, 'pointermove', 260, 100, { buttons: 0, pressure: 0 }); eq(r.strokes.length, 1); await finish(r.app);
    r = await scribe(); fire(r.app, 'pointerdown', 100, 100); fire(r.app, name, 100, 100); await wait(130); fire(r.app, 'pointermove', 160, 100); fire(r.app, 'pointermove', 200, 100); fire(r.app, 'pointerup', 200, 100);   // volvió tarde
    eq(r.strokes.length, 2); eq(r.xs(1), [160, 200]); await finish(r.app);
  }
});
test('lápiz d: si tras cancelar sigue demasiado lejos, lo que llega es otro trazo y no se pierde', async () => {
  const r = await scribe(), t = performance.now(), o = { ...asTouch, pointerId: 8 };
  fireAt(r.app, t, 'pointerdown', 100, 100); fireAt(r.app, t + 1, 'pointercancel', 100, 100); fireAt(r.app, t + 10, 'pointerdown', 400, 100, o); fireAt(r.app, t + 18, 'pointermove', 500, 100, o); fireAt(r.app, t + 26, 'pointerup', 500, 100, o);
  eq(r.kept().length, 2); eq(r.xs(1), [400, 500]); await finish(r.app);
});
test('lápiz e: movimientos sin botones ni presión', async () => {
  const empty = { buttons: 0, pressure: 0 };
  let r = await scribe(); fire(r.app, 'pointerdown', 100, 100, { pressure: 0.7 });
  for (const x of [150, 200, 250, 300, 350]) { await wait(40); fire(r.app, 'pointermove', x, 100, empty); }
  fire(r.app, 'pointerup', 350, 100, empty); eq(r.strokes.length, 1); eq(r.xs(), [100, 150, 200, 250, 300, 350]); near(Math.min(...r.strokes[0].press), 0.7, 0.01); await finish(r.app);
  r = await scribe(); fire(r.app, 'pointerdown', 100, 100); fire(r.app, 'pointermove', 150, 100); fire(r.app, 'pointermove', 200, 100, empty); fire(r.app, 'pointermove', 250, 100); fire(r.app, 'pointerup', 250, 100); eq(r.xs(), [100, 150, 200, 250]); await finish(r.app);
  r = await scribe(); fire(r.app, 'pointerdown', 100, 100); fire(r.app, 'pointermove', 150, 100);       // soltó sin avisar: lo del aire no se dibuja
  for (const x of [200, 250, 300, 350]) { await wait(40); fire(r.app, 'pointermove', x, 100, empty); } eq(r.strokes[0].end, 'up'); eq(r.xs(), [100, 150]); await finish(r.app);
});
test('lápiz f: solo llegan TouchEvent, y si llegan los dos no se duplica', async () => {
  let r = await scribe(); fire(r.app, 'pointerdown', 100, 100); touchEvent(r.app, 'touchstart', 100, 100);
  for (const x of [150, 200, 250]) { await wait(8); assert(touchEvent(r.app, 'touchmove', x, 100).defaultPrevented); }
  touchEvent(r.app, 'touchend', 250, 100); eq(r.strokes.length, 1); eq(r.strokes[0].end, 'up'); eq(r.xs(), [100, 150, 200, 250]); near(r.strokes[0].press.at(-1), 0.6, 0.01); await finish(r.app);
  r = await scribe(); fire(r.app, 'pointerdown', 100, 100); touchEvent(r.app, 'touchstart', 100, 100);
  for (const x of [150, 200, 250]) { await wait(8); fire(r.app, 'pointermove', x, 100); touchEvent(r.app, 'touchmove', x, 100); }
  fire(r.app, 'pointerup', 250, 100); eq(r.strokes[0].end, null, 'espera al touchend'); touchEvent(r.app, 'touchend', 250, 100); eq(r.strokes[0].end, 'up'); eq(r.xs(), [100, 150, 200, 250]); await finish(r.app);
  r = await scribe(); fire(r.app, 'pointerdown', 100, 100); touchEvent(r.app, 'touchstart', 100, 100); fire(r.app, 'pointercancel', 100, 100);      // el puntero se cancela y el toque sigue
  for (const x of [150, 200, 250]) { await wait(8); touchEvent(r.app, 'touchmove', x, 100); } touchEvent(r.app, 'touchend', 250, 100); eq(r.strokes.length, 1); eq(r.xs(), [100, 150, 200, 250]); await finish(r.app);
});
test('lápiz g: falta su pointerdown, o todo el contacto dice ser táctil', async () => {
  let r = await scribe({ fingerAction: 'pan' }), center = r.app.view.center; const o = { ...asTouch, pointerId: 9 };
  const line = async (x0) => { fire(r.app, 'pointerdown', x0, 100, o); for (const x of [50, 100]) { await wait(8); fire(r.app, 'pointermove', x0 + x, 100, o); } fire(r.app, 'pointerup', x0 + 100, 100, o); };
  fire(r.app, 'pointermove', 90, 100, { buttons: 0, pressure: 0 }); await line(100);                    // andaba por ahí
  eq(r.strokes.length, 1); eq(r.strokes[0].type, 'pen'); eq(r.xs(), [100, 150, 200]); eq(r.app.view.center, center); await finish(r.app);
  r = await scribe(); center = r.app.view.center; await line(100); eq(r.xs(), [100, 150, 200]); eq(r.app.view.center, center); await finish(r.app);   // automático, sin rastro previo
  r = await scribe({ fingerAction: 'pan' }); await line(100); eq(r.strokes.length, 0); near(r.app.view.toScreen(0, 0)[0], 100, 0.5); await finish(r.app);   // «Mover el lienzo» manda si no hay pruebas
  r = await scribe({ fingerAction: 'pan' }); Object.assign(o, { tiltX: 30 }); await line(100); eq(r.xs(), [100, 150, 200]); assert(r.strokes[0].tilts[0] > 0.2); await finish(r.app); delete o.tiltX;
  r = await scribe({ fingerAction: 'pan' }); fire(r.app, 'pointerdown', 100, 100, { ...wide, pointerId: 9 }); fire(r.app, 'pointermove', 150, 100, { pointerId: 9 }); fire(r.app, 'pointermove', 200, 100, { pointerId: 9 }); fire(r.app, 'pointerup', 200, 100, { pointerId: 9 });
  eq(r.xs(), [100, 150, 200]); await finish(r.app);                                                    // empezó como dedo y siguió como lápiz
  r = await scribe(); fire(r.app, 'pointermove', 90, 100, { buttons: 0, pressure: 0 }); for (const x of [100, 150, 200]) { await wait(8); fire(r.app, 'pointermove', x, 100, { pointerId: 2 }); } fire(r.app, 'pointerup', 200, 100, { pointerId: 2 });
  eq(r.xs(), [100, 150, 200]); eq(r.strokes[0].end, 'up'); await finish(r.app);
});
test('lápiz h: valores vacíos o no numéricos nunca llegan a la herramienta', async () => {
  const r = await scribe(), bad = [NaN, undefined, null, Infinity]; let i = 0;
  const odd = (name, x, o) => { const e = new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'pen', buttons: 1, pressure: 0.6, clientX: x, clientY: 100 }); for (const [k, v] of Object.entries(o)) Object.defineProperty(e, k, { value: v }); r.app.stage.dispatchEvent(e); };
  odd('pointerdown', 100, { tiltX: 0, tiltY: 0, altitudeAngle: Math.PI / 2, azimuthAngle: NaN });      // vertical: el rumbo no existe
  eq(r.strokes[0].tilts, [0]); fire(r.app, 'pointermove', 110, 100, { tiltX: 45, tiltY: 0, pressure: 0.6 });
  for (const a of bad) for (const key of ['tiltX', 'tiltY', 'altitudeAngle', 'azimuthAngle', 'pressure', 'twist']) odd('pointermove', 120 + i++ * 5, { [key]: a });
  for (const a of bad) odd('pointermove', 120 + i++ * 5, { tiltX: a, tiltY: a, altitudeAngle: a, azimuthAngle: a, pressure: a, twist: a });
  near(r.strokes[0].press.at(-1), 0.6, 0.01); fire(r.app, 'pointerup', 300, 100); eq(r.strokes.length, 1); eq(r.strokes[0].pts.length, 30);
  for (const ev of r.all) for (const k of ['x', 'y', 'sx', 'sy', 'pressure', 'tilt', 'azimuth', 'twist', 'time']) assert(Number.isFinite(ev[k]), `${k} = ${ev[k]}`);
  eq(lean({ tiltX: 45, tiltY: 0, altitudeAngle: NaN, azimuthAngle: NaN }).azimuth, 0); near(lean({ tiltX: 45, tiltY: 0, altitudeAngle: NaN }).tilt, 0.5, 0.01); await finish(r.app);
});
test('lápiz: puntos e íes, letras rápidas y trazos lejanos siguen separados', async () => {
  const r = await scribe();
  const mark = async (pts, o) => { fire(r.app, 'pointerdown', ...pts[0], o); touchEvent(r.app, 'touchstart', ...pts[0]); for (const p of pts.slice(1)) { await wait(8); fire(r.app, 'pointermove', ...p, o); touchEvent(r.app, 'touchmove', ...p); } fire(r.app, 'pointerup', ...pts.at(-1), o); touchEvent(r.app, 'touchend', ...pts.at(-1)); };
  await mark([[100, 100], [100, 120]]); await wait(45); await mark([[100, 85]]); await wait(45); await mark([[115, 100], [115, 120]]); await wait(45); await mark([[135, 100], [135, 120]], { ...asTouch, pointerId: 4 }); await mark([[400, 300], [420, 300]]);
  eq(r.strokes.map((s) => s.pts.length), [2, 1, 2, 2, 2]); eq(r.kept().length, 5); await finish(r.app);
});
test('lápiz que siempre dice ser táctil: líneas rápidas seguidas, lejos unas de otras', async () => {
  const r = await scribe(), at = r.app.view.center; fire(r.app, 'pointerdown', 700, 500); fire(r.app, 'pointerup', 700, 500);
  for (let i = 0; i < 5; i++) { const y = 100 + i * 30, o = { ...asTouch, pointerId: 40 + i, pressure: 0.35 }; fire(r.app, 'pointerdown', 100, y, o); for (const x of [250, 400, 550]) fire(r.app, 'pointermove', x, y, o); fire(r.app, 'pointerup', 550, y, o); await wait(20); }
  eq(r.kept().length, 6); for (let i = 1; i < 6; i++) eq(r.xs(i), [100, 250, 400, 550]); near(r.strokes[3].press[2], 0.35, 0.01); eq(r.app.view.center, at); await finish(r.app);
});
test('con la tinta real: un trazo rápido que cambia de tipo queda entero, con presión y sin huecos numéricos', async () => {
  const app = await mount(['ink']), t = performance.now(), o = { ...asTouch, pointerId: 8, pressure: 1 }; app.prefs.set('penSeen', true); app.tools.activate('brush');
  fireAt(app, t, 'pointerdown', 100, 100, { pressure: 0.9 }); fireAt(app, t + 1, 'pointercancel', 100, 100); fireAt(app, t + 9, 'pointerdown', 180, 110, o);
  for (let i = 2; i < 8; i++) fireAt(app, t + i * 8, 'pointermove', 100 + i * 80, 100 + (i % 2) * 10, o); fireAt(app, t + 64, 'pointerup', 660, 110, o);
  const items = [...app.doc.all()]; eq(items.length, 1); const p = items[0].points; assert(p.length >= 7 * 6, `${p.length / 6} puntos`); assert(p.every(Number.isFinite)); near(p.at(-4), p[2], 0.01); near(p.at(-6), 660, 1); app.destroy();
});
test('palmas: anchas, lejanas o varias no dibujan ni mueven la vista', async () => {
  const r = await scribe(), at = r.app.view.center, touch = (name, x, y, id, w) => fire(r.app, name, x, y, { ...asTouch, pointerId: id, width: w, height: w });
  fire(r.app, 'pointerdown', 100, 100); touch('pointerdown', 130, 150, 21, 40); touch('pointerdown', 350, 300, 22, 6); touch('pointerdown', 380, 330, 23, 1);
  for (const x of [120, 140, 160]) { await wait(30); touch('pointermove', 130 + x / 10, 150, 21, 40); touch('pointermove', 350 + x / 10, 300, 22, 6); fire(r.app, 'pointermove', x, 100); }
  fire(r.app, 'pointerup', 160, 100); eq(r.strokes[0].end, 'up', 'la palma no retiene el trazo'); for (const [x, y, id, w] of [[146, 150, 21, 40], [366, 300, 22, 6]]) touch('pointermove', x + 20, y, id, w);
  eq(r.xs(), [100, 120, 140, 160]); eq(r.strokes.length, 1); eq(r.app.view.center, at); touch('pointerup', 300, 300, 21, 1); touch('pointerup', 300, 300, 23, 1);
  for (const w of [2, 40]) { touch('pointerdown', 500, 400, 24, w); touch('pointermove', 560, 400, 24, w); touch('pointerup', 560, 400, 24, w); touch('pointerup', 300, 300, 22, 1); } eq(r.strokes.length, 1); eq(r.app.view.center, at);   // lejos y recién levantado el lápiz
  await wait(420); touch('pointerdown', 500, 400, 25, 45); touch('pointerdown', 300, 100, 26, 1); await wait(8); touch('pointermove', 350, 100, 26, 1); touch('pointerup', 350, 100, 26, 1);      // palma apoyada y lápiz como táctil
  eq(r.kept().length, 2); eq(r.strokes[1].pts.map((p) => p[0]), [300, 350]); await finish(r.app);
});
test('dedos: uno ancho mueve, dos siempre son un gesto, y una huella que crece era un dedo', async () => {
  const r = await scribe(), sx = () => r.app.view.toScreen(0, 0)[0], f = (name, x, y, id, w) => fire(r.app, name, x, y, { ...asTouch, pointerId: id, width: w, height: w });
  f('pointerdown', 100, 100, 21, 26); f('pointermove', 160, 100, 21, 26); f('pointerup', 160, 100, 21, 26); near(sx(), 60, 0.5); eq(r.strokes.length, 0);
  f('pointerdown', 300, 100, 21, 5); f('pointermove', 303, 100, 21, 30); f('pointermove', 340, 100, 21, 32); f('pointerup', 340, 100, 21, 32); near(sx(), 100, 0.5); eq(r.kept().length, 0);
  f('pointerdown', 300, 300, 21, 1); f('pointerdown', 400, 300, 22, 1); for (const x of [420, 460, 500]) f('pointermove', x, 300, 22, 1); assert(r.app.view.zoom > 1.3, `zoom ${r.app.view.zoom}`);
  f('pointerup', 500, 300, 22, 1); f('pointerup', 300, 300, 21, 1); eq(r.kept().length, 0); await finish(r.app);
  eq(penClue({ pointerType: 'touch', width: 1, height: 1 }, { profile: { size: 30, force: true } }), 'narrow'); eq(penClue({ pointerType: 'touch', width: 10, height: 10 }, { profile: { size: 30, force: true } }), 'no');
  eq(penClue({ pointerType: 'touch', width: 1, height: 1, pressure: 0.37 }, { profile: { size: 1, force: false } }), 'pen'); eq(learnFingers(null, [{ size: 1 }, { size: 30 }]), null); eq(learnFingers(null, [{ size: 24 }, { size: 30 }]), { size: 24, force: false });
});
test('movimiento: inercia al soltar, parada al tocar y rueda animada', async () => {
  const root = document.createElement('div'), log = [], events = createEmitter(), view = createView(events), values = {}; document.body.append(root); view.resize(800, 600);
  root.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
  createInput({ stage: root, view, events, commands: { run() {}, typing: () => false }, tools: { get: () => null, popTemporary() {} }, prefs: { get: (k, d) => ({ fingerAction: 'pan', ...values })[k] ?? d, set: (k, v) => { values[k] = v; } },
    motion: { stop: () => log.push('stop'), fling: (v) => log.push(['fling', v]), zoomBy: (x, y, k) => log.push(['zoom', x, y, k > 1]) } });
  const app = { stage: root }, f = (name, x, y, id = 21) => fire(app, name, x, y, { ...wide, pointerId: id });
  f('pointerdown', 100, 100); eq(log, ['stop']); for (let i = 1; i <= 5; i++) { await wait(10); f('pointermove', 100 + i * 20, 100); } f('pointerup', 200, 100);
  eq(log[1][0], 'fling'); assert(log[1][1].vx > 0.3 && Math.abs(log[1][1].vy) < 0.01, JSON.stringify(log[1]));
  log.length = 0; f('pointerdown', 100, 100); await wait(10); f('pointermove', 200, 100); await wait(90); f('pointerup', 200, 100); eq(log, ['stop'], 'parado antes de soltar');
  log.length = 0; f('pointerdown', 100, 100); f('pointerdown', 300, 100, 22); for (let i = 1; i <= 5; i++) { await wait(10); f('pointermove', 100 + i * 20, 100); f('pointermove', 300 + i * 20, 100, 22); } f('pointerup', 200, 100); f('pointerup', 400, 100, 22);
  eq(log.filter((l) => l[0] === 'fling').length, 1); near(view.zoom, 1, 0.08); eq(values.fingerProfile, { size: 26, force: false });
  log.length = 0; root.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 50, clientY: 60, deltaY: -100 })); eq(log, [['zoom', 50, 60, true]]); root.remove();
});

// ── Interfaz, atajos y estilo ───────────────────────────────────────────────
const press = (key, o = {}, target = window) => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o }); target.dispatchEvent(e); return e.defaultPrevented; };

test('atajos: signos con Mayús o AltGr, teclas muertas y controles', async () => {
  const app = await mount(); let hits = []; const add = (id, ...keys) => app.commands.register({ id, keys, run: () => hits.push(id) }); const got = () => { const h = hits.join(); hits = []; return h; };
  add('mas', 'ctrl++'); add('cor', '['); add('e', 'ctrl+e'); add('der', 'arrowright'); add('m', 'm'); app.commands.register({ id: 'baja', keys: ['ctrl+q'], run: () => hits.push('baja') }); app.commands.register({ id: 'alta', keys: ['ctrl+shift+q'], run: () => hits.push('alta') });
  press('+', { ctrlKey: true, shiftKey: true }); eq(got(), 'mas'); press('[', { shiftKey: true }); eq(got(), 'cor'); press('[', { ctrlKey: true, altKey: true }); eq(got(), 'cor');
  press('Dead', { ctrlKey: true, code: 'KeyE' }); eq(got(), 'e'); press('Q', { ctrlKey: true, shiftKey: true }); eq(got(), 'alta'); press('Q', { ctrlKey: true }); eq(got(), 'baja'); eq(press(undefined), false);
  const range = app.ui.h('input', { type: 'range' }), text = app.ui.h('input', { type: 'text' }); app.root.append(range, text);
  press('q', { ctrlKey: true }, range); eq(got(), 'baja'); press('ArrowRight', {}, range); eq(got(), ''); press('m', {}, text); eq(got(), '');
  const dialog = app.ui.h('dialog', { open: true }); app.root.append(dialog); press('m'); eq(got(), '', 'con un diálogo abierto'); dialog.remove(); press('m'); eq(got(), 'm'); app.destroy();
});
test('menús: foco, flechas, Escape y vuelta al botón', async () => {
  const app = await mount(), { ui } = app, btn = ui.h('button', {}, 'x'); let escaped = 0; ui.layer.append(btn); btn.focus(); app.commands.register({ id: 'esc', keys: ['escape'], run: () => escaped++ });
  const m = ui.menu(btn, [{ label: 'a', disabled: true }, { label: 'b' }, '-', { label: 'c' }]); eq(document.activeElement.textContent, 'b'); press('ArrowDown', {}, document.activeElement); eq(document.activeElement.textContent, 'c'); press('ArrowDown', {}, document.activeElement); eq(document.activeElement.textContent, 'b');
  press('Escape', {}, document.activeElement); eq(m.el.isConnected, false); eq(document.activeElement, btn); eq(escaped, 0); press('Escape'); eq(escaped, 1);
  const field = ui.h('input', { type: 'text' }); ui.layer.append(field); field.focus(); ui.menu(btn, [{ label: 'a' }]).close(); eq(document.activeElement, field); app.destroy();
});
test('tarjetas: sobre el diálogo, ancladas en otra tarjeta; avisos visibles', async () => {
  const app = await mount(), { ui } = app; let inner, zero; const done = ui.dialog({ title: 'D', content: ui.h('button.in', {}, 'x'), actions: [] }); const dlg = app.root.querySelector('dialog'); assert(!/0$/.test(dlg.textContent), dlg.textContent);
  inner = ui.popover(dlg.querySelector('.in'), ui.h('button.sub', {}, 'y')); assert(dlg.contains(inner.el)); const spot = inner.el.querySelector('.sub').getBoundingClientRect();
  zero = ui.popover(inner.el.querySelector('.sub'), 'z'); const r = zero.el.getBoundingClientRect(); assert(r.top >= spot.top && r.left + 50 > spot.left - 50, `${r.left},${r.top}`);
  ui.toast('hola'); assert(dlg.contains(app.root.querySelector('.toasts'))); dlg.querySelector('.icon-btn').click(); eq(await done, null); eq(app.root.querySelectorAll('.popover').length, 0); eq(app.root.querySelector('.toasts').parentNode, app.root); app.destroy();
});
test('un panel guardado fuera de la pantalla vuelve, y recuerda su sitio al agrandarla', async () => {
  const app = await mount(); app.prefs.set('panel:p', { open: true, at: { left: 1500, top: 900 } }); const p = app.ui.panel({ id: 'p', title: 'P', content: 'x' });
  const at = () => [p.el.offsetLeft, p.el.offsetTop]; assert(at()[0] <= 740 && at()[1] <= 556, at().join());
  app.root.style.width = '1700px'; app.root.style.height = '1000px'; await wait(60); eq(at(), [1500, 900]); app.root.style.width = '500px'; await wait(60); assert(at()[0] <= 440); eq(app.prefs.get('panel:p').at, { left: 1500, top: 900 }); app.destroy();
});
test('cambiar color o tamaño no cierra una herramienta abierta aparte', async () => {
  const app = await mount(); addLine(app); app.tools.register({ id: 'brush' }); app.tools.activate('t');
  app.style.set({ color: '#123456' }); app.style.setSlot(app.style.index, { size: 9 }); eq(app.tools.active.id, 't'); eq(app.style.get().size, 9); app.style.set({ brush: 'pen' }); eq(app.tools.active.id, 'brush'); app.destroy();
});

// ── Imágenes ────────────────────────────────────────────────────────────────
const picture = (n, color = '#ff0000') => new Promise((ok) => { const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, n, n); c.toBlob(ok); });
test('imágenes: suelta las menos usadas, protege las recientes y vuelve a cargarlas', async () => {
  const events = createEmitter(), disk = new Map(); let loads = 0; const a = createAssets(events, { budget: 20 * 20 * 4 * 2, grace: 0, hold: 200 });
  a.setBackend({ save: async (id, b) => disk.set(id, b), load: async (id) => { loads++; return disk.get(id) ?? null; } });
  const ids = []; for (const c of ['#100', '#200', '#300']) { ids.push((await a.put(await picture(20, c))).id); await wait(2); } eq(a.bytes, 3200);
  assert(a.bitmap(ids[2])); eq(a.bitmap(ids[0]), null); await new Promise((r) => { const off = events.on('asset:ready', (id) => { if (id === ids[0]) { off(); r(); } }); }); assert(a.bitmap(ids[0]).width === 20); eq(loads, 1, 'el blob ya guardado no se queda en memoria');
  await wait(2); const free = await a.ready(ids); eq(a.bytes, 4800); for (const id of ids) assert(a.bitmap(id)?.width === 20); free(); eq(a.bytes, 3200); assert((await a.blob(ids[1])).size > 0);
});
test('imágenes: lo visible por encima del tope no entra en bucle, y sin almacén no se pierde nada', async () => {
  const events = createEmitter(), a = createAssets(events, { budget: 100, grace: 5000 }), one = (await a.put(await picture(20))).id, two = (await a.put(await picture(20, '#00ff00'))).id;
  let ready = 0; events.on('asset:ready', () => ready++); for (let i = 0; i < 5; i++) { assert(a.bitmap(one) && a.bitmap(two)); await wait(5); } eq(ready, 0); assert(await a.blob(one));
  a.setBackend({ save: async () => { throw new Error('lleno'); }, load: async () => null }); const b = await picture(9); let failed = false; try { await a.put(b); } catch { failed = true; } assert(failed);
});
