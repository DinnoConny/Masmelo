import { test, assert, eq, near, mount, drag, pixel, wait } from '../../tests/harness.js';
import { STRIDE, strokePoints, boundsOfPoints, inflate, applyMatrix, mapPoints, polylineDistance } from '../../core/geom.js';
import { falloff, field, displace, resample, smooth } from './push.js';

function fakeStroke(app) {
  app.kinds.register('stroke', {
    draw(ctx, it) { ctx.beginPath(); for (let i = 0; i < it.points.length; i += STRIDE) ctx.lineTo(it.points[i], it.points[i + 1]); ctx.strokeStyle = it.color; ctx.lineWidth = it.size; ctx.stroke(); },
    bounds: (it) => inflate(boundsOfPoints(it.points), it.size / 2),
    transform: (it, m) => ({ ...it, points: mapPoints(it.points, (x, y) => applyMatrix(m, x, y)) }),
    hit: (it, x, y, tol) => polylineDistance(it.points, x, y) <= tol + it.size / 2,
  });
}
const put = (app, patch) => { let it; app.doc.commit('x', (tx) => { it = tx.put({ type: 'stroke', brush: 'pen', color: '#ff0000', opacity: 1, size: 4, smoothing: 0, points: strokePoints([[100, 300], [700, 300]]), ...patch }); }); return it; };
async function ready(mode = 'push') {
  const app = await mount(['nudge']); fakeStroke(app);
  app.style.set({ tool: 'nudge', brush: null, size: 160 }); app.prefs.set('nudge.mode', mode); app.prefs.set('nudge.force', 1);
  return app;
}
const extreme = (pts, pick) => { let v = -Infinity; for (let i = 0; i < pts.length; i += STRIDE) v = Math.max(v, pick(pts[i], pts[i + 1])); return v; };

test('caída: uno en el centro, cero fuera', () => { eq(falloff(0, 10), 1); eq(falloff(10, 10), 0); assert(falloff(3, 10) > falloff(6, 10)); });
test('atraer acerca y repeler aleja sin salirse del pincel', () => {
  const brush = { x: 0, y: 0, r: 50, force: 1 };
  for (const d of [0.001, 1, 10, 30, 49]) {
    const near0 = field('pull', brush)(d, 0)[0], far = field('repel', brush)(d, 0)[0];
    assert(near0 < d && near0 >= 0); assert(far > d && far <= 50);
  }
  eq(field('pull', brush)(60, 0), [60, 0]);
});
test('remuestrea solo lo que pasa bajo el pincel e interpola la presión', () => {
  const pts = strokePoints([[0, 0], [100, 0], [100, 500]]); pts[2] = 0; pts[STRIDE + 2] = 1;
  const out = resample(pts, { x: 50, y: 0, r: 20 }, 10); eq(out.length / STRIDE, 12); near(out[5 * STRIDE], 50); near(out[5 * STRIDE + 2], 0.5);
  assert(resample(pts, { x: 900, y: 900, r: 20 }, 10) === pts);
});
test('alisar reduce el zigzag y conserva los extremos', () => {
  const pts = strokePoints(Array.from({ length: 21 }, (_, i) => [i * 5, i % 2 ? 4 : -4]));
  for (let i = 0; i < 20; i++) smooth(pts, { x: 50, y: 0, r: 200, force: 1 });
  assert(Math.abs(pts[10 * STRIDE + 1]) < 1.5); eq(pts[1], -4);
});
test('mover con fuerza total lleva el punto central con el lápiz', () => {
  const pts = strokePoints([[0, 0], [300, 0]]); displace(pts, field('push', { x: 0, y: 0, r: 50, dx: 3, dy: 4, force: 1 }));
  eq(pts.slice(0, 2), [3, 4]); eq(pts[STRIDE], 300);
});
test('empujar dobla una recta de dos puntos en un solo paso de deshacer', async () => {
  const app = await ready(), it = put(app);
  await drag(app, [[400, 300], [400, 340], [400, 380]], { up: false });
  assert(app.doc.get(it.id) === it); eq((await pixel(app, 400, 300))[3], 0);
  await drag(app, [[400, 300], [400, 340], [400, 380]]);
  const now = app.doc.get(it.id); near(extreme(now.points, (x, y) => y), 380, 6); assert(now.points.length > 10 * STRIDE); eq(now.points.slice(0, 2), [100, 300]);
  assert((await pixel(app, 200, 300))[0] === 255); app.doc.undo(); assert(app.doc.get(it.id) === it); eq(app.doc.canUndo, true); app.destroy();
});
test('cancelar deja el trazo como estaba', async () => {
  const app = await ready(), it = put(app); await drag(app, [[400, 300], [400, 380]], { up: false }); app.input.cancel();
  assert(app.doc.get(it.id) === it); eq((await pixel(app, 400, 300))[0], 255); app.destroy();
});
test('respeta bloqueos, máscaras y capa activa', async () => {
  const app = await ready(), a = put(app, { locked: true }), m = put(app, { brush: 'mask-soft' }), n = app.doc.canUndo;
  await drag(app, [[400, 300], [400, 380]]); assert(app.doc.get(a.id) === a && app.doc.get(m.id) === m && n);
  app.prefs.set('nudge.masks', true); await drag(app, [[400, 300], [400, 380]]); assert(app.doc.get(m.id) === m); app.destroy();
});
test('atraer actúa con el lápiz quieto', async () => {
  const app = await ready('pull'), it = put(app, { points: strokePoints([[100, 270], [700, 270]]) });
  await drag(app, [[400, 300]], { pause: 250 });
  assert(extreme(app.doc.get(it.id).points, (x, y) => (Math.abs(x - 400) < 30 ? y : 0)) > 280); app.destroy();
});
test('usa warp en los tipos sin puntos y deja en paz los que no pueden', async () => {
  const app = await ready();
  const kind = { draw() {}, bounds: (i) => ({ x: i.x - 5, y: i.y - 5, w: 10, h: 10 }), transform: (i) => i, hit: () => true };
  app.kinds.register('punto', { ...kind, warp: (i, fn) => { const [x, y] = fn(i.x, i.y); return { ...i, x, y }; } }); app.kinds.register('fijo', kind);
  let p, f; app.doc.commit('x', (tx) => { p = tx.put({ type: 'punto', x: 400, y: 300 }); f = tx.put({ type: 'fijo', x: 400, y: 300 }); });
  await drag(app, [[400, 300], [430, 300]]); near(app.doc.get(p.id).x, 430, 4); assert(app.doc.get(f.id) === f); app.destroy();
});
test('con ink: el trazo suavizado no salta fuera del pincel', async () => {
  const app = await mount(['ink', 'nudge']); if (!app.features.ink) return app.destroy();
  const it = put(app, { smoothing: 0.5, unit: 1, points: strokePoints(Array.from({ length: 13 }, (_, i) => [100 + i * 50, 300 + (i % 2) * 30])) });
  app.style.set({ tool: 'nudge', brush: null, size: 100 }); const before = app.kinds.outline(it).filter(([x]) => x > 560);
  await drag(app, [[300, 300], [300, 340]]); const now = app.doc.get(it.id); eq(now.smoothing, 0); const line = strokePoints(app.kinds.outline(now));
  for (const [x, y] of before) assert(polylineDistance(line, x, y) < 0.5); app.destroy();
});
