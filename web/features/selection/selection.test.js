import { test, assert, eq, near, mount, drag, pixel, wait } from '../../tests/harness.js';
import { applyMatrix, rotation } from '../../core/geom.js';
import * as F from './frame.js';
import { lassoTakes, expandGroups, combine } from './pick.js';
import { reorder, alignDeltas, distributeDeltas, units } from './arrange.js';
import { pack, parse, clone, createClipboard, markOf, markHtml } from './clipboard.js';

const hypot = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Polígono de cuatro puntos: sirve para mover, girar, escalar y deformar.
function addQuad(app) {
  const flat = (it) => { const xs = it.pts.map((p) => p[0]), ys = it.pts.map((p) => p[1]), x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; };
  app.kinds.register('quad', {
    draw(ctx, it) { ctx.fillStyle = it.color; ctx.globalAlpha = it.opacity ?? 1; ctx.beginPath(); it.pts.forEach((p) => ctx.lineTo(...p)); ctx.fill(); },
    bounds: flat, outline: (it) => it.pts, keyPoints: (it) => it.pts,
    hit: (it, x, y, tol) => { const b = flat(it); return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol; },
    transform: (it, m, { size }) => ({ ...it, pts: it.pts.map((p) => applyMatrix(m, ...p)), size: size ? it.size * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) : it.size }),
    warp: (it, fn) => ({ ...it, pts: it.pts.map((p) => fn(...p)) }),
  });
}
const quad = (x, y, patch = {}) => ({ type: 'quad', pts: [[x, y], [x + 60, y], [x + 60, y + 40], [x, y + 40]], color: '#ff0000', size: 2, opacity: 1, ...patch });
async function setup(items = [quad(200, 200)], prefs = {}) {
  const app = await mount(['selection']);
  addQuad(app);
  const log = [];
  app.tools.register({ id: 'brush', onDown: (e) => log.push(['down', Math.round(e.x)]), onMove: (e) => log.push(['move', Math.round(e.x)]), onUp: () => log.push(['up']), onCancel: () => log.push(['cancel']) });
  app.tools.activate('brush');
  for (const [k, v] of Object.entries({ holdMs: 60, highlightSelection: false, ...prefs })) app.prefs.set(k, v);
  const out = [];
  app.doc.commit('datos', (tx) => items.forEach((it) => out.push(tx.put(it))));
  return { app, log, items: out, ids: out.map((i) => i.id), get: (i) => app.doc.get(out[i].id) };
}
const loop = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0 + 2]];

// --- Cálculo puro ---------------------------------------------------------------------------------

