// Movimiento de la cámara y losetas: python tools/dev.py test motion
import { test, assert, eq, near, mount, wait } from './harness.js';
import { createEmitter } from '../core/util.js';
import { createView } from '../core/view.js';
import { createMotion, between, shortest } from '../core/motion.js';

/** Cámara con reloj propio: run(hz, ms) avanza cuadro a cuadro. */
function rig(reduced = false) {
  const events = createEmitter(), view = createView(events), fns = new Set(); let now = 1000;
  view.resize(800, 600); view.set({ cx: 0, cy: 0, zoom: 1, rot: 0 });
  const motion = createMotion({ view, events, animate: (fn) => { fns.add(fn); return () => fns.delete(fn); }, reduced: { matches: reduced } });
  return { events, view, motion, run(hz, ms) { const seen = []; for (const end = now + ms; now < end && fns.size;) { now += 1000 / hz; for (const fn of [...fns]) fn(now); seen.push(view.get()); } return seen; } };
}
test('inercia: recorre lo mismo a 30, 60 y 120 Hz, frena sola y se para al tocar', async () => {
  for (const hz of [30, 60, 120]) { const r = rig(); r.motion.fling({ vx: 1, vy: -2 }); assert(r.motion.active); r.run(hz, 5000); const [x, y] = r.view.toScreen(0, 0); near(x - 400, 325, 0.5, hz); near(y - 300, -650, 0.5, hz); eq(r.motion.active, false); }
  const r = rig(); r.motion.fling({ vx: 1, vy: 0 }); r.run(60, 100); r.events.emit('input:down'); const at = r.view.center; r.run(60, 500); eq(r.view.center, at); r.motion.fling({ vx: 0.01, vy: 0 }); eq(r.motion.active, false);
  const steps = (() => { const q = rig(); q.motion.fling({ vx: 2, vy: 0 }); return q.run(60, 5000).map((v) => v.cx); })(), d = steps.slice(1).map((v, i) => steps[i] - v); for (let i = 1; i < d.length - 1; i++) assert(d[i] <= d[i - 1] + 1e-9, 'siempre más despacio');
});
test('viajes: zoom lineal a la vista, giro corto y llegada exacta', async () => {
  near(shortest(Math.PI * 1.9), -Math.PI * 0.1, 1e-9); const a = { cx: 0, cy: 0, zoom: 1, rot: 0 }, b = { cx: 90, cy: 0, zoom: 100, rot: 0 }, mid = between(a, b, 0.5); near(mid.zoom, 10, 1e-9);
  const fixed = (v) => (100 / 1.1 - v.cx) * v.zoom; near(fixed(mid), fixed(a), 1e-6, 'punto fijo'); near(fixed(b), fixed(a), 1e-6);
  const r = rig(); r.view.set({ rot: 6.2 }); r.motion.to({ zoom: 4, rot: 0, cx: 10 }); const seen = r.run(60, 1000); eq(r.view.get(), { cx: 10, cy: 0, zoom: 4, rot: 0 }); assert(seen.every((v) => v.rot > 6.1 || v.rot === 0), 'por el camino corto'); assert(seen.length > 10 && seen.length < 20);
  r.motion.to({ cx: 500 }); r.run(60, 60); r.view.panBy(1, 0); eq(r.motion.active, false, 'un dedo manda'); r.events.emit('doc:load'); r.motion.to({ cx: 7 }); eq(r.view.center[0], 7, 'recién abierto, sin viaje');
  const q = rig(true); q.motion.to({ zoom: 3 }); eq(q.view.zoom, 3); q.motion.fling({ vx: 3, vy: 3 }); eq(q.motion.active, false); q.motion.zoomBy(0, 0, 2); eq(q.view.zoom, 6);
});
test('rueda: acumula muescas con el punto del cursor fijo', async () => {
  const r = rig(), at = r.view.toWorld(200, 150); for (let i = 0; i < 3; i++) { r.motion.zoomBy(200, 150, 1.2); r.run(60, 30); } const now = r.view.zoom; assert(now > 1 && now < 1.72); r.run(60, 2000);
  near(r.view.zoom, 1.728, 1e-9); const [x, y] = r.view.toScreen(...at); near(x, 200, 1e-6); near(y, 150, 1e-6); eq(r.motion.active, false);
});

