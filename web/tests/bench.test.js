// Medidas del núcleo con muchos trazos. No entra en las pruebas normales:
//   python tools/dev.py test ../../tests/bench --firefox
// Los números salen en las líneas «consola:». Pantalla de 2000 × 1200 px con densidad 2; los gestos,
// en una tableta vertical de 1000 × 1600 con trazos de tinta mezclados, cuadrícula y capas.
import { test, assert, mount, wait } from './harness.js';
import { boundsOfPoints, inflate, mapPoints, applyMatrix, translation } from '../core/geom.js';

// &solo=gestos deja solo la segunda parte.
const solo = new URLSearchParams(location.search).get('solo'), slow = solo === 'gestos' ? () => {} : test;
const report = [], frame = () => new Promise((r) => requestAnimationFrame(r));
const ms = (v) => v.toFixed(v < 10 ? 2 : 0), stats = (a) => { const s = [...a].sort((x, y) => x - y); return `p50 ${ms(s[s.length >> 1])} máx ${ms(s.at(-1))}`; };
const long = []; try { new PerformanceObserver((l) => long.push(...l.getEntries().map((e) => e.duration))).observe({ entryTypes: ['longtask'] }); } catch { /* Firefox */ }
if (window.devicePixelRatio !== 2) Object.defineProperty(window, 'devicePixelRatio', { value: 2 });
const canvases = new Set(), make = document.createElement.bind(document);
document.createElement = (tag, ...a) => { const el = make(tag, ...a); if (tag === 'canvas') canvases.add(el); return el; };

let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function stroke(i, spread) {
  const pts = []; let x = (rnd() - 0.5) * spread, y = (rnd() - 0.5) * spread * 0.6, a = rnd() * 6;
  for (let k = 0; k < 24; k++) { pts.push(x, y, 0.5, 0, 0, k * 8); a += rnd() - 0.5; x += Math.cos(a) * 6; y += Math.sin(a) * 6; }
  return { id: `s${i}`, type: 'raya', z: i + 1, locked: false, group: null, color: `hsl(${i % 360} 60% 40%)`, size: 2, points: pts };
}
const paths = new WeakMap();
const raya = {
  draw(ctx, it) {
    let p = paths.get(it);
    if (!p) { p = new Path2D(); for (let i = 0; i < it.points.length; i += 6) p.lineTo(it.points[i], it.points[i + 1]); paths.set(it, p); }
    ctx.strokeStyle = it.color; ctx.lineWidth = it.size; ctx.stroke(p);
  },
  bounds: (it) => inflate(boundsOfPoints(it.points), it.size), composite: (it) => it.mix ?? 'source-over', hit: () => false,
  transform: (it, m) => ({ ...it, points: mapPoints(it.points, (x, y) => applyMatrix(m, x, y)) }),
};

async function setup(n) {
  canvases.clear();
  const app = await mount(); app.kinds.register('raya', raya);
  app.root.style.width = '1000px'; app.root.style.height = '600px'; app.scene.resize();
  seed = 1; const spread = 140 * Math.sqrt(n), layer = app.doc.layers[0], items = Array.from({ length: n }, (_, i) => ({ ...stroke(i, spread), layer: layer.id }));
  const t = performance.now(); app.doc.load({ layers: [layer], items }); app.view.set({ cx: 0, cy: 0, zoom: 900 / spread, rot: 0 });
  const loaded = performance.now() - t; await app.scene.settled();
  return { app, spread, load: `carga ${ms(loaded)} + pintado ${ms(performance.now() - t - loaded)}` };
}
async function frames(n, step) {
  long.length = 0; const gaps = []; let last = await frame();
  for (let i = 0; i < n; i++) { step(i); const t = await frame(); gaps.push(t - last); last = t; }
  await wait(20); return `${stats(gaps)}${long.length ? ` (tareas largas ${long.length}, máx ${ms(Math.max(...long))})` : ''}`;
}
const cost = (n, fn) => { const out = []; for (let i = 0; i < n; i++) { const t = performance.now(); fn(i); out.push(performance.now() - t); } return stats(out); };

for (const n of [2000, 10000, 30000]) slow(`${n} trazos`, async () => {
  const { app, load } = await setup(n), { doc, view, scene } = app, log = [load], layer = doc.layers[0].id;
  log.push(`desplazar ${await frames(60, () => view.panBy(-7.3, 2.1))}`); let t = performance.now(); await scene.settled(); log.push(`ponerse al día ${ms(performance.now() - t)}`);
  log.push(`ampliar ${await frames(50, (i) => view.zoomAt(400, 300, i < 25 ? 1.02 : 1 / 1.02))}`); await scene.settled();
  log.push(`añadir ${cost(60, (i) => doc.commit('a', (tx) => { const s = stroke(n + i, 300); delete s.z; tx.put(s); }))}`); await scene.settled();
  const list = doc.list(layer), mid = list[n >> 1];
  log.push(`borrar y deshacer ${cost(10, () => { doc.commit('b', (tx) => tx.del(mid.id)); doc.undo(); })}`); await scene.settled();
  const zone = { x: -60, y: -60, w: 120, h: 120 }, hole = { ...stroke(0, 10), id: 'g', mix: 'destination-out' };
  log.push(`máscara en vivo ${cost(20, () => scene.setVirtual(layer, hole, zone))}`); scene.setVirtual(layer, null, zone); await scene.settled();
  report.push(`${n} trazos · ${log.join(' · ')}`); console.error(report.at(-1)); app.destroy();
});
slow('mover una selección de 5000 y memoria', async () => {
  const { app } = await setup(10000), { doc, scene } = app, ids = doc.list(doc.layers[0].id).filter((_, i) => i % 2).map((i) => i.id);
  const bytes = () => [...canvases].reduce((s, c) => s + c.width * c.height * 4, 0) / 2 ** 20, plain = bytes();
  const move = (dx) => doc.commit('m', (tx) => { for (const id of ids) tx.put(app.kinds.transform(doc.get(id), translation(dx, 0))); });
  long.length = 0; const one = cost(5, (i) => move(i + 1)), back = cost(5, () => doc.undo()); await wait(20); const t = performance.now(); await scene.settled();
  console.error(`mover 5000: ${one} · deshacer ${back} · repintado ${ms(performance.now() - t)}${long.length ? ` · tarea más larga ${ms(Math.max(...long))}` : ''}`);
  doc.commit('o', (tx) => tx.layers(doc.layers.map((l) => ({ ...l, opacity: 0.5 })))); await scene.settled();
  console.error(`lienzos: ${ms(plain)} MB · con una capa translúcida ${ms(bytes())} MB`); assert(plain < 400); app.destroy();
});