test('caja orientada: vuelve a la medida original con el ángulo del giro', () => {
  const m = rotation(0.5, 30, 20), pts = [[0, 0], [100, 0], [100, 40], [0, 40]].map((p) => applyMatrix(m, ...p));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const bounds = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  const f = F.orientedFrame([{ outline: pts, bounds }], 0.5);
  near(f.w, 100); near(f.h, 40); near(hypot(F.frameCorners(f)[0], pts[0]), 0);
  const padded = F.orientedFrame([{ outline: pts, bounds: { x: bounds.x - 3, y: bounds.y - 3, w: bounds.w + 6, h: bounds.h + 6 } }], 0.5);
  near(padded.w, 106); near(padded.h, 46);
});
test('escalar con un tirador deja fijo el lado opuesto, también girada', () => {
  const f = { cx: 50, cy: 20, w: 100, h: 40, angle: 0.7 }, [a, , c] = F.frameCorners(f);
  const to = [c[0] + 30, c[1] - 12], m = F.resizeMatrix(f, [1, 1], ...to);
  near(hypot(applyMatrix(m, ...a), a), 0); near(hypot(applyMatrix(m, ...c), to), 0);
  const r = F.resizeMatrix(f, [1, 1], ...to, { ratio: true }), t = F.transformFrame(f, r);
  near(t.w / t.h, 2.5); near(t.angle, 0.7); near(hypot(applyMatrix(r, ...a), a), 0);
  const side = F.transformFrame(f, F.resizeMatrix(f, [1, 0], ...to)); near(side.h, 40);
  const mid = F.resizeMatrix(f, [1, 1], ...to, { anchor: [50, 20] }); near(hypot(applyMatrix(mid, 50, 20), [50, 20]), 0);
});
test('escalar nunca aplasta a cero ni toca un eje sin medida', () => {
  const f = { cx: 50, cy: 0, w: 100, h: 0.001, angle: 0 };
  const m = F.resizeMatrix(f, [1, 1], 200, 90, { minSize: 1 }); near(m[0], 2); near(m[3], 1);
  const z = F.resizeMatrix({ ...f, h: 40 }, [1, 0], 0, 0); assert(Math.abs(z[0]) >= 0.01);
});
test('la caja sigue el giro y el volteo no le da media vuelta', () => {
  const f = { cx: 10, cy: 10, w: 50, h: 20, angle: 0.3 };
  near(F.transformFrame(f, rotation(0.4, 0, 0)).angle, 0.7);
  near(F.transformFrame(f, F.scaleAbout(f, -1, 1, 10, 10)).angle, 0.3); near(F.transformFrame(f, F.scaleAbout(f, 1, -1, 10, 10)).angle, 0.3);
  near(Math.abs(F.transformFrame(f, rotation(Math.PI, 0, 0)).angle), Math.PI - 0.3);
});
test('imán de 15° y ajuste por el punto más cercano', () => {
  const d = Math.PI / 180;
  near(F.magnetAngle(31 * d), 30 * d, 1e-9); near(F.magnetAngle(37 * d), 37 * d, 1e-9); near(F.magnetAngle(38 * d, { strict: true }), 45 * d, 1e-9);
  const grid = (x, y) => { const s = [Math.round(x / 10) * 10, Math.round(y / 10) * 10]; return Math.hypot(s[0] - x, s[1] - y) < 4 ? s : [x, y]; };
  eq(F.snapDelta([[0, 0], [17, 0]], 21, 0, grid), [20, 0]); eq(F.snapDelta([[5, 5]], 0, 0, grid), [0, 0]);
});
test('perspectiva: lleva cada esquina a su sitio y la afín reproduce un paralelogramo', () => {
  const f = { cx: 50, cy: 50, w: 100, h: 60, angle: 0.2 }, src = F.frameCorners(f), q = src.map((p, i) => (i === 1 ? [p[0] + 25, p[1] - 18] : p));
  const fn = F.perspective(f, q); src.forEach((p, i) => near(hypot(fn(...p), q[i]), 0, 1e-6));
  assert(!F.isParallelogram(q)); assert(F.isConvex(q)); assert(!F.isConvex([[0, 0], [10, 0], [2, 2], [0, 10]]));
  const skew = src.map((p, i) => (i < 2 ? [p[0] + 15, p[1]] : p)); assert(F.isParallelogram(skew));
  const m = F.affineFrom(src.slice(0, 3), skew.slice(0, 3)); near(hypot(applyMatrix(m, ...src[3]), skew[3]), 0, 1e-6);
  near(hypot(applyMatrix(F.linearize((x, y) => [2 * x + 1, y - 3], 4, 4), 7, 9), [15, 6]), 0, 1e-6);
});
test('tiradores: una caja pequeña deja hueco para agarrarla', () => {
  const l = F.layoutHandles([[100, 100], [106, 100], [106, 104], [100, 104]], { viewport: { w: 800, h: 600, top: 56 } });
  eq(F.pickHandle(l.handles, 103, 102, 15), null); assert(l.handles.every((h) => h.type !== 'side'));
  const top = F.layoutHandles([[100, 60], [300, 60], [300, 200], [100, 200]], { viewport: { w: 800, h: 600, top: 56 } });
  assert(top.handles.find((h) => h.type === 'rotate').y > 200, 'el giro baja si arriba no cabe');
});
test('la barra esquiva la rueda y los paneles', () => {
  const area = { x: 8, y: 64, w: 895, h: 800 }, size = { w: 660, h: 48 }, wheel = { x: 10, y: 64, w: 220, h: 220 };
  const p = F.placeBar({ x: 0, y: 290, w: 810, h: 330 }, size, area, 12, [wheel]);
  assert(p.x >= wheel.x + wheel.w || p.y >= wheel.y + wheel.h || p.y + 48 <= wheel.y, `tapa la rueda en ${p.x},${p.y}`);
  eq(F.placeBar({ x: 300, y: 300, w: 100, h: 80 }, size, area, 12, []).side, 'top');
});
test('un elemento que multiplica se resalta entero al seleccionarlo', async () => {
  const { app } = await setup([quad(200, 200)], { highlightSelection: true });
  const spec = app.kinds.get('quad');
  app.kinds.register('wash', { ...spec, composite: () => 'multiply' });
  let wash; app.doc.commit('aguada', (tx) => { wash = tx.put(quad(400, 200, { type: 'wash' })); });
  app.selection.set([wash.id]); await app.scene.settled();
  const up = await pixel(app, 430, 220, '.cv-live'), rest = await pixel(app, 230, 220);
  app.destroy();
  assert(up[0] > 240 && up[3] > 240, `aguada atenuada: ${up}`);
  assert(rest[1] > 60 || rest[3] < 200, `el resto debe atenuarse: ${rest}`);
});
test('la barra no tapa la selección ni se sale', () => {
  const area = { x: 8, y: 64, w: 784, h: 528 }, size = { w: 400, h: 48 };
  const over = (p, b) => p.x < b.x + b.w && p.x + size.w > b.x && p.y < b.y + b.h && p.y + size.h > b.y;
  for (const [b, side] of [[{ x: 300, y: 300, w: 100, h: 80 }, 'top'], [{ x: 0, y: 66, w: 90, h: 80 }, 'bottom'], [{ x: 20, y: 70, w: 200, h: 515 }, 'right'], [{ x: 560, y: 70, w: 200, h: 515 }, 'left'], [{ x: 0, y: 0, w: 800, h: 600 }, 'dock'], [{ x: 2000, y: 2000, w: 50, h: 50 }, 'dock']]) {
    const p = F.placeBar(b, size, area); eq(p.side, side);
    assert(p.x >= 8 && p.y >= 64 && p.x + size.w <= 792 && p.y + size.h <= 592, `fuera: ${side}`);
    if (b.w < 800) assert(!over(p, b), `tapa: ${side}`);
  }
});
test('lazo: entero o con solo tocarlo', () => {
  const poly = [[0, 0], [100, 0], [100, 100], [0, 100]], line = (x0, x1) => [[x0, 50], [x1, 50]];
  assert(lassoTakes(poly, line(10, 90), { partial: false })); assert(!lassoTakes(poly, line(10, 190), { partial: false })); assert(lassoTakes(poly, line(10, 190)));
  assert(lassoTakes(poly, line(-50, 150)), 'cruza sin puntos dentro'); assert(!lassoTakes(poly, line(150, 190)));
  const big = [[-50, -50], [200, -50], [200, 200], [-50, 200]]; assert(lassoTakes(poly, big, { closed: true })); assert(!lassoTakes(poly, big.slice(0, 3)));
  const u = [[0, 0], [100, 0], [100, 100], [60, 100], [60, 30], [40, 30], [40, 100], [0, 100]];      // los dos extremos dentro, el centro fuera
  assert(!lassoTakes(u, [[20, 80], [80, 80]], { partial: false }));
});
test('grupos completos; lo ya elegido se resta', () => {
  eq(expandGroups(['a'], [{ id: 'a', group: 'g' }, { id: 'b', group: 'g' }, { id: 'c', group: null }]), ['a', 'b']);
  eq(expandGroups(['b'], [{ id: 'a', connector: { id: 'a' } }, { id: 'b', connector: { id: 'a' } }, { id: 'c' }]), ['b', 'a']);
  eq(combine(['a'], ['a', 'b']), ['a', 'b']); eq(combine(['a', 'b'], ['a']), ['b']); eq(combine(['a'], []), ['a']);
});
test('orden: frente, fondo, un paso y sin decimales de sobra', () => {
  const list = [1, 2, 3, 4].map((z) => ({ id: `i${z}`, z })), run = (ids, dir, l = list, t) => {
    const m = reorder(l, new Set(ids), dir, t); return l.map((it) => ({ id: it.id, z: m.get(it.id) ?? it.z })).sort((a, b) => a.z - b.z).map((i) => i.id[1]).join('');
  };
  eq(run(['i1'], 'front'), '2341'); eq(run(['i3', 'i4'], 'back'), '3412'); eq(run(['i2'], 'forward'), '1324'); eq(run(['i3'], 'backward'), '1324');
  eq(run(['i1'], 'forward', list, (a, b) => b.id === 'i3'), '2314'); eq(run(['i4'], 'front'), '1234'); eq(reorder(list, new Set(['i4']), 'front').size, 0);
  const tight = [{ id: 'i1', z: 1 }, { id: 'i2', z: 2 }, { id: 'i3', z: 2 + 1e-9 }]; eq(run(['i1'], 'forward', tight), '213');
});
test('alinear y repartir', () => {
  const r = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 15, y: 5, w: 20, h: 10 }, { x: 90, y: 9, w: 10, h: 10 }];
  eq(alignDeltas(r, { x: 0, y: 0, w: 100, h: 19 }, 'right').map((d) => d[0]), [90, 65, 0]);
  eq(distributeDeltas(r, 'x').map((d) => d[0]), [0, 25, 0]);
  eq(units([{ id: 'a', group: 'g' }, { id: 'b' }, { id: 'c', group: 'g' }], (l) => l.length).map((u) => u.rect), [2, 1]);
});
test('portapapeles: copias con ids y grupos nuevos', () => {
  let n = 0; const out = clone([{ id: 'a', group: 'g', layer: 'L', z: 4, locked: true }, { id: 'b', group: 'g', layer: 'L', z: 5 }], () => 'M', () => `n${n++}`);
  eq(new Set(out.map((i) => i.id)).size, 2); eq(out[0].group, out[1].group); assert(out[0].group !== 'g'); eq([out[0].layer, out[0].z, out[0].locked], ['M', null, false]);
  eq(parse('{"x":1}'), null); eq(parse('no'), null);
  const data = pack([{ id: 'a' }], { x: 0, y: 0, w: 1, h: 1 }, 'abc'); eq(parse(JSON.stringify(data)), data);
  eq(markOf({ getData: (t) => (t === 'text/html' ? markHtml('abc') : '') }), 'abc'); eq(markOf({ getData: () => '' }), null);
  const full = createClipboard({ storage: { getItem: () => null, setItem() { throw new Error('lleno'); }, removeItem() {} } }); eq(full.set(data), false); eq(full.get().id, 'abc');
});

