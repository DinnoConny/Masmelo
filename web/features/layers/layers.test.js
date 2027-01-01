import { test, assert, eq, near, mount, pixel, wait } from '../../tests/harness.js';
import { moveLayer, insertAbove, nextName, copyName, mergeDown, moveItems, dropIndex } from './model.js';

const L = (id, more = {}) => ({ id, name: id, visible: true, locked: false, opacity: 1, auto: null, ...more });
const ids = (list) => list.map((l) => l.id).join('');

async function app3() {
  const app = await mount(['layers']);
  app.kinds.register('caja', {
    draw(ctx, it) { ctx.globalAlpha = it.opacity ?? 1; ctx.fillStyle = it.color; ctx.fillRect(it.x, it.y, 40, 40); },
    bounds: (it) => ({ x: it.x, y: it.y, w: 40, h: 40 }), transform: (it) => it, hit: () => true,
    composite: (it) => (it.mask ? 'destination-out' : 'source-over'),
  });
  app.doc.load({ layers: [L('a'), L('b'), L('c')] });
  app.features.layers.panel.toggle(true);
  return app;
}
const box = (layer, x = 100, more = {}) => ({ type: 'caja', layer, x, y: 100, color: '#ff0000', opacity: 1, ...more });
const row = (app, id) => app.root.querySelector(`.layer-row[data-layer="${id}"]`);
const fire = (el, type, x, y, more = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 5, pointerType: 'mouse', buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, ...more }));
const mid = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };

test('modelo: mover, insertar y nombrar', () => {
  const l = [L('a'), L('b'), L('c')];
  eq(ids(moveLayer(l, 'a', 2)), 'bca'); eq(ids(moveLayer(l, 'c', 0)), 'cab'); assert(moveLayer(l, 'b', 1) === l);
  eq(ids(insertAbove(l, 'a', L('x'))), 'axbc');
  eq(nextName([L('x', { name: 'Capa 2' })]), 'Capa 3'); eq(copyName([L('x', { name: 'Uno copia' })], 'Uno'), 'Uno copia 2');
  eq(dropIndex(25, [10, 20, 30]), 2);
});
test('modelo: unir multiplica opacidades y respeta máscaras', () => {
  const up = [{ id: 'u', z: 1, opacity: 1 }, { id: 'm', z: 2, opacity: 1, mask: true }], low = [{ id: 'l', z: 7, opacity: 0.5 }];
  const r = mergeDown(L('b', { opacity: 0.5 }), L('a'), up, low, (i) => i.mask);
  eq(r.layer.opacity, 1); eq(r.puts, [{ id: 'u', z: 8, opacity: 0.5, layer: 'a' }, { id: 'm', z: 9, opacity: 1, mask: true, layer: 'a' }]); assert(r.masks);
  eq(mergeDown(L('b'), L('a', { opacity: 0.5 }), [], low).puts[0].opacity, 0.25);
});
test('modelo: mover elementos conserva el orden visual', () => {
  const r = moveItems([{ id: '1', layer: 'b', z: 1 }, { id: '2', layer: 'a', z: 9 }, { id: '3', layer: 'c', z: 1 }], [L('a'), L('b'), L('c')], 'c', 5);
  eq(r.map((i) => [i.id, i.layer, i.z]), [['2', 'c', 5], ['1', 'c', 6]]);
});
test('lista de arriba abajo y añadir pasa a manual en un solo paso', async () => {
  const app = await app3();
  eq([...app.root.querySelectorAll('.layer-row')].map((r) => r.dataset.layer), ['c', 'b', 'a']);
  app.doc.setActiveLayer('a'); const id = app.features.layers.add();
  eq(app.doc.layers.map((l) => l.id), ['a', id, 'b', 'c']); eq(app.doc.settings.autoLayers, false); eq(app.doc.activeLayer.id, id);
  app.doc.undo(); eq(app.doc.layers.length, 3); eq(app.doc.settings.autoLayers, true); app.destroy();
});
test('duplicar con ids y grupos nuevos', async () => {
  const app = await app3();
  app.doc.commit('x', (tx) => { tx.put(box('b', 0, { group: 'g' })); tx.put(box('b', 50, { group: 'g' })); });
  const id = app.features.layers.duplicate('b'), copy = app.doc.list(id);
  eq(copy.length, 2); assert(copy[0].group === copy[1].group && copy[0].group !== 'g'); eq(app.doc.size, 4); app.destroy();
});
test('duplicar enlaza al destino copiado y suelta los extremos externos', async () => {
  const app = await app3();
  const connector = { id: 'linea', a: { id: 'local', port: 1 }, b: { id: 'otro', port: 2 }, part: 0 };
  app.doc.commit('diagrama', (tx) => {
    tx.put(box('b', 0, { id: 'linea', connector }));
    tx.put(box('b', 50, { id: 'local' }));
    tx.put(box('a', 100, { id: 'otro' }));
  });
  const copy = app.features.layers.duplicate('b');
  const [line, target] = app.doc.list(copy);
  eq(line.connector, { ...connector, id: line.id, a: { id: target.id, port: 1 }, b: null });
  assert(target.id !== 'local');
  app.doc.undo(); eq(app.doc.size, 3); eq(app.doc.get('linea').connector.b.id, 'otro');
  app.doc.redo(); eq(app.doc.list(copy)[0].connector.a.id, target.id);
  app.destroy();
});
test('unir capas conserva lo que se ve', async () => {
  const app = await app3();
  app.doc.commit('x', (tx) => { tx.put(box('a')); tx.put(box('b', 100, { color: '#0000ff' })); tx.layers(app.doc.layers.map((l) => (l.id === 'b' ? { ...l, opacity: 0.5 } : l))); });
  const before = await pixel(app, 120, 120);
  await app.features.layers.merge('b');
  eq(ids(app.doc.layers), 'ac'); const after = await pixel(app, 120, 120);
  before.forEach((v, i) => near(after[i], v, 3)); app.destroy();
});
test('eliminar, vaciar y deshacer; la última capa se renueva', async () => {
  const app = await app3(), f = app.features.layers;
  app.doc.commit('x', (tx) => tx.put(box('b')));
  f.clear('b'); eq(app.doc.size, 0); app.doc.undo(); eq(app.doc.size, 1);
  f.remove('b'); eq(app.doc.size, 0); [...app.root.querySelectorAll('.toast .link')].pop().click(); eq(app.doc.size, 1);
  f.remove('a'); f.remove('b'); f.remove('c'); eq(app.doc.layers.length, 1); assert(app.doc.layers[0].id !== 'c'); app.destroy();
});
test('ojo: tocar, arrastrar por varios y aislar con alt', async () => {
  const app = await app3(), eye = (id) => row(app, id).querySelector('.layer-eye'), vis = () => app.doc.layers.map((l) => +l.visible).join('');
  const [x, y] = mid(eye('c')); fire(eye('c'), 'pointerdown', x, y); eq(vis(), '110');
  const b = mid(eye('b')); fire(eye('c'), 'pointermove', ...b); fire(eye('c'), 'pointerup', ...b); eq(vis(), '100');
  eye('b').dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true, detail: 1 })); eq(vis(), '010');
  eye('b').dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true, detail: 1 })); eq(vis(), '100'); assert(!app.doc.canUndo); app.destroy();
});
test('arrastrar una fila cambia el orden', async () => {
  const app = await app3(); await wait(260);
  const c = row(app, 'c'), a = row(app, 'a').getBoundingClientRect(), [x, y] = mid(c);
  fire(c, 'pointerdown', x, y); fire(c, 'pointermove', x, y + 20); fire(c, 'pointermove', x, a.bottom - 2);
  assert(!app.root.querySelector('.layer-drop').hidden); fire(c, 'pointerup', x, a.bottom - 2);
  eq(ids(app.doc.layers), 'cab'); eq(app.doc.settings.autoLayers, false); app.destroy();
});
test('tocar activa, tocar la activa abre opciones, dos toques enfocan', async () => {
  const app = await app3();
  app.doc.commit('x', (tx) => { tx.put(box('a')); tx.put(box('b', 200)); });
  const name = (id) => row(app, id).querySelector('.layer-name');
  name('a').click(); eq(app.doc.activeLayer.id, 'a'); await wait(320); assert(!app.root.querySelector('.popover'));
  name('a').click(); await wait(320); assert(app.root.querySelector('.layer-menu')); app.ui.closePopover();
  name('b').click(); name('b').click(); eq(app.features.layers.focused, 'b');
  near((await pixel(app, 120, 120))[3], 41, 3); eq((await pixel(app, 220, 120))[3], 255);
  name('b').click(); name('b').click(); eq(app.features.layers.focused, null); app.destroy();
});
test('mover la selección y capa automática nueva en el panel', async () => {
  const app = await app3(); let it;
  app.doc.commit('x', (tx) => { it = tx.put(box('a')); });
  app.selection.set([it.id]); app.features.layers.moveSelection('c'); eq(app.doc.get(it.id).layer, 'c');
  app.doc.commit('trazo', (tx) => tx.put(box(app.doc.layerFor(tx, 'lapiz', 'Lápices'))));
  eq(app.doc.activeLayer.name, 'Lápices'); eq(app.root.querySelector('.layer-row.active strong').textContent, 'Lápices'); app.destroy();
});
test('miniatura pintada', async () => {
  const app = await app3(); app.doc.commit('x', (tx) => tx.put(box('a'))); await wait(900);
  const c = row(app, 'a').querySelector('canvas'); eq([...c.getContext('2d').getImageData(44, 36, 1, 1).data].slice(0, 3), [255, 0, 0]); app.destroy();
});