// ── Losetas ─────────────────────────────────────────────────────────────────
let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const BRUSH = ['pen', 'marker', 'pencil-soft', 'airbrush', 'watercolor', 'fixed', 'fill'];
function fillDoc(app, n = 160) {
  seed = 3; const layer = app.doc.layers[0], layers = ['a', 'b'].map((id, i) => ({ ...layer, id, name: id, opacity: i ? 0.6 : 1 }));
  const items = Array.from({ length: n }, (_, i) => { const points = []; let x = rnd() * 1600 - 400, y = rnd() * 1200 - 300, a = rnd() * 6; for (let k = 0; k < 14; k++) { points.push(x, y, 0.3 + rnd() * 0.5, 0, 0, k * 9); a += rnd() - 0.5; x += Math.cos(a) * 14; y += Math.sin(a) * 14; }
    return { ...app.features.ink.make({ brush: BRUSH[i % 7], color: '#a03020', size: 4 + (i % 5) * 4, opacity: 0.7, smoothing: 0.3, points }), id: `s${i}`, z: i, locked: false, group: null, layer: i % 2 ? 'a' : 'b' }; });
  app.doc.load({ layers, items });
}
// El suavizado de un contorno varía un poco (hasta 45 de 255) donde lo corta el borde de una loseta; una costura o un hueco, mucho más.
/** Diferencia máxima entre lo que enseña la escena y el mismo encuadre pintado de una vez. */
async function gap(app) {
  await app.scene.settled(); const c = app.stage.querySelector('.cv-base'), ref = document.createElement('canvas').getContext('2d'), d = app.scene.dpr; ref.canvas.width = c.width; ref.canvas.height = c.height;
  app.scene.renderTo(ref, { matrix: app.view.matrix.map((v) => v * d), background: false }); const p = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, q = ref.getImageData(0, 0, c.width, c.height).data; let worst = 0, many = 0;
  for (let i = 3; i < p.length; i += 4) { const e = Math.abs(p[i] - q[i]); if (e > worst) worst = e; if (e > 64) many++; } return [worst, many];
}
const same = async (app, what) => { const [worst, many] = await gap(app); assert(many < 4, `${what}: ${many} píxeles distintos, máx ${worst}`); };
const visible = (app) => [...app.stage.querySelectorAll('.cv-sheet > div:last-child > div')].filter((t) => t.style.visibility !== 'hidden').length;
const frames = async (n, fn) => { for (let i = 0; i < n; i++) { fn?.(i); await new Promise((r) => requestAnimationFrame(r)); } };