// --- Interacción ----------------------------------------------------------------------------------

test('al duplicar un diagrama los extremos siguen la copia y sueltan destinos ajenos', () => {
  const connector = { a: { id: 'caja', port: 1 }, b: { id: 'externa', port: 0 }, part: 0 };
  const [arrow, box] = clone([{ id: 'flecha', connector }, { id: 'caja' }]);
  eq(arrow.connector, { a: { id: box.id, port: 1 }, b: null, part: 0 });
  eq(connector.a.id, 'caja'); eq(connector.b.id, 'externa');
});

// Si falla una aserción, la aplicación anterior no debe quedarse escuchando
// las teclas y el portapapeles de los recorridos siguientes.
async function diagram(run) {
  const app = await mount(['ink', 'selection', 'objects']);
  try { await run(app); } finally { app.destroy(); }
}
test('lápiz de edición: mover al primer contacto, cambiar de objeto y rodear sin dejar tinta', () => diagram(async (app) => {
  const { objects, selection } = app.features;
  const a = objects.insert('formas/rectangulo', [200, 310]);
  const b = objects.insert('formas/circulo', [580, 310]);
  app.selection.clear();
  app.commands.run('selection.pen'); eq(app.tools.active.id, 'edit');
  await drag(app, [[200, 310], [220, 320], [255, 340]]);
  eq(app.selection.ids, a); near(selection.frame.cx, 255); near(selection.frame.cy, 340);
  app.doc.undo(); near(selection.frame.cx, 200);
  await drag(app, [[580, 310]]); eq(app.selection.ids, b);
  await drag(app, [[30, 80], [760, 80], [760, 540], [30, 540], [30, 80]]);
  eq(app.selection.size, a.length + b.length);
  await drag(app, [[50, 100]]); eq(app.selection.size, 0);
  eq(app.doc.size, a.length + b.length);
  eq(app.tools.active.id, 'edit');
}));
test('lápiz de edición: arrastrar texto lo mueve y tocarlo abre el editor', async () => {
  const app = await mount(['text', 'selection']);
  try {
    app.prefs.set('fingerAction', 'pan');
    app.commands.run('tool.text');
    await drag(app, [[220, 300]], { type: 'touch' });
    const area = app.root.querySelector('textarea');
    assert(area && app.features.text.editing);
    area.value = 'Texto de prueba'; area.dispatchEvent(new Event('input'));
    app.commands.run('selection.pen');
    eq(app.doc.size, 1);
    const [note] = app.doc.all();
    await drag(app, [[230, 300], [270, 320]]);
    eq(app.features.text.editing, null);
    near(app.doc.get(note.id).m[4], note.m[4] + 40);
    app.selection.clear();
    await drag(app, [[270, 320]]);
    eq(app.features.text.editing, note.id);
    eq(app.root.querySelector('textarea').value, 'Texto de prueba');
  } finally { app.destroy(); }
});
test('figura hueca: al volver se elige el interior, se redimensiona y se mueve desde el centro', () => diagram(async (app) => {
  const ids = app.features.objects.insert('formas/rectangulo', [400, 300]);
  assert(ids.length); app.selection.clear();
  eq(app.tools.active.id, 'edit'); app.tools.activate('brush');
  app.prefs.set('fingerAction', 'pan');
  await drag(app, [[400, 300]], { type: 'touch' });
  eq(app.selection.ids, ids); eq(app.tools.active.id, 'edit'); app.selection.clear(); app.tools.activate('brush');
  await drag(app, [[400, 300]], { type: 'mouse' });
  eq(app.selection.ids, ids); eq(app.tools.active.id, 'edit'); eq(app.doc.size, ids.length);
  const selection = app.features.selection, before = selection.frame;
  const corner = F.layoutHandles(F.frameCorners(before)).handles[2];
  await drag(app, [[corner.x, corner.y], [corner.x + 80, corner.y + 50]]);
  const after = selection.frame;
  assert(after.w > before.w + 50); assert(after.h > before.h + 20);
  await drag(app, [[after.cx, after.cy], [after.cx + 60, after.cy + 30]]);
  near(selection.frame.cx, after.cx + 60); near(selection.frame.cy, after.cy + 30);
  app.selection.clear(); app.tools.activate('select');
  await drag(app, [[after.cx + 60, after.cy + 30]]);
  eq(app.selection.ids, ids); eq(app.tools.active.id, 'edit');
  app.selection.clear(); app.tools.activate('brush'); app.prefs.set('holdMs', 40);
  await drag(app, [[after.cx + 60, after.cy + 30]], { pause: 110 });
  eq(app.selection.ids, ids); eq(app.tools.active.id, 'edit');
}));

