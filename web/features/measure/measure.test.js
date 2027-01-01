import { test, assert, eq, near, mount, drag, pixel, wait } from '../../tests/harness.js';
import * as U from './units.js';
import { measureStroke, frameOf, measuresOf, resizeMatrix, edgeOf, placeOn, turnBetween, angleOf, snapAngle } from './geometry.js';
import { uprightAngle, layout } from './label.js';
import { grabEnd } from './ruler.js';
import { patchFor } from './options.js';
import { strokePoints, mapPoints, applyMatrix, boundsOfPoints, inflate, polylineDistance, rotation, multiply, STRIDE } from '../../core/geom.js';

const u = (patch = {}) => ({ ...U.defaultUnits(), ...patch });
const CM = 96 / 2.54;

// ── Unidades ───────────────────────────────────────────────────────────────
test('96 unidades son una pulgada en cada unidad', () => {
  const cases = { in: '1 in', mm: '25,4 mm', cm: '2,54 cm', m: '0,03 m', px: '96 px', pt: '72 pt', ft: '0,08 ft', yd: '0,03 yd' };
  for (const [unit, out] of Object.entries(cases)) eq(U.format(96, u({ unit })), out);
  eq(U.format(96 * 63360, u({ unit: 'mi' })), '1 mi'); eq(U.format(CM * 250000, u({ unit: 'km' })), '2,5 km');
});
test('la unidad automática cambia en sus límites', () => {
  const f = (cm) => U.format(cm * CM, u());
  eq(f(0.9), '9 mm'); eq(f(1), '1 cm'); eq(f(99.9), '99,9 cm'); eq(f(100), '1 m'); eq(f(99900), '999 m'); eq(f(100000), '1 km');
  const g = (inch) => U.format(inch * 96, u({ unit: 'auto-imperial' }));
  eq(g(11.5), '11,5 in'); eq(g(12), '1 ft'); eq(g(63360), '1 mi');
});
test('precisión y ceros sobrantes', () => {
  eq(U.format(CM * 12.3456, u({ unit: 'cm', precision: 0 })), '12 cm'); eq(U.format(CM * 12.3456, u({ unit: 'cm', precision: 3 })), '12,346 cm');
  eq(U.format(CM * 100, u({ unit: 'cm', precision: 0 })), '100 cm'); eq(U.format(0, u({ unit: 'cm' })), '0 cm'); eq(U.format(-0.00001, u({ unit: 'cm' })), '0 cm');
  eq(U.format(NaN, u()), '–');
});
test('fracciones de pulgada y pies', () => {
  const f = (inch, patch) => U.format(inch * 96, u({ unit: 'auto-imperial', format: 'fraction', precision: 4, ...patch }));
  eq(f(4.5), '4 1/2"'); eq(f(0.5), '1/2"'); eq(f(40.5), '3\' 4 1/2"'); eq(f(36), "3'"); eq(f(36.5), '3\' 1/2"');
  eq(f(11.97, { precision: 2 }), "1'"); eq(f(40.5, { unit: 'in' }), '40 1/2"'); eq(f(0, {}), '0"');
  eq(f(81, { unit: 'yd' }), '2 1/4 yd'); eq(f(6, { unit: 'ft' }), '6"');
  eq(U.format(96, u({ unit: 'cm', format: 'fraction' })), '2,54 cm', 'lo métrico siempre en decimal');
});
test('la escala multiplica longitudes y, al cuadrado, áreas', () => {
  eq(U.format(CM, u({ scale: [1, 100] })), '1 m'); eq(U.format(CM * 4, u({ scale: [2, 1] })), '2 cm');
  eq(U.formatArea(CM * CM, u({ scale: [1, 100] })), '1 m²'); eq(U.formatArea(CM * CM, u()), '1 cm²');
  eq(U.formatArea(CM * CM * 0.5, u()), '50 mm²'); eq(U.formatArea(96 * 96 * 144, u({ unit: 'auto-imperial' })), '1 ft²');
});
test('leer medidas escritas', () => {
  const cm = (text, patch) => U.parse(text, u({ unit: 'cm', ...patch })) / CM;
  const cases = { '12,5 cm': 12.5, '12.5cm': 12.5, '2m': 200, '2 M': 200, '8': 8, ',5': 0.5, '1.234,5 mm': 123.45, '1,234.5 mm': 123.45, '1.000.000 mm': 100000,
    '3\' 4 1/2"': 102.87, "3'4": 101.6, '3′ 4½″': 102.87, '3 ft 4 in': 101.6, '4 1/2 in': 11.43, '1/2"': 1.27, '2 pies': 60.96, '1 pulgada': 2.54,
    '1 m 20': 120, '1 m 20 cm': 120, '1 yd 1 ft': 121.92, '72 pt': 2.54, '1 km': 100000, '0': 0 };
  for (const [text, value] of Object.entries(cases)) near(cm(text), value, 1e-6, text);
  for (const bad of ['', '  ', 'hola', '12 kg', '3 4', '4 in 3 ft', '-3 cm', '1/0 in', '1.2.3 cm', '12 cm x']) assert(Number.isNaN(cm(bad)), `«${bad}» no es una medida`);
});
test('un número solo usa la unidad a la vista y respeta la escala', () => {
  near(U.parse('2', u()), 2 * CM, 1e-9); near(U.parse('2', u(), CM * 300), 200 * CM, 1e-9); near(U.parse('2', u({ unit: 'auto-imperial' })), 192, 1e-9);
  near(U.parse('1 m', u({ scale: [1, 100] })), CM, 1e-9);
});
test('formatear y leer vuelve al mismo valor', () => {
  for (const unit of Object.keys(U.UNIT_NAMES)) for (const scale of [[1, 1], [1, 50], [2, 1]]) for (const w of [3, 96, 777.7, 54321]) {
    const s = u({ unit, scale, precision: 8 }); near(U.parse(U.format(w, s), s, w), w, Math.max(1e-3, 0.1), `${unit} ${w}`);
  }
  const f = u({ unit: 'auto-imperial', format: 'fraction', precision: 5 }); near(U.parse(U.format(4321, f), f), 4321, 96 / 64 + 1e-6);
});
test('leer áreas', () => {
  near(U.parseArea('4 m²', u(), 1), 4 * (100 * CM) ** 2, 1e-3); near(U.parseArea('4 cm2', u(), 1), 4 * CM * CM, 1e-6);
  near(U.parseArea('3,5', u(), CM * CM * 2), 3.5 * CM * CM, 1e-6); assert(Number.isNaN(U.parseArea('x', u(), 1)));
});
test('escalas escritas y calibradas', () => {
  eq(U.parseScale('1:50'), [1, 50]); eq(U.parseScale('2:1'), [1, 0.5]); eq(U.parseScale('75'), [1, 75]); eq(U.parseScale('1/4" = 1\''), [1, 48]);
  near(U.parseScale('1 cm = 2 m')[1], 200, 1e-9); eq(U.parseScale('0:3'), null); eq(U.parseScale('a'), null); eq(U.parseScale('1:0'), null);
  eq(U.scaleText([1, 50]), '1:50'); eq(U.scaleText([1, 0.5]), '2:1');
  near(U.calibrate(CM * 2, '4 m', u({ scale: [1, 7] }))[1], 200, 1e-9); eq(U.calibrate(10, 'x', u()), null); eq(U.calibrate(0, '4 m', u()), null);
});
test('unidad y formato se mantienen coherentes', () => {
  eq(patchFor(u({ unit: 'in' }), { format: 'fraction' }).precision, 4);
  const back = patchFor(u({ unit: 'in', format: 'fraction', precision: 4 }), { unit: 'cm' }); eq([back.format, back.precision], ['decimal', 2]);
});

