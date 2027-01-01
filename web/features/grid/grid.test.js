import { test, assert, eq, near, mount, drag, pixel } from '../../tests/harness.js';
import { normalize, levels, snapStep, gridLines, gridNodes, nearestNode, directions, defaultVps, TYPES } from './lattice.js';
import { latticeWalk, alignWalk, linedWalk, createWalk, joinEnd, pullEnd, cleanPairs } from './snap.js';
import { inkFor } from './paint.js';

const R = { x: 0, y: 0, w: 1280, h: 800 };
const cfg = (p) => normalize({ on: true, vp: defaultVps(R), ...p });
const run = (walk, pts) => { for (const p of pts) walk.move(...p); return walk.finish().map((p) => p.map((v) => Math.round(v * 100) / 100)); };
const path = (...v) => { const out = []; for (let i = 1; i < v.length; i++) for (let k = 1; k <= 20; k++) out.push([v[i - 1][0] + ((v[i][0] - v[i - 1][0]) * k) / 20, v[i - 1][1] + ((v[i][1] - v[i - 1][1]) * k) / 20]); return out; };

test('ajustes dañados vuelven a valores válidos', () => {
  const g = normalize({ type: 'x', spacing: NaN, divisions: 99, vp: [null, [1, 2]], snap: { grid: false } });
  eq([g.type, g.spacing, g.divisions, g.vp, g.snap.grid, g.snap.turns], ['graph', 96, 20, [[1, 2]], false, true]);
});
test('la densidad se adapta a cualquier zoom', () => {
  for (const [type] of TYPES) for (const z of [0.005, 0.03, 0.2, 1, 7, 200]) {
    const c = cfg({ type }), r = { x: -640 / z, y: -400 / z, w: 1280 / z, h: 800 / z };
    const n = type === 'dot' ? gridNodes(c, r, z).reduce((s, l) => s + l.pts.length / 2, 0) : gridLines(c, r, z).reduce((s, l) => s + l.segs.length / 4, 0);
    assert(n < (type === 'dot' ? 12000 : 900), `${type} a ${z}: ${n}`);
  }
  assert(levels(cfg({}), 0.01).every((l) => l.step * 0.01 >= 7));
  eq(snapStep(cfg({}), 1), 24); eq(snapStep(cfg({}), 0.2), 96);
});
test('nodo más cercano en cada red', () => {
  eq(nearestNode(cfg({}), 30, 70, 24), [24, 72]);
  const t = nearestNode(cfg({ type: 'triangle' }), 13, 20, 24); near(t[0], 12); near(t[1], 24 * Math.sqrt(3) / 2);
  eq(nearestNode(cfg({ type: 'lined' }), 30, 70, 24).map(Math.round), [30, 72]);
  const p2 = cfg({ type: 'persp2' }), n = nearestNode(p2, 600, 600, 24);
  for (const v of p2.vp.slice(0, 2)) { const k = Math.atan2(n[1] - v[1], n[0] - v[0]) / (Math.PI / 36); near(k, Math.round(k), 1e-6); }
});
test('seguir la red da pocos vértices y todos en nodos', () => {
  eq(run(latticeWalk(cfg({}), [0, 0], 24), path([0, 0], [100, 4], [97, 70])), [[0, 0], [96, 0], [96, 72]]);
  const iso = run(latticeWalk(cfg({ type: 'isometric' }), [0, 0], 24), path([0, 0], [104, 60]));
  eq(iso.length, 2); near(iso[1][0], 120 * Math.sqrt(3) / 2, 0.02);
});
test('retroceder acorta solo si está permitido', () => {
  const go = path([0, 0], [96, 0], [24, 0]);
  eq(run(latticeWalk(cfg({}), [0, 0], 24), go), [[0, 0], [24, 0]]);
  eq(run(latticeWalk(cfg({}), [0, 0], 24, { traceback: false }), go), [[0, 0], [96, 0]]);
});
test('renglones: horizontal libre y salto de línea', () => {
  const r = run(linedWalk(cfg({ type: 'lined' }), [5, 24], 24), path([5, 24], [80, 27], [82, 50]));
  eq([r[0], r.length, r[r.length - 1][1]], [[5, 24], 4, 48]);
});
test('alinear: recta, esquina y sin giros', () => {
  const opt = { turn: 14 };
  const a = run(alignWalk(cfg({}), [0, 0], opt), path([0, 0], [200, 6]));
  eq([a.length, a[1][1]], [2, 0]);
  const b = run(alignWalk(cfg({}), [0, 0], opt), path([0, 0], [200, 4], [204, 150]));
  eq(b.length, 3); near(b[1][0], b[2][0]); near(b[1][1], 0); near(b[2][1], 150, 1); near(b[1][0], 202, 4);
  const c = run(alignWalk(cfg({}), [0, 0], { ...opt, turns: false }), path([0, 0], [100, 0], [100, 96]));
  eq(c.length, 2); near(c[1][0], c[1][1]);
});
test('alinear en perspectiva apunta al punto de fuga', () => {
  const c = cfg({ type: 'persp1', vp: [[640, 400]] });
  const r = run(alignWalk(c, [100, 100], { turn: 14 }), path([100, 100], [300, 205]));
  eq(r.length, 2); near((r[1][1] - 100) / (r[1][0] - 100), 300 / 540, 1e-3);
  eq(directions(cfg({ type: 'persp3' }), 0, 0).length, 3);
});
test('el ajuste a la red en perspectiva acaba en cruces', () => {
  const c = cfg({ type: 'persp2', snap: { on: true, grid: true } }), w = createWalk(c, [600, 600], { step: 24, px: 1 });
  for (const p of path([600, 600], [820, 560])) w.move(...p);
  const end = w.finish().at(-1);
  for (const v of c.vp.slice(0, 2)) { const k = Math.atan2(end[1] - v[1], end[0] - v[0]) / (Math.PI / 36); near(k, Math.round(k), 1e-4); }
});
test('unir el final conserva las direcciones', () => {
  eq(joinEnd([[0, 0], [100, 0], [100, 95]], [104, 100]), [[0, 0], [104, 0], [104, 100]]);
  const p = pullEnd([0, 0, 0, 50, 0, 0, 100, 0, 0], [100, 10], 3);
  eq(p.slice(6, 8), [100, 10]); eq(p.slice(0, 2), [0, 0]);
  eq(cleanPairs([[0, 0], [1, 0], [1, 0], [5, 0], [5, 5]]), [[0, 0], [5, 0], [5, 5]]);
});
test('color automático según el fondo', () => { eq([inkFor('#fbfaf7'), inkFor('#202020'), inkFor('transparent')], ['#3a3836', '#ffffff', '#3a3836']); });
test('pinta, guarda en el documento y responde a las teclas', async () => {
  const app = await mount(['grid']), key = (k, shiftKey = false) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, cancelable: true }));
  const clean = await pixel(app, 96, 50, '.cv-paper');
  key('g');
  assert(app.doc.settings.grid.on);
  assert((await pixel(app, 96, 50, '.cv-paper'))[0] < clean[0] - 20, 'línea');
  eq(await pixel(app, 110, 50, '.cv-paper'), clean);
  key('G', true); assert(app.doc.settings.grid.snap.on);
  eq(app.features.grid.snapPoint(100, 44), [96, 48]);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', altKey: true, cancelable: true }));
  eq(app.doc.settings.grid.type, 'dot'); assert(app.doc.settings.grid.on);
  assert(!app.doc.canUndo);
  app.destroy();
});
test('hoja punteada a un toque, sin líneas ni ajuste forzado, y guardada por dibujo', async () => {
  const app = await mount(['grid']), g = app.features.grid;
  g.panel.toggle(true);
  const buttons = app.root.querySelectorAll('[data-row=grid] .grid-quick button');
  const [dots, graph] = buttons, pressed = () => [...buttons].map((b) => b.getAttribute('aria-pressed'));
  eq(dots.textContent, 'Hoja punteada'); assert(dots.getClientRects().length);
  eq(pressed(), ['false', 'false']);
  const clean = await pixel(app, 96, 96, '.cv-paper');
  dots.click();
  eq(pressed(), ['true', 'false']); assert(g.settings().on); eq(g.settings().type, 'dot');
  eq(g.snapPoint(93, 94), [93, 94]);
  assert((await pixel(app, 96, 96, '.cv-paper'))[0] < clean[0] - 20);
  eq(await pixel(app, 96, 84, '.cv-paper'), clean);
  app.commands.run('grid.snap'); eq(g.snapPoint(93, 70), [96, 72]);
  const saved = JSON.parse(JSON.stringify(app.doc.toJSON()));
  graph.click(); eq(pressed(), ['false', 'true']); eq(g.settings().type, 'graph');
  assert((await pixel(app, 96, 84, '.cv-paper'))[0] < clean[0] - 20);
  app.doc.load({}); eq(pressed(), ['false', 'false']);
  app.doc.load(saved); eq(pressed(), ['true', 'false']); eq(g.snapPoint(93, 70), [96, 72]);
  dots.click(); assert(!g.settings().on); eq(g.snapPoint(93, 70), [93, 70]);
  app.commands.run('grid.dots');
  eq(pressed(), ['true', 'false']); assert(!app.doc.canUndo);
  app.destroy();
});
test('al alejar o girar la hoja punteada, el ajuste coincide con los puntos visibles', async () => {
  const app = await mount(['grid']), g = app.features.grid;
  g.set({ on: true, type: 'dot', snap: { on: true, grid: true }, angle: 90, x: 10, y: 15 });
  for (const [zoom, y] of [[1, 39], [0.2, 111], [0.03, 399], [4, 39]]) {
    app.view.set({ zoom });
    const p = g.snapPoint(11, y - 1);
    eq(p, [10, y]);
    assert(gridNodes(g.settings(), R, zoom).some(({ pts }) => pts.some((x, i) => i % 2 === 0 && x === p[0] && pts[i + 1] === p[1])));
  }
  app.destroy();
});
test('asas: mover el origen y un punto de fuga', async () => {
  const app = await mount(['grid']), g = app.features.grid;
  g.set({ on: true, x: 200, y: 200 });
  app.commands.run('grid.edit');
  await drag(app, [[200, 200], [220, 210], [230, 215]]);
  eq([app.doc.settings.grid.x, app.doc.settings.grid.y], [230, 215]);
  await drag(app, [[322, 215], [300, 285], [231, 310]]);
  eq(app.doc.settings.grid.angle, 90);
  g.set({ type: 'persp1', vp: [[400, 300]] });
  await drag(app, [[400, 300], [420, 300], [450, 320]]);
  eq(app.doc.settings.grid.vp[0], [450, 320]);
  app.destroy();
});
test('el filtro de trazo entrega una polilínea limpia', async () => {
  const app = await mount(['grid']);
  app.features.grid.set({ on: true, snap: { on: true, grid: true } });
  const start = { x: 2, y: 3, pressure: 0.6 }, f = app.hooks.strokeFilters[0]({ start, style: {} });
  const raw = path([2, 3], [95, 5], [98, 94]).flatMap(([x, y], i) => { const e = f.point({ ...start, x, y }); return [e.x, e.y, 0.6, 0, 0, i]; });
  const out = f.finish(raw);
  eq(out.length / 6, 3); near(out[2], 0.6);
  eq([out[6], out[7], out[12], out[13]].map(Math.round), [96, 0, 96, 96]);
  app.destroy();
});
test('otros módulos añaden filas ordenadas', async () => {
  const app = await mount(['grid']); let v = false;
  app.features.grid.addRow({ id: 'x', order: 15, label: 'Otra', get: () => v, set: (n) => { v = n; }, options: () => document.createElement('div') });
  eq([...app.root.querySelectorAll('[data-row]')].map((e) => e.dataset.row), ['grid', 'x', 'snap']);
  app.root.querySelector('[data-row=x] input').click(); assert(v);
  for (const r of ['grid', 'snap']) { app.root.querySelector(`[data-row=${r}] .icon-btn`).click(); assert(app.root.querySelector(`[data-row=${r}] .precision-stack`)); }
  app.destroy();
});