test('extremos de flecha y línea: imán, deshacer, mover destino y soltar el anclaje', async () => {
  for (const kind of ['flecha', 'linea']) await diagram(async (app) => {
    const obj = app.features.objects;
    const box = obj.insert('formas/rectangulo', [620, 340]);
    const ids = obj.insert(`flechas/${kind}`, [300, 250]);
    const items = () => ids.map(app.doc.get);
    const ends = () => obj.endpoints(items());
    const port = () => obj.anchors().find((p) => box.includes(p.id) && p.port === 3);
    const [a, b] = ends(), target = port();
    app.view.set({ zoom: 1.15, rot: 0.17 });
    const screen = (p) => app.view.toScreen(...p);
    const snap = screen([target.x + 6, target.y - 4]);
    await drag(app, [screen(b), snap], { step: 25 });
    eq(items()[0].connector.b.id, target.id);
    near(hypot(a, ends()[0]), 0); near(hypot([target.x, target.y], ends()[1]), 0);
    app.doc.undo(); near(hypot(b, ends()[1]), 0); eq(items()[0].connector.b, null);
    app.doc.redo(); app.selection.set(box);
    await drag(app, [screen([620, 340]), screen([590, 390])]);
    near(port().y, target.y + 50, 1.5); near(hypot([port().x, port().y], ends()[1]), 0);
    app.selection.set(ids);
    await drag(app, [screen(ends()[1]), screen([480, 260])], { up: false });
    app.input.cancel(); eq(items()[0].connector.b.id, target.id);
    await drag(app, [screen(ends()[1]), screen([480, 260])]);
    eq(items()[0].connector.b, null); near(hypot([480, 260], ends()[1]), 0, 1.5);
  });
});