test('las losetas dan el mismo dibujo que pintarlo de una vez, sin costuras, tras cada gesto', async () => {
  const app = await mount(['ink']); fillDoc(app); await same(app, 'al abrir');
  await frames(20, () => app.view.panBy(-17.3, 9.1)); await same(app, 'desplazar');
  await frames(12, () => app.view.zoomAt(300, 200, 1.07)); await same(app, 'ampliar'); await frames(24, () => app.view.zoomAt(300, 200, 0.94)); await same(app, 'alejar');
  await frames(12, () => app.view.rotateAt(300, 200, 0.05)); await same(app, 'girar'); app.destroy();
});
test('cambios a mitad de un gesto y de un repintado', async () => {
  const app = await mount(['ink']); fillDoc(app); await app.scene.settled(); const { doc } = app; let i = 0;
  const edit = () => { const list = doc.list('a'); doc.commit('x', (tx) => { if (i++ % 2) tx.del(list[(i * 7) % list.length].id); else { const s = list[i % list.length], n = { ...s, id: `n${i}`, points: s.points.map((v, k) => (k % 6 === 0 ? v + 30 : v)) }; delete n.z; tx.put(n); } }); };
  await frames(20, (k) => { app.view.zoomAt(400, 300, 1.05); if (k % 3 === 0) edit(); }); edit(); await frames(3); edit(); await same(app, 'edición');
  doc.commit('todo', (tx) => { for (const s of doc.list('b')) tx.del(s.id); }); await same(app, 'borrar una capa'); doc.undo(); await same(app, 'deshacer'); app.destroy();
});
test('moverse poco no pinta nada; con el lápiz en marcha el repintado espera', async () => {
  const app = await mount(['ink']); fillDoc(app); await app.scene.settled(); await wait(900); const k = app.kinds.get('stroke'), draw = k.draw; let n = 0; k.draw = (...a) => { n++; draw(...a); };
  await frames(6, () => app.view.panBy(4, 3)); eq(n, 0, 'desplazar'); await frames(6, () => app.view.zoomAt(400, 300, 1.01)); eq(n, 0, 'pellizcar'); app.view.set({ zoom: 2 }); await wait(0);
  const pen = (type, x, buttons) => app.stage.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 5, pointerType: 'pen', buttons, button: 0, pressure: buttons ? 0.5 : 0, clientX: x, clientY: 200 }));
  await wait(90); pen('pointerdown', 100, 1); for (let x = 100; x < 400; x += 10) { pen('pointermove', x, 1); n = 0; await frames(1); if (x > 120) assert(n < 3, `pintó ${n} elementos ajenos`); } pen('pointerup', 400, 0); await app.scene.settled(); assert(visible(app) > 0); k.draw = draw; app.destroy();
});
test('ampliar o alejar mucho de golpe nunca deja losetas de más', async () => {
  const app = await mount(['ink']); fillDoc(app); await app.scene.settled(); for (const z of [0.1, 30, 0.5, 1]) { const from = app.view.zoom; await frames(15, (i) => app.view.zoomAt(400, 300, (z / from) ** (1 / 15))); assert(app.stage.querySelectorAll('.cv-sheet canvas').length < 60, 'losetas'); } await same(app, 'de vuelta'); app.destroy();
});
test('settled e idle esperan a que la cámara llegue', async () => {
  const app = await mount(['ink']); fillDoc(app); await app.scene.settled(); await wait(60);
  app.motion.to({ cx: 120, cy: 40, zoom: 2, rot: 0 }); assert(app.motion.active); await app.scene.settled(); eq(app.motion.active, false); eq(app.view.get(), { cx: 120, cy: 40, zoom: 2, rot: 0 }); await same(app, 'al llegar');
  app.motion.to({ zoom: 1 }); await app.motion.idle(); eq(app.view.zoom, 1); app.motion.fling({ vx: 1, vy: 0 }); const end = app.motion.idle(); app.events.emit('input:down'); await end; eq(app.motion.active, false); app.destroy();
});
test('el trazo en vivo queda pegado al dibujo si la cámara se mueve', async () => {
  const app = await mount(['ink']); app.style.set({ tool: 'brush', brush: 'pen', color: '#000000', size: 20, opacity: 1 }); app.view.set({ cx: 0, cy: 0, zoom: 1, rot: 0 }); await app.scene.settled(); const r = app.stage.getBoundingClientRect();
  const pen = (type, x, y) => app.stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 6, pointerType: 'pen', isPrimary: true, buttons: 1, button: type === 'pointerdown' ? 0 : -1, pressure: 0.6, clientX: r.left + x, clientY: r.top + y }));
  pen('pointerdown', 200, 200); for (let x = 205; x <= 400; x += 5) pen('pointermove', x, 200); await frames(3);
  // Lo firme está en un lienzo y la punta en otro, colocado con CSS.
  const alpha = (x, y) => Math.max(...['.cv-ink', '.cv-ink-tip'].map((sel) => {
    const c = app.stage.querySelector(sel), b = c.getBoundingClientRect(), k = c.width / b.width;
    return c.hidden || !b.width ? 0 : c.getContext('2d').getImageData(Math.round((r.left + x - b.left) * k), Math.round((r.top + y - b.top) * k), 1, 1).data[3];
  }));
  assert(alpha(260, 200) > 100, 'se ve en vivo'); app.view.panBy(0, 60); await frames(3); eq(alpha(260, 200), 0, 'ya no está en el sitio viejo'); assert(alpha(260, 260) > 100, 'se movió con la cámara');
  app.input.cancel(); app.destroy();
});
test('ir del zoom máximo al mínimo no congela la página', async () => {
  const app = await mount(['ink']); fillDoc(app, 40); app.view.set({ zoom: 200 }); await app.scene.settled(); const t = performance.now(); app.view.set({ zoom: 0.005 }); await frames(3);
  assert(performance.now() - t < 1500, `tres cuadros en ${Math.round(performance.now() - t)} ms`); await same(app, 'de lejos'); app.destroy();
});