// ── Gestos en una tableta ───────────────────────────────────────────────────
const MIX = ['pen', 'pen', 'fountain', 'dynamic', 'fixed', 'pencil-soft', 'pencil-hard', 'marker', 'airbrush', 'watercolor', 'fill', 'dotted'];
const SIZE = { marker: 14, airbrush: 30, watercolor: 24 }, CLEAR = { marker: 0.7, airbrush: 0.5, watercolor: 0.5, fill: 0.6 };
let inFrame = 0; const raf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (fn) => raf((t) => { const a = performance.now(); try { fn(t); } finally { inFrame += performance.now() - a; } });
const pct = (a) => { const s = [...a].sort((x, y) => x - y), at = (q) => ms(s[Math.min(s.length - 1, Math.floor(q * s.length))]); return `${at(0.5)} / ${at(0.95)} / ${at(1)}`; };
/** Mueve la cámara en cada cuadro como lo haría la entrada. → intervalos entre cuadros y ms de JS por cuadro. */
async function gesture(n, step) {
  const gaps = [], work = []; let last = await new Promise(raf); inFrame = 0;
  for (let i = 0, t0 = performance.now(); i < n && performance.now() - t0 < 3500; i++) {
    const a = performance.now(); step(i, last); const own = performance.now() - a, t = await new Promise(raf);
    gaps.push(t - last); last = t; await null; work.push(inFrame + own); inFrame = 0;
  }
  return `cuadro ${pct(gaps)} · JS ${pct(work)}`;
}
async function tablet(n) {
  canvases.clear(); const app = await mount(['ink', 'grid', 'layers', 'guides', 'selection']);
  app.root.style.width = '1000px'; app.root.style.height = '1600px'; app.scene.resize(); seed = 7;
  const spread = 120 * Math.sqrt(n), first = app.doc.layers[0], layers = ['a', 'b', 'c', 'd'].map((id) => ({ ...first, id, name: id }));
  const items = Array.from({ length: n }, (_, i) => { const brush = MIX[i % MIX.length], s = stroke(i, spread); return { ...app.features.ink.make({ brush, color: '#7a4a3c', size: SIZE[brush] ?? 3, opacity: CLEAR[brush] ?? 1, smoothing: 0.3, points: s.points }), id: s.id, z: s.z, locked: false, group: null, layer: 'abcd'[i % 4] }; });
  app.doc.load({ layers, items, settings: { grid: { on: true, type: 'dot' } } }); app.view.set({ cx: 0, cy: 0, zoom: 1700 / spread, rot: 0 });
  await app.scene.settled(); await wait(1500); await app.scene.settled(); return app;
}
// Una prueba por gesto: el arnés corta a los 8 s.
for (const n of [2000, 10000]) {
  let app, v0;
  const run = (name, count, step) => test(`${name} con ${n} trazos`, async () => {
    app.view.set(v0); await app.scene.settled(); await wait(700); const text = await gesture(count, step), t = performance.now(); await app.scene.settled();
    console.error(`${n} · ${name}: ${text} · nítido ${ms(performance.now() - t)}`);
  });
  test(`preparar ${n} trazos`, async () => { app = await tablet(n); v0 = app.view.get(); });
  run('desplazar', 60, (i) => app.view.panBy(9 * Math.cos(i / 40), 13 * Math.sin(i / 25)));
  run('pellizcar', 60, (i) => app.view.zoomAt(480, 800, i < 30 ? 1.02 : 1 / 1.03));
  run('girar', 60, () => app.view.rotateAt(500, 800, 0.008));
  run('los dos a la vez', 60, (i) => { app.view.zoomAt(480, 800, 1 + 0.012 * Math.sin(i / 14)); app.view.rotateAt(500, 800, 0.006); app.view.panBy(3, -4); });
  let v = 3.5, at = 0;
  run('lanzar', 60, (i, t) => {
    if (app.motion) { if (!i) app.motion.fling({ vx: 0.6, vy: 3.5 }); return; }
    const dt = at ? t - at : 16; at = t; v *= Math.exp(-dt / 325); app.view.panBy(v * dt * 0.17, v * dt);
  });
  test(`lienzos con ${n} trazos`, async () => { console.error(`${n} · lienzos ${ms([...canvases].reduce((s, c) => s + c.width * c.height * 4, 0) / 2 ** 20)} MB`); app.destroy(); });
}