test('lazo: suma, resta y toque en vacío', async () => {
  const { app, ids } = await setup([quad(100, 150), quad(300, 150), quad(500, 150)]);
  app.tools.activate('select');
  await drag(app, loop(80, 130, 180, 210)); eq(app.selection.ids, [ids[0]]);
  await drag(app, loop(280, 130, 380, 210)); eq(app.selection.size, 2);
  await drag(app, loop(480, 260, 580, 130)); eq(app.selection.size, 3);
  await drag(app, [[60, 300], [60, 120], [180, 120], [180, 300], [62, 300]]); eq(app.selection.has(ids[0]), false); eq(app.selection.size, 2);
  await drag(app, [[700, 500]]); eq(app.selection.size, 0); app.destroy();
});
test('filtros: parcial, bloqueados, capa activa y capas ocultas', async () => {
  const { app, ids } = await setup([quad(100, 150), quad(300, 150, { locked: true })]);
  app.tools.activate('select'); app.prefs.set('select.partial', false);
  await drag(app, loop(80, 130, 130, 210)); eq(app.selection.size, 0);
  app.prefs.set('select.partial', true); await drag(app, loop(80, 130, 130, 210)); eq(app.selection.size, 1); app.selection.clear();
  await drag(app, loop(280, 130, 380, 210)); eq(app.selection.size, 0);
  app.prefs.set('select.locked', true); await drag(app, loop(280, 130, 380, 210)); eq(app.selection.ids, [ids[1]]);
  const first = app.doc.layers[0];
  app.doc.commit('capa', (tx) => tx.layers([first, { ...first, id: 'L2', name: 'Dos' }])); app.doc.setActiveLayer('L2');
  app.prefs.set('select.allLayers', false); app.features.selection.selectAll(); eq(app.selection.size, 0);
  app.prefs.set('select.allLayers', true); app.features.selection.selectAll(); eq(app.selection.size, 2);
  app.doc.commit('ocultar', (tx) => tx.layers(app.doc.layers.map((l) => (l.id === first.id ? { ...l, visible: false } : l))));
  eq(app.selection.size, 0); app.features.selection.selectAll(); eq(app.selection.size, 0); app.destroy();
});
test('lápiz: un toque con deriva elige una vez y no desplaza la figura', async () => {
  for (const mode of ['lasso', 'pick', 'edit']) {
    const { app, ids, get } = await setup(undefined, { 'select.tool': mode });
    app.tools.activate(mode === 'edit' ? 'edit' : 'select');
    await drag(app, [[190, 220], [182, 221]], { tiltX: 45 });
    eq(app.selection.ids, ids, mode); eq(get(0).pts[0], [200, 200], mode);
    app.destroy();
  }
});
test('editar: se puede tocar otro objeto dentro del marco seleccionado', async () => {
  const { app, ids } = await setup([quad(100, 200), quad(400, 200), quad(250, 200)]);
  app.tools.activate('edit'); app.selection.set(ids.slice(0, 2));
  await drag(app, [[280, 220]]);
  eq(app.selection.ids, [ids[2]]); app.destroy();
});
test('selector: elige al soltar, también con Mayús desde el lazo', async () => {
  const { app, ids } = await setup([quad(100, 150), quad(300, 150)], { 'select.tool': 'pick' });
  app.tools.activate('select');
  await drag(app, [[20, 400], [120, 170]], { up: false }); eq(app.selection.size, 0);
  await drag(app, [[120, 170]]); eq(app.selection.ids, [ids[0]]);
  await drag(app, [[320, 170]]); eq(app.selection.size, 2);
  await drag(app, [[120, 170]]); eq(app.selection.ids, [ids[1]], 'tocar dentro de la caja quita');
  app.selection.clear(); app.prefs.set('select.tool', 'lasso');
  await drag(app, [[120, 170]], { shiftKey: true }); await drag(app, [[320, 170]], { shiftKey: true }); eq(app.selection.size, 2); app.destroy();
});
test('mover desde cualquier herramienta: un solo paso de deshacer', async () => {
  const { app, log, ids, get } = await setup();
  app.selection.set(ids);
  await drag(app, [[215, 215], [230, 215], [265, 245]]); eq(get(0).pts[0], [250, 230]); eq(log, []); near(app.features.selection.frame.cx, 280);
  app.doc.undo(); eq(get(0).pts[0], [200, 200]); near(app.features.selection.frame.cx, 230); app.destroy();
});
test('fuera de la caja: toque quita, arrastre llega entero a la herramienta', async () => {
  const { app, log, ids } = await setup();
  app.selection.set(ids);
  await drag(app, [[500, 400], [502, 400], [520, 400]]); eq(log, [['down', 500], ['move', 502], ['move', 520], ['up']]); eq(app.selection.size, 1);
  await drag(app, [[500, 400]]); eq(app.selection.size, 0); eq(log.length, 4); app.destroy();
});
test('mantener pulsado elige y arrastra; con y sin selección previa', async () => {
  const { app, ids, get } = await setup([quad(200, 200), quad(400, 400)]);
  await drag(app, [[220, 220]], { up: false }); await wait(110); eq(app.selection.ids, [ids[0]]);
  const go = (n, x, y) => app.stage.dispatchEvent(new PointerEvent(n, { bubbles: true, pointerId: 1, pointerType: 'pen', clientX: x, clientY: y, buttons: n === 'pointerup' ? 0 : 1 }));
  go('pointermove', 240, 220); go('pointermove', 250, 230); go('pointerup', 250, 230);
  eq(get(0).pts[0], [230, 210]); eq(app.tools.active.id, 'brush');
  await drag(app, [[420, 420]], { up: false }); await wait(110); go('pointermove', 440, 420); go('pointerup', 440, 420);
  eq(app.selection.ids, [ids[1]]); eq(get(1).pts[0], [420, 400]); eq(app.tools.active.id, 'brush'); app.destroy();
});
test('dos dedos sobre la selección mueven la cámara y no el dibujo', async () => {
  const { app, ids, get } = await setup();
  app.prefs.set('fingerAction', 'draw'); app.selection.set(ids);
  await drag(app, [[215, 215], [235, 215]], { type: 'touch', id: 5, up: false });
  await drag(app, [[300, 300], [400, 380]], { type: 'touch', id: 6 }); await drag(app, [[235, 215]], { type: 'touch', id: 5 });
  eq(get(0).pts[0], [200, 200]); assert(!app.features.selection.transformer.dragging); app.destroy();
});
test('escalar cambia el grosor, estirar lo conserva y bloqueado no escala', async () => {
  const { app, ids, get } = await setup([quad(200, 200)], { 'select.proportional': false });
  app.selection.set(ids);
  const corner = [268, 248];                                   // esquina inferior derecha más el margen
  await drag(app, [corner, [300, 260], [328, 288]]); near(get(0).pts[2][0], 320); near(get(0).pts[2][1], 280); near(get(0).size, 4);
  app.doc.undo(); app.prefs.set('select.mode', 'stretch');
  await drag(app, [corner, [300, 260], [328, 288]]); near(get(0).pts[2][0], 320); eq(get(0).size, 2);
  app.doc.undo(); app.prefs.set('select.mode', 'locked'); await drag(app, [corner, [300, 260], [328, 288]]); eq(get(0).size, 2); near(get(0).pts[1][0] - get(0).pts[0][0], 60); app.destroy();
});
test('girar: imán, la caja acompaña y deshacer la devuelve', async () => {
  const { app, ids } = await setup([quad(200, 250)]);
  app.selection.set(ids); const S = app.features.selection, k = S.transformer, c = [230, 270];
  const knob = [230, 250 - 8 - 34], at = (deg) => { const a = (deg * Math.PI) / 180, r = c[1] - knob[1]; return [c[0] + r * Math.sin(a), c[1] - r * Math.cos(a)]; };
  await drag(app, [knob, at(20), at(31)]); near((S.frame.angle * 180) / Math.PI, 30, 1e-6); near(S.frame.w, 60); near(S.frame.h, 40);
  k.setValue('angle', 90); near(S.frame.angle, Math.PI / 2, 1e-6); near(app.kinds.boundsOf(app.selection.items()).h, 60);
  app.doc.undo(); near((S.frame.angle * 180) / Math.PI, 30, 1e-6); app.doc.undo(); near(S.frame.angle, 0, 1e-9); app.destroy();
});
test('esquina marcada deforma y dos esquinas inclinan', async () => {
  const { app, ids, get } = await setup([{ ...quad(0, 0), pts: [[200, 200], [400, 200], [400, 350], [200, 350]] }]);
  app.selection.set(ids);
  await drag(app, [[408, 192]]); eq(app.features.selection.transformer.armed, [1]);
  await drag(app, [[408, 192], [420, 180], [438, 172]]); const p = get(0).pts; near(hypot(p[1], [430, 180]), 0, 0.01); near(hypot(p[3], [200, 350]), 0, 0.01);
  app.doc.undo(); app.selection.clear(); app.selection.set(ids);
  await drag(app, [[408, 192]]); await drag(app, [[192, 192]]); await drag(app, [[408, 192], [430, 192], [448, 192]]);
  near(hypot(get(0).pts[0], [240, 200]), 0, 0.01); near(hypot(get(0).pts[1], [440, 200]), 0, 0.01); near(hypot(get(0).pts[2], [400, 350]), 0, 0.01); app.destroy();
});
test('valores exactos y volteo', async () => {
  const { app, ids, get } = await setup([quad(200, 200)], { 'select.proportional': false });
  app.selection.set(ids); const k = app.features.selection.transformer;
  k.setValue('x', 10); k.setValue('y', 20); k.setValue('w', 120); k.setValue('h', 20); eq(k.values(), { x: 10, y: 20, w: 120, h: 20, angle: 0 });
  app.prefs.set('select.proportional', true); k.setValue('w', 60); near(k.values().h, 10);
  const a = get(0).pts[0]; k.flip('h'); near(get(0).pts[0][0], a[0] + 60); near(k.values().x, 10); app.destroy();
});
test('ajuste a la cuadrícula al mover y al escalar', async () => {
  const { app, ids, get } = await setup([quad(203, 200)], { 'select.proportional': false });
  app.features.grid = { snapPoint: (x, y) => { const s = [Math.round(x / 50) * 50, Math.round(y / 50) * 50]; return Math.hypot(s[0] - x, s[1] - y) < 12 ? s : [x, y]; } };
  app.selection.set(ids); await drag(app, [[220, 220], [240, 230], [264, 275]]); eq(get(0).pts[0], [250, 250]); app.destroy();
});
test('duplicar, agrupar, elegir el grupo, bloquear y borrar', async () => {
  const { app, ids } = await setup([quad(100, 150), quad(300, 150)]);
  const S = app.features.selection, run = app.commands.run;
  S.selectAll(); run('selection.group'); app.selection.clear(); app.tools.activate('select');
  await drag(app, loop(80, 130, 180, 210)); eq(app.selection.size, 2);
  run('selection.duplicate'); eq(app.doc.size, 4); eq(app.selection.size, 2); const g = app.selection.items()[0].group; assert(g && g !== app.doc.get(ids[0]).group);
  S.actions.lock(true); run('selection.delete'); eq(app.doc.size, 4, 'lo bloqueado no se borra'); S.actions.lock(false); run('selection.delete'); eq(app.doc.size, 2); eq(app.selection.size, 0);
  app.doc.undo(); eq(app.doc.size, 4); app.destroy();
});
test('teclas: flechas unidas en un paso, orden y teclado completo', async () => {
  const { app, ids, get } = await setup([quad(100, 150), quad(120, 160)]);
  const key = (k, o = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
  app.selection.set([ids[0]]); key('ArrowRight'); key('ArrowRight'); key('ArrowDown', { shiftKey: true }); eq(get(0).pts[0], [102, 160]); app.doc.undo(); eq(get(0).pts[0], [100, 150]);
  key(']', { ctrlKey: true }); eq(app.doc.list(get(0).layer).map((i) => i.id), [ids[1], ids[0]]);
  key('a', { ctrlKey: true }); eq(app.selection.size, 2); key('Escape'); eq(app.selection.size, 0); key('v'); eq(app.tools.active.id, 'select'); app.destroy();
});
test('copiar y pegar en otro dibujo; un archivo ajeno pasa de largo', async () => {
  const boom = (e) => console.error(e.error); window.addEventListener('error', boom);
  const { app, ids } = await setup([quad(100, 150)]);
  const S = app.features.selection; app.selection.set(ids); S.copy({ quiet: true });
  const event = (fill) => { const d = new DataTransfer(); fill(d); const e = new Event('paste', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: d }); document.body.dispatchEvent(e); return e; };
  app.doc.load({}); eq(app.doc.size, 0);
  eq(event((d) => d.items.add(new File(['x'], 'a.png', { type: 'image/png' }))).defaultPrevented, false); eq(app.doc.size, 0);
  const id = JSON.parse(localStorage.getItem('masmelo:clipboard')).id;
  eq(event((d) => { d.items.add(new File(['x'], 'a.png', { type: 'image/png' })); d.setData('text/html', `<img alt="masmelo:${id}">`); }).defaultPrevented, true);
  eq(app.doc.size, 1); near(app.features.selection.frame.cx, 400); near(app.features.selection.frame.cy, 300); app.destroy();
});
test('cambiar color y tamaño no mueve la caja girada', async () => {
  const { app, ids, get } = await setup(); app.selection.set(ids); const S = app.features.selection;
  S.transform(rotation(0.5, 230, 220)); S.actions.restyle('Color', { color: '#00ff00', brush: 'pen' }, 'c'); eq(get(0).color, '#00ff00'); eq('brush' in get(0), false); near(S.frame.angle, 0.5); near(S.frame.w, 60); app.destroy();
});
test('en vivo: se ve en su nuevo sitio, no en el viejo, y al soltar queda en la base', async () => {
  const { app, ids } = await setup(); app.selection.set(ids);
  await drag(app, [[215, 215], [300, 215], [415, 315]], { up: false });
  eq((await pixel(app, 240, 210))[3], 0, 'base vacía'); eq((await pixel(app, 440, 310, '.cv-live')).slice(0, 3), [255, 0, 0]); eq(app.doc.get(ids[0]).pts[0], [200, 200]);
  app.input.cancel(); await wait(40); eq((await pixel(app, 240, 210))[0], 255, 'cancelar lo devuelve'); eq((await pixel(app, 440, 310, '.cv-live'))[3], 0); app.destroy();
});
test('resaltado: atenúa el resto y pone la selección delante', async () => {
  const { app, ids } = await setup([quad(100, 150), quad(300, 150, { color: '#0000ff' })], { highlightSelection: true });
  app.selection.set([ids[0]]); await app.scene.settled();
  near((await pixel(app, 320, 170))[3], 77, 3); eq((await pixel(app, 120, 170))[3], 0); eq((await pixel(app, 120, 170, '.cv-live')).slice(0, 4), [255, 0, 0, 255]);
  app.selection.clear(); await app.scene.settled(); eq((await pixel(app, 320, 170))[3], 255); eq((await pixel(app, 120, 170))[3], 255); eq((await pixel(app, 120, 170, '.cv-live'))[3], 0); app.destroy();
});
test('barra: acciones, menú y addAction', async () => {
  const { app, ids } = await setup(); const S = app.features.selection; let got = null;
  const off = S.addAction({ id: 'extra', icon: 'dot', label: 'Extra', order: 11, when: (i) => i.length === 1, run: (i) => { got = i[0].id; } });
  app.selection.set(ids); await wait(60); const q = (id) => S.bar.el.querySelector(`[data-action="${id}"]`);
  assert(!S.bar.el.hidden); q('extra').click(); eq(got, ids[0]); off(); await wait(60); eq(q('extra'), null);
  const r = S.bar.el.getBoundingClientRect(); assert(r.left >= 0 && r.right <= 800 && r.bottom < 200, 'encima de la selección');
  for (const b of S.bar.el.querySelectorAll('button')) assert(b.offsetWidth >= 40 && b.offsetHeight >= 40, 'zona táctil');
  for (const id of ['color', 'adjust', 'size', 'arrange', 'more']) { q(id).click(); assert(document.querySelector('.popover'), id); app.ui.closePopover(); }
  q('delete').click(); eq(app.doc.size, 0); await wait(40); assert(S.bar.el.hidden); app.destroy();
});
test('cientos de elementos: cada cuadro del arrastre cabe en 60 fps', async () => {
  const many = []; for (let i = 0; i < 700; i++) many.push(quad(20 + (i % 35) * 20, 90 + Math.floor(i / 35) * 20));
  const { app, get } = await setup(many); app.features.selection.selectAll(); const t = app.features.selection.transformer;
  const ev = (x, y) => ({ x, y, sx: x, sy: y, pointerType: 'pen' }), g = t.startMove(ev(300, 300)); g.onMove(ev(310, 300));
  const t0 = performance.now(); for (let i = 0; i < 60; i++) { g.onMove(ev(310 + i, 300)); } const per = (performance.now() - t0) / 60; assert(per < 4, `${per.toFixed(1)} ms por movimiento`);
  await app.scene.settled(); g.onUp(ev(369, 300)); eq(get(0).pts[0][0], 89); app.doc.undo(); eq(get(0).pts[0][0], 20); app.destroy();
});