// ── Geometría ──────────────────────────────────────────────────────────────
const square = [[0, 0], [100, 0], [100, 100], [0, 100]];
test('longitud, área y rectas de un trazo', () => {
  const open = measureStroke(strokePoints([[0, 0], [30, 40], [30, 140]])); eq(open.length, 150); eq(open.closed, false); eq(open.straight, null); eq(open.area, 0);
  const fill = measureStroke(strokePoints(square), { fill: true }); eq(fill.area, 10000); eq(fill.length, 400);
  eq(measureStroke(strokePoints([...square, [0, 0]])).area, 10000); eq(measureStroke([]).length, 0);
  const far = measureStroke(strokePoints(square.map(([x, y]) => [x + 1e7, y + 1e7])), { fill: true }); near(far.area, 10000, 1e-3);
  const line = measureStroke(strokePoints([[0, 0], [50, 0.2], [100, 0]])); assert(line.straight); near(line.length, 100, 1e-9);
});
const fakeKinds = { outline: (it) => it.quad };
const quadAt = (m) => ({ type: 'image', m, quad: [[0, 0], [80, 0], [80, 40], [0, 40]].map(([x, y]) => applyMatrix(m, x, y)) });
test('marco de una imagen girada y cambio de un solo lado', () => {
  const m = rotation(0.5), frame = frameOf([quadAt(m)], fakeKinds);
  near(frame.w, 80, 1e-9); near(frame.h, 40, 1e-9); near(frame.ang, 0.5, 1e-9); eq(measuresOf(frame), ['w', 'h']);
  const wide = frameOf([quadAt(multiply(resizeMatrix(frame, 'w', 200, false), m))], fakeKinds);
  near(wide.w, 200, 1e-6); near(wide.h, 40, 1e-6); near(wide.ang, 0.5, 1e-9);
  const both = frameOf([quadAt(multiply(resizeMatrix(frame, 'h', 80, true), m))], fakeKinds); near(both.w, 160, 1e-6);
  eq(resizeMatrix(frame, 'w', 0), null); eq(resizeMatrix(frame, 'area', 5), null);
});
test('los bordes miran hacia fuera y las rectas solo dan su longitud', () => {
  const box = frameOf([{ points: strokePoints(square), brush: 'fill' }], fakeKinds);
  eq(edgeOf(box, 'w', 0).n.map(Math.round), [0, 1]); eq(edgeOf(box, 'w', 1).n.map((v) => Math.round(v) + 0), [0, -1]);
  eq(edgeOf(box, 'h', 0).n.map((v) => Math.round(v) + 0), [1, 0]); eq(edgeOf(box, 'h', 1).n.map((v) => Math.round(v) + 0), [-1, 0]);
  eq(placeOn(edgeOf(box, 'w', 0), 5, 20).at, [55, 120]);
  const line = frameOf([{ points: strokePoints([[0, 0], [100, 0]]) }], fakeKinds); eq(measuresOf(line), ['length']);
  const e = edgeOf(line, 'length'); near(e.n[1], 1, 1e-9); assert(e.dim);
  eq(frameOf([{ type: 'label' }, { brush: 'mask-hard', points: strokePoints(square) }], fakeKinds), null);
});
test('ángulos de la regla y lectura de pie', () => {
  eq(angleOf([0, 0], [10, 0]), 0); near(angleOf([0, 0], [0, -10]), 90, 1e-9); near(angleOf([0, 0], [0, 10]), 270, 1e-9);
  const [x, y] = snapAngle([0, 0], [100, 3]); near(y, 0, 1e-9); assert(x > 100);
  for (let r = -7; r < 7; r += 0.37) for (let a = -4; a < 4; a += 0.31) assert(Math.cos(uprightAngle(a, r) + r) > -1e-5, 'texto boca abajo');
  eq(grabEnd({ a: [0, 0], b: [100, 0] }, [95, 4], 10), 'b'); eq(grabEnd({ a: [0, 0], b: [100, 0] }, [50, 0], 10), null); eq(grabEnd(null, [0, 0], 9), null);
});
test('la cota abre hueco para el texto o lo sube si no cabe', () => {
  const r = (len) => layout({ a: [0, 0], b: [len, 0], at: [len / 2, 0], ext: null, text: '12,5 cm', size: 14, dim: true });
  eq(r(400).y, 0); eq(r(400).lines.length, 2); assert(r(60).y < 0); eq(r(10).lines.length, 3);
});

test('la caja sigue el giro del trazo', () => {
  const at = (ang) => ({ points: strokePoints([[0, 0], [100, 0], [100, 50], [0, 50], [0, 0]].map(([x, y]) => applyMatrix(rotation(ang, 20, 30), x, y))) });
  near(turnBetween(at(0), at(0.7)), 0.7, 1e-6); near(turnBetween(at(0.7), at(0)), -0.7, 1e-6); eq(turnBetween(at(0), at(0)), 0);
  eq(turnBetween(at(0), { points: mapPoints(at(0).points, (x, y) => [x * 2, y]) }), 0, 'estirar no es girar');
  const f = frameOf([at(0.7)], fakeKinds, 0.7); near(f.w, 100, 1e-6); near(f.h, 50, 1e-6); near(f.ang, 0.7, 1e-9);
});

// ── En la aplicación ───────────────────────────────────────────────────────
async function setup(patch = {}, features = ['measure']) {
  const app = await mount(features);
  app.kinds.register('stroke', {
    draw(ctx, it) { ctx.strokeStyle = it.color; ctx.lineWidth = it.size; ctx.beginPath(); for (let i = 0; i < it.points.length; i += STRIDE) ctx.lineTo(it.points[i], it.points[i + 1]); ctx.stroke(); },
    bounds: (it) => inflate(boundsOfPoints(it.points), it.size / 2),
    transform: (it, m) => ({ ...it, points: mapPoints(it.points, (x, y) => applyMatrix(m, x, y)) }),
    hit: (it, x, y, tol) => polylineDistance(it.points, x, y) <= tol,
  });
  app.log = [];
  app.tools.register({ id: 'brush', onDown: () => app.log.push('down'), onUp: () => app.log.push('up') });
  app.tools.activate('brush');
  app.features.measure.setUnits({ on: true, unit: 'cm', ...patch });
  return app;
}
const put = (app, pairs, extra = {}) => { let it; app.doc.commit('trazo', (tx) => { it = tx.put({ type: 'stroke', brush: 'pen', color: '#ff0000', size: 2, points: strokePoints(pairs), ...extra }); }); return it; };
const rectAt = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
const labels = (app) => [...app.doc.all()].filter((it) => it.type === 'label');
const tagOf = (app, measure) => app.features.measure.tags.list().find((t) => t.measure === measure);