test('las máscaras heredadas quedan fuera del toque, selector, lazo, grupos, edición y seleccionar todo', async () => {
  const app = await mount(['ink', 'selection']), { doc, selection, tools, prefs } = app;
  const line = (x, brush) => app.features.ink.make({ brush, group: 'grupo', size: 10, smoothing: 0, points: [x, 200, 0.5, 0, 0, 0, x + 80, 200, 0.5, 0, 0, 100] });
  let ink;
  doc.commit('Dibujo anterior', (tx) => {
    ink = tx.put(line(100, 'fixed'));
    tx.put(line(300, 'mask-hard'));
    tx.put(line(500, 'mask-soft'));
  });
  prefs.set('select.locked', true);
  tools.activate('select');
  await drag(app, [[340, 200]]); eq(selection.size, 0);
  await drag(app, loop(270, 170, 610, 240)); eq(selection.size, 0, 'lazo alrededor de las máscaras');
  prefs.set('select.tool', 'pick');
  await drag(app, [[540, 200]]); eq(selection.size, 0);
  await drag(app, [[140, 200]]); eq(selection.ids, [ink.id], 'grupo sin máscaras');
  selection.clear(); tools.activate('edit');
  await drag(app, [[540, 200]]); eq(selection.size, 0);
  app.features.selection.selectAll(); eq(selection.ids, [ink.id]);
  app.destroy();
});
test('con tinta real: escalar, estirar, deformar y cambiar pincel sin mover la máscara', async () => {
  const app = await mount(['ink', 'selection']), ink = app.features.ink;
  if (!ink?.make) { app.destroy(); return; }                       // el módulo aún no está
  app.prefs.set('highlightSelection', false); app.prefs.set('select.proportional', false); app.doc.commit('a', (tx) => tx.settings({ autoLayers: false }));
  const line = (x, y, patch = {}) => ink.make({ points: [[x, y], [x + 60, y + 40], [x + 120, y]].flatMap(([a, b], i) => [a, b, 0.5, 0, 0, i * 10]), color: '#ff0000', size: 8, opacity: 1, smoothing: 0, brush: 'fixed', ...patch });
  let a, m; app.doc.commit('a', (tx) => { a = tx.put(line(200, 200)); m = tx.put(line(220, 210, { brush: 'mask-hard', size: 6 })); });
  const S = app.features.selection, size = () => app.doc.get(a.id).size;
  app.tools.activate('select'); await drag(app, loop(180, 180, 340, 262)); eq(app.selection.ids, [a.id]);
  const f = S.frame, c = [f.cx + f.w / 2 + 8, f.cy + f.h / 2 + 8], to = [c, [c[0] + 20, c[1] + 10], [c[0] + f.w, c[1] + f.h]];
  await drag(app, to); near(size(), 16, 0.2); eq(app.doc.get(m.id), m); app.doc.undo(); app.prefs.set('select.mode', 'stretch'); await drag(app, to); eq(size(), 8); app.doc.undo();
  await drag(app, [c]); await drag(app, [c, [c[0] + 20, c[1] + 10], [c[0] + 40, c[1] + 30]]); assert(app.doc.get(a.id).points !== a.points, 'deforma'); app.doc.undo(); eq(app.doc.get(a.id), a);
  app.selection.set([a.id]); S.actions.restyle('Pincel', { brush: 'marker' }); eq(app.doc.get(a.id).brush, 'marker'); app.destroy();
});
test('con tinta real: 300 trazos se arrastran y escalan dentro del cuadro', async () => {
  const app = await mount(['ink', 'selection']), ink = app.features.ink;
  if (!ink?.make) { app.destroy(); return; }
  const names = ['pen', 'pencil-soft', 'marker', 'watercolor', 'fountain'];
  app.doc.commit('a', (tx) => { for (let i = 0; i < 300; i++) { const x = 30 + (i % 20) * 36, y = 80 + Math.floor(i / 20) * 32; tx.put({ ...ink.make({ brush: names[i % 5], color: '#335577', size: 4, opacity: 0.9, smoothing: 0.3, points: Array.from({ length: 40 }, (_, k) => [x + k * 0.8, y + Math.sin(k / 3) * 9, 0.5, 0, 0, k * 8]).flat() }) }); } });
  const S = app.features.selection, t = S.transformer; S.selectAll(); await app.scene.settled();
  const ev = (x, y) => ({ x, y, sx: x, sy: y, pointerType: 'pen' }), f = S.frame, c = [f.cx + f.w / 2 + 8, f.cy + f.h / 2 + 8];
  for (const from of [[300, 300.5], c]) {
    const g = t.grab(ev(...from)); let worst = 0;
    for (let i = 1; i <= 25; i++) { const t0 = performance.now(); g.onMove(ev(from[0] + i * 5, from[1] + i)); await new Promise((r) => requestAnimationFrame(r)); if (i > 6) worst = Math.max(worst, performance.now() - t0); }
    g.onCancel(); assert(worst < 60, `peor cuadro: ${worst.toFixed(0)} ms`);
  }
  app.destroy();
});