test('tocar una cota la fija en la capa Medidas y otro toque la suelta', async () => {
  const app = await setup(); const it = put(app, rectAt(200, 200, 192, 96)); app.selection.set([it.id]);
  eq(app.features.measure.tags.list().map((t) => [t.measure, t.text]), [['w', '5,08 cm'], ['h', '2,54 cm'], ['length', '15,24 cm'], ['area', '12,9 cm²']]);
  const t = tagOf(app, 'w'); await drag(app, [[t.x, t.y]]);
  eq(app.log, [], 'la herramienta no recibe el toque'); eq(labels(app).length, 1);
  const label = labels(app)[0]; eq(app.doc.layer(label.layer).name, 'Medidas'); assert(!('text' in label));
  eq(app.kinds.get('label').resolve(label).text, '5,08 cm');
  app.doc.undo(); eq(labels(app).length, 0); eq(app.doc.layers.length, 1); app.doc.redo();
  await drag(app, [[t.x, t.y]]); eq(labels(app).length, 0); app.destroy();
});
test('la etiqueta sigue a su elemento sin pasos de deshacer propios', async () => {
  const app = await setup(); const it = put(app, rectAt(200, 200, 192, 96)); app.selection.set([it.id]);
  const t = tagOf(app, 'w'); await drag(app, [[t.x, t.y]]);
  const id = labels(app)[0].id, kind = app.kinds.get('label'), before = app.kinds.bounds(app.doc.get(id));
  let changes = 0; app.events.on('doc:change', () => changes++);
  app.doc.commit('mover', (tx) => tx.put(app.kinds.transform(it, [2, 0, 0, 1, 0, 50])));
  await wait(40); assert(changes <= 2, `${changes} cambios`);
  eq(kind.resolve(app.doc.get(id)).text, '10,16 cm'); assert(app.kinds.bounds(app.doc.get(id)).y > before.y + 40, 'la caja se renueva');
  app.doc.undo(); await wait(); eq(kind.resolve(app.doc.get(id)).text, '5,08 cm'); near(app.kinds.bounds(app.doc.get(id)).y, before.y, 1e-6);
  app.doc.undo(); eq(labels(app).length, 0); app.doc.undo(); eq(app.doc.size, 0); eq(app.doc.canUndo, false); app.destroy();
});
test('el giro de la etiqueta se guarda y no se repite en otro dispositivo', async () => {
  const app = await setup(); const it = put(app, rectAt(200, 200, 192, 96)); app.selection.set([it.id]);
  const t = tagOf(app, 'w'); await drag(app, [[t.x, t.y]]); const id = labels(app)[0].id, saved = [];
  app.events.on('doc:change', ({ puts, origin }) => { if (origin === 'local' || origin === 'undo') saved.push(...puts.map((i) => i.id)); });
  const turned = app.kinds.transform(it, rotation(0.6, 300, 250));
  app.doc.commit('girar', (tx) => tx.put(turned)); await wait(); assert(saved.includes(id), 'la etiqueta girada se guarda');
  app.doc.undo(); await wait(); near(app.doc.get(id).angle, 0, 1e-6);
  saved.length = 0; app.doc.applyRemote({ puts: [turned] }); await wait(); eq(saved, []); near(app.doc.get(id).angle, 0, 1e-6); app.destroy();
});
test('al girar el elemento la etiqueta conserva la medida, también al deshacer', async () => {
  const app = await setup(); const it = put(app, rectAt(200, 200, 192, 96)); app.selection.set([it.id]);
  const t = tagOf(app, 'w'); await drag(app, [[t.x, t.y]]); const id = labels(app)[0].id, text = () => app.kinds.get('label').resolve(app.doc.get(id)).text;
  app.doc.commit('girar', (tx) => tx.put(app.kinds.transform(it, rotation(0.6, 300, 250)))); await wait(); eq(text(), '5,08 cm'); near(app.doc.get(id).angle, 0.6, 1e-6);
  app.doc.undo(); await wait(); eq(text(), '5,08 cm'); near(app.doc.get(id).angle, 0, 1e-6); app.destroy();
});
test('borrar el elemento esconde la etiqueta y deshacer la trae', async () => {
  const app = await setup(); const it = put(app, rectAt(200, 200, 192, 96)); app.selection.set([it.id]);
  const t = tagOf(app, 'w'); await drag(app, [[t.x, t.y]]); const id = labels(app)[0].id, kind = app.kinds.get('label');
  app.doc.commit('borrar', (tx) => tx.del(it.id)); await wait(); eq(kind.resolve(app.doc.get(id)), null); eq(app.kinds.bounds(app.doc.get(id)).w, 0);
  app.doc.undo(); await wait(); assert(app.kinds.bounds(app.doc.get(id)).w > 100); app.destroy();
});
test('duplicar elemento y etiqueta: la copia mide la copia', async () => {
  const app = await setup(); const it = put(app, rectAt(200, 200, 192, 96)); app.selection.set([it.id]);
  const t = tagOf(app, 'w'); await drag(app, [[t.x, t.y]]); const label = labels(app)[0]; let twin, copy;
  app.doc.commit('duplicar', (tx) => { twin = tx.put({ ...app.kinds.transform(it, [1, 0, 0, 1, 30, 30]), id: undefined, ...{ id: 'twin' } }); copy = tx.put({ ...label, id: 'copy' }); });
  await wait(); eq(app.doc.get(copy.id).targets, [twin.id]); eq(app.doc.get(label.id).targets, [it.id]); app.destroy();
});
test('mantener pulsado abre el valor exacto y reescala en un paso', async () => {
  const app = await setup(); const it = put(app, rectAt(200, 200, 192, 96)); app.selection.set([it.id]);
  const t = tagOf(app, 'w'); await drag(app, [[t.x, t.y]], { pause: 560 });
  const form = app.root.querySelector('.measure-edit'); assert(form, 'editor abierto'); eq(labels(app).length, 0);
  const field = form.querySelector('input'); field.value = 'nada'; form.requestSubmit(); assert(!form.querySelector('.measure-error').hidden);
  field.value = '10,16'; form.requestSubmit();
  eq([tagOf(app, 'w').text, tagOf(app, 'h').text], ['10,16 cm', '5,08 cm']); assert(!app.root.querySelector('.measure-edit'));
  app.doc.undo(); eq(tagOf(app, 'w').text, '5,08 cm'); app.destroy();
});
test('sin proporción solo cambia un lado; los bloqueados no cambian', async () => {
  const app = await setup(); const it = put(app, rectAt(200, 200, 192, 96)); app.selection.set([it.id]); const { tags } = app.features.measure;
  tags.resize([it.id], 'h', 192, false); eq([tagOf(app, 'w').text, tagOf(app, 'h').text], ['5,08 cm', '5,08 cm']);
  tags.resize([it.id], 'area', 192 * 192 * 4, true); eq(tagOf(app, 'w').text, '10,16 cm');
  app.doc.commit('b', (tx) => tx.put({ ...app.doc.get(it.id), locked: true })); eq(tags.resize([it.id], 'w', 50, true), false); app.destroy();
});
test('varias cosas elegidas suman y las cotas siguen al girar la vista', async () => {
  const app = await setup(); const a = put(app, [[200, 200], [296, 200]]), b = put(app, [[200, 300], [296, 300]]); app.selection.set([a.id, b.id]);
  eq(app.features.measure.tags.list().map((t) => t.text), ['2,54 cm', '2,65 cm', '5,08 cm']);
  app.view.set({ rot: Math.PI }); const t = tagOf(app, 'w'); assert(t.y > app.view.toScreen(200, 200)[1], 'el ancho queda debajo'); app.destroy();
});
test('la regla mide, se ajusta y se fija como cota libre', async () => {
  const app = await setup(); app.commands.run('measure.ruler'); eq(app.tools.active.id, 'ruler');
  await drag(app, [[100, 200], [200, 200], [292, 200]], { type: 'mouse' }); const r = app.features.measure.ruler; eq(r.segment.b, [292, 200]); eq(app.doc.size, 0);
  await drag(app, [[292, 200], [250, 200], [196, 200]], { type: 'mouse' }); eq(r.segment, { a: [100, 200], b: [196, 200] });
  app.root.querySelector('.measure-bar .btn').click(); eq(r.segment, null);
  const l = labels(app)[0], kind = app.kinds.get('label'); eq(kind.resolve(l).text, '2,54 cm'); assert(kind.hit(l, 148, 200, 4)); assert(!kind.hit(l, 148, 260, 4));
  eq(kind.resolve(kind.transform(l, [2, 0, 0, 2, 0, 0], { size: true })).text, '5,08 cm'); app.destroy();
});
test('fijar la escala desde una recta elegida y arrastrando', async () => {
  const app = await setup(); const it = put(app, [[200, 200], [200 + CM * 5, 200]]); app.selection.set([it.id]); const answer = async (v) => {
    await wait(); const d = app.root.querySelector('dialog'); d.querySelector('input').value = v; d.querySelector('form').requestSubmit(); await wait(); };
  app.commands.run('measure.calibrate'); await answer('10 m'); near(app.doc.settings.units.scale[1], 200, 1e-6); eq(tagOf(app, 'length').text, '1000 cm');
  app.selection.clear(); app.commands.run('measure.calibrate'); eq(app.tools.active.id, 'calibrate');
  await drag(app, [[100, 300], [150, 300], [100 + CM * 2, 300]], { type: 'mouse' }); await answer('1 m'); near(app.doc.settings.units.scale[1], 50, 1e-6);
  eq(app.tools.active.id, 'brush'); app.destroy();
});
test('medida en vivo: longitud, área en rellenos y nada en máscaras', async () => {
  const app = await setup(); const [fn] = app.hooks.strokeLabels, pts = strokePoints([[0, 0], [96, 0]]);
  eq(fn(pts, { brush: 'pen' }), '2,54 cm'); eq(fn(pts, { brush: { id: 'pen' } }), '2,54 cm'); eq(fn(pts, { brush: 'mask-hard' }), null);
  eq(fn(strokePoints(rectAt(0, 0, 96, 96)), { brush: 'fill' }), '6,45 cm²');
  app.features.measure.setUnits({ showLive: false }); eq(fn(pts, { brush: 'pen' }), null);
  app.features.measure.setUnits({ on: false, showLive: true }); eq(fn(pts, { brush: 'pen' }), null); app.destroy();
});
test('las etiquetas se ven en pantalla y solo se exportan con las medidas activas', async () => {
  const app = await setup(); app.doc.commit('x', (tx) => tx.put({ type: 'label', targets: null, measure: 'length', a: [100, 300.5], b: [500, 300.5], size: 14, arrows: true, color: '#0000ff', opacity: 1 }));
  const [item] = labels(app); eq((await pixel(app, 180, 300)).slice(0, 3), [0, 0, 255]);
  const out = () => { const ctx = document.createElement('canvas').getContext('2d'); ctx.canvas.width = 800; ctx.canvas.height = 600; app.scene.renderTo(ctx, { rect: { x: 0, y: 0, w: 800, h: 600 }, scale: 1 }); return [...ctx.getImageData(180, 300, 1, 1).data].slice(0, 3); };
  eq(out(), [0, 0, 255]); const svg = app.kinds.svg(item); assert(svg.includes('10,58 cm'));
  assert(!new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${svg}</svg>`, 'image/svg+xml').querySelector('parsererror'));
  app.commands.run('measure.toggle'); eq(out(), [251, 250, 247]); eq(app.kinds.svg(item), ''); app.destroy();
});
test('las cotas no quedan debajo de la barra de la selección', async () => {
  const app = await setup({}, ['grid', 'selection', 'measure']); if (!app.features.selection?.bar) return app.destroy();
  const it = put(app, rectAt(200, 110, 320, 200)); app.selection.set([it.id]); await wait(120);
  const bar = app.features.selection.bar.el.getBoundingClientRect(), tags = app.features.measure.tags.list(); eq(tags.length, 4);
  for (const t of tags) assert(t.y - 13 >= bar.bottom || t.y + 13 <= bar.top || t.x - t.w / 2 >= bar.right || t.x + t.w / 2 <= bar.left, `${t.measure} tapada`);
  const t = tagOf(app, 'w'); await drag(app, [[t.x, t.y]]); eq(labels(app).length, 1); eq(app.selection.size, 1, 'sigue elegido'); app.destroy();
});
test('opciones: unidad, fracciones y escala escrita', async () => {
  const app = await setup(); const anchor = document.createElement('i'); app.root.append(anchor); app.features.measure.options(anchor);
  const pop = () => app.root.querySelector('.measure-options'), sel = pop().querySelector('select');
  sel.value = 'in'; sel.dispatchEvent(new Event('change')); eq(app.doc.settings.units.unit, 'in');
  [...pop().querySelectorAll('button')].find((b) => b.textContent === 'Fracción').click(); eq([app.doc.settings.units.format, app.doc.settings.units.precision], ['fraction', 4]);
  const field = pop().querySelector('input.field'); field.value = '1:75'; field.dispatchEvent(new Event('change')); eq(app.doc.settings.units.scale, [1, 75]);
  app.ui.closePopover(); app.destroy();
});
