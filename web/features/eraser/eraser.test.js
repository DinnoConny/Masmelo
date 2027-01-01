import { test, assert, eq, near, mount, drag, pixel, wait } from '../../tests/harness.js';
import { STRIDE, strokePoints, boundsOfPoints, inflate, mapPoints, applyMatrix, polylineDistance } from '../../core/geom.js';
import { cutPoints, insideCapsule, lengthOf } from './cut.js';
import { capsulePolygon, subtract, clean, regions, signedArea, winding } from './area.js';

const dot = (x, y) => ({ ax: x, ay: y, bx: x, by: y });
const line = (x0, x1, y, n = 10) => strokePoints(Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y]), 0.5);
const total = (loops) => loops.reduce((s, l) => s + signedArea(l), 0);
const square = [[0, 0], [100, 0], [100, 100], [0, 100]];

function fakeStroke(app) {
  const path = (ctx, p) => { ctx.beginPath(); for (let i = 0; i < p.length; i += STRIDE) ctx.lineTo(p[i], p[i + 1]); };
  app.kinds.register('stroke', {
    draw(ctx, it) {
      path(ctx, it.points); ctx.globalAlpha = it.opacity ?? 1; ctx.fillStyle = ctx.strokeStyle = it.color; ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = it.size;
      if (it.brush === 'fill') ctx.fill(); else ctx.stroke();
    },
    bounds: (it) => inflate(boundsOfPoints(it.points), it.size / 2),
    transform: (it, m) => ({ ...it, points: mapPoints(it.points, (x, y) => applyMatrix(m, x, y)) }),
    hit: (it, x, y, tol) => polylineDistance(it.points, x, y) <= tol + it.size / 2,
  });
}
const put = (app, patch) => { let it; app.doc.commit('x', (tx) => { it = tx.put({ type: 'stroke', brush: 'pen', color: '#ff0000', opacity: 1, size: 4, smoothing: 0, ...patch }); }); return it; };
async function ready(size = 20, tool = 'slice') {
  const app = await mount(['eraser']); fakeStroke(app);
  app.style.set({ tool, brush: null, size });
  return app;
}

test('tramo dentro de la cápsula: círculo y barrido', () => {
  const [a, b] = insideCapsule(0, 0, 100, 0, dot(50, 0), 10); near(a, 0.4); near(b, 0.6);
  const [c, d] = insideCapsule(0, 0, 100, 0, { ax: 30, ay: 0, bx: 60, by: 0 }, 10); near(c, 0.2); near(d, 0.7);
  eq(insideCapsule(0, 0, 100, 0, dot(50, 11), 10), null);
  const [e, f] = insideCapsule(0, 0, 100, 0, { ax: 50, ay: -40, bx: 50, by: 40 }, 5); near(e, 0.45); near(f, 0.55);
});
test('cortar por el medio interpola los extremos y deja el hueco de la cuchilla', () => {
  const pts = line(0, 100, 0); for (let i = 0; i < pts.length; i += STRIDE) pts[i + 2] = pts[i] / 100;
  const [l, r] = cutPoints(pts, dot(50, 0), 10, () => 2);
  near(l.at(-STRIDE), 38); near(r[0], 62); near(l.at(-STRIDE + 2), 0.38); near(r[2], 0.62);
});
test('con cuchilla mínima divide sin quitar', () => {
  const out = cutPoints(line(0, 100, 0), { ax: 50, ay: -9, bx: 50, by: 9 }, 0.01, () => 2);
  eq(out.length, 2); near(lengthOf(out[0]) + lengthOf(out[1]), 100, 0.1);
});
test('todo dentro desaparece; fuera no cambia; los puntos sueltos se borran', () => {
  eq(cutPoints(line(45, 55, 0), dot(50, 0), 20), []); eq(cutPoints(line(0, 100, 0), dot(50, 50), 20), null);
  eq(cutPoints(strokePoints([[5, 5]]), dot(6, 5), 3), []);
});
test('un trazo largo no requiere leer presiones lejos del corte', () => {
  const pts = line(0, 3000, 20, 3000);
  let reads = 0;
  const width = () => { reads++; return 2; };
  eq(cutPoints(pts, dot(1500, 60), 3, width), null);
  eq(reads, 0);
  const [a, b] = cutPoints(pts, dot(1500, 20), 3, width);
  near(a.at(-STRIDE), 1495); near(b[0], 1505);
  assert(reads < 40, `${reads} consultas de presión`);
});
test('un trazo cerrado cortado una vez sigue siendo un solo trazo', () => {
  const ring = Array.from({ length: 41 }, (_, i) => [50 * Math.cos((i % 40) * Math.PI / 20), 50 * Math.sin((i % 40) * Math.PI / 20)]);
  eq(cutPoints(strokePoints(ring), dot(-50, 0), 8).length, 1);
});
test('área: muerde el borde, abre un agujero y parte en dos', () => {
  const bite = subtract([square], capsulePolygon(dot(100, 50), 20, 0.3)); eq(bite.length, 1); near(total(bite), 10000 - Math.PI * 200, 15);
  const hole = subtract([square], capsulePolygon(dot(50, 50), 20, 0.3)); eq(hole.length, 2); near(total(hole), 10000 - Math.PI * 400, 20);
  const split = subtract([square], capsulePolygon({ ax: 50, ay: -30, bx: 50, by: 130 }, 10, 0.3)); eq(split.length, 2); near(total(split), 8000, 12);
  eq(subtract([square], capsulePolygon(dot(200, 50), 20)), null); eq(subtract([square], capsulePolygon(dot(50, 50), 200)), []);
});
test('área: barrido largo de pasos cortos en cualquier sentido', () => {
  for (const ring of [square, [...square].reverse()]) {
    let loops = [ring];
    for (let i = 0; i < 60; i++) loops = clean(subtract(loops, capsulePolygon({ ax: -20 + i * 2.5, ay: 50, bx: -17.5 + i * 2.5, by: 50 }, 8, (i * 0.618) % 1)) ?? loops, 0.016);
    eq(regions(loops).length, 2); near(Math.abs(total(loops)), 8400, 60);
  }
});
test('área que se cruza consigo misma', () => {
  const eight = [[0, 0], [100, 100], [100, 0], [0, 100]];
  const out = subtract([eight], capsulePolygon(dot(50, 50), 10, 0.2));
  eq(winding(out, 50, 50), 0); assert(winding(out, 95, 50) && winding(out, 5, 50)); eq(winding(out, 50, 95), 0);
  const twice = subtract([[...square, ...square]], capsulePolygon(dot(50, 50), 10, 0.2)); eq(winding(twice, 50, 50), 0); eq(winding(twice, 20, 20), 2);
});
test('área: recorridos al azar conservan dentro y fuera', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 60; n++) {
    const ring = Array.from({ length: 30 }, () => [rnd() * 100, rnd() * 100]);
    let loops = [ring], x = rnd() * 100, y = rnd() * 100; const path = [];
    for (let i = 0; i < 12; i++) {
      const c = { ax: x, ay: y, bx: (x += rnd() * 30 - 15), by: (y += rnd() * 30 - 15) };
      path.push(c); loops = subtract(loops, capsulePolygon(c, 8, rnd(), 48)) ?? loops;
    }
    const joined = regions(clean(loops, 1e-6));
    for (let k = 0; k < 60; k++) {
      const px = rnd() * 100, py = rnd() * 100, d = Math.min(...path.map((c) => polylineDistance(strokePoints([[c.ax, c.ay], [c.bx, c.by]]), px, py)));
      if (Math.abs(d - 8) < 0.1) continue;
      const want = d > 8 ? winding([ring], px, py) : 0;
      eq(winding(loops, px, py), want, `caso ${n}`);
      eq(!!joined.reduce((s, l) => s + winding([l], px, py), 0), !!want, `unido ${n}`);
    }
  }
});
test('herramienta: corta en vivo y un gesto es un solo paso de deshacer', async () => {
  const app = await ready(); const a = put(app, { points: line(100, 500, 200, 40) }), b = put(app, { points: line(100, 500, 240, 40) });
  await drag(app, [[300, 150], [300, 200], [300, 260]], { up: false });
  eq(app.doc.size, 2); eq((await pixel(app, 300, 200))[3], 0); eq((await pixel(app, 150, 200, '.cv-live'))[0], 255);
  app.input.cancel(); eq(app.doc.size, 2); eq((await pixel(app, 150, 200))[0], 255);
  await drag(app, [[300, 150], [300, 200], [300, 260]]);
  eq(app.doc.size, 4); eq((await pixel(app, 300, 200))[3], 0); eq((await pixel(app, 150, 200))[0], 255);
  app.doc.undo(); eq(app.doc.size, 2); assert(app.doc.get(a.id) === a && app.doc.get(b.id) === b); app.destroy();
});
test('herramienta: conserva el orden, respeta bloqueos, máscaras y capa activa', async () => {
  const app = await ready(); const low = put(app, { points: line(100, 500, 200) }), top = put(app, { points: line(100, 500, 200), color: '#0000ff' });
  const locked = put(app, { points: line(100, 500, 210), locked: true }), mask = put(app, { points: line(100, 500, 205), brush: 'mask-hard' });
  app.doc.commit('b', (tx) => tx.put({ ...app.doc.get(top.id), locked: true }));
  await drag(app, [[300, 150], [300, 250]]);
  assert(!app.doc.get(low.id) && app.doc.get(locked.id) && app.doc.get(mask.id));
  const order = app.doc.list(low.layer).map((i) => i.color); eq(order.slice(0, 3), ['#ff0000', '#ff0000', '#0000ff']);
  app.prefs.set('eraser.activeOnly', true); app.doc.commit('capa', (tx) => tx.layers([...app.doc.layers, { ...app.doc.layers[0], id: 'L2' }])); app.doc.setActiveLayer('L2');
  const n = app.doc.size; await drag(app, [[200, 150], [200, 250]]); eq(app.doc.size, n); app.destroy();
});
test('Goma y borrado completo respetan el modo de capas e ignoran máscaras antiguas', async () => {
  for (const tool of ['slice', 'erase-item']) {
    const app = await ready(24, tool), { doc } = app;
    eq(app.tools.get('slice').name, 'Goma');
    const bar = app.root.querySelector('.eraser-bar'), chip = bar.querySelector('.chip');
    assert(!bar.textContent.includes('Máscaras'));
    app.prefs.set('eraser.masks', true);
    const first = put(app, { points: line(100, 500, 200) });
    doc.commit('otra capa', (tx) => tx.layers([...doc.layers, { ...doc.layers[0], id: 'L2' }]));
    doc.setActiveLayer('L2');
    const second = put(app, { layer: 'L2', points: line(100, 500, 210) });
    const mask = put(app, { layer: 'L2', brush: 'mask-soft', points: line(100, 500, 220) });
    await drag(app, [[300, 150], [300, 250]]);
    assert(!doc.get(first.id) && !doc.get(second.id) && doc.get(mask.id) === mask);
    doc.undo();
    doc.commit('manual', (tx) => tx.settings({ autoLayers: false }));
    assert(chip.disabled); eq(chip.getAttribute('aria-pressed'), 'true');
    await drag(app, [[300, 150], [300, 250]]);
    assert(doc.get(first.id) === first && !doc.get(second.id) && doc.get(mask.id) === mask);
    eq(app.style.get().size, 24);
    doc.undo(); doc.undo(); assert(!chip.disabled); eq(chip.getAttribute('aria-pressed'), 'false');
    app.destroy();
  }
});
test('herramienta: relleno con agujero', async () => {
  const app = await ready(40); put(app, { brush: 'fill', points: strokePoints([[200, 200], [400, 200], [400, 400], [200, 400]]) });
  await drag(app, [[300, 300], [310, 300]]);
  eq(app.doc.size, 1); eq((await pixel(app, 305, 300))[3], 0); for (const [x, y] of [[220, 300], [305, 230], [305, 350], [380, 300]]) eq((await pixel(app, x, y))[3], 255, `${x},${y}`);
  await drag(app, [[190, 300], [420, 300]]); eq(app.doc.size, 2); app.destroy();
});
test('borrar trazo entero y deshacer', async () => {
  const app = await ready(8, 'erase-item'); const a = put(app, { points: line(100, 500, 200) }); put(app, { points: line(100, 500, 300) });
  await drag(app, [[300, 150], [300, 250]]); eq(app.doc.size, 1); eq((await pixel(app, 150, 200))[3], 0);
  app.doc.undo(); assert(app.doc.get(a.id)); app.destroy();
});
test('cortar desconecta los fragmentos y deshacer recupera la figura', async () => {
  const app = await ready();
  const original = put(app, { points: line(100, 500, 200), figure: { kind: 'line' }, connector: { end: 'a' }, group: 'grupo' });
  await drag(app, [[300, 150], [300, 250]]);
  eq(app.doc.size, 2);
  for (const item of app.doc.all()) {
    assert(!('figure' in item) && !('connector' in item));
    eq(item.group, 'grupo');
  }
  app.doc.undo(); assert(app.doc.get(original.id) === original); app.destroy();
});
test('ambas gomas reutilizan el índice y cancelar antes de pintar restaura el original', async () => {
  for (const tool of ['slice', 'erase-item']) {
    const app = await ready(10, tool);
    app.doc.commit('muchos', (tx) => {
      for (let i = 0; i < 500; i++) tx.put({ type: 'stroke', brush: 'pen', size: 2, points: line(10, 90, i) });
    });
    put(app, { points: line(200, 400, 300) });
    await app.scene.settled();
    const bounds = app.kinds.bounds;
    let reads = 0;
    app.kinds.bounds = (item) => { reads++; return bounds(item); };
    await drag(app, [[300, 280], [300, 300], [300, 320]], { up: false });
    app.input.cancel();
    app.kinds.bounds = bounds;
    assert(reads < 100, `${tool}: ${reads} lecturas de caja`);
    eq(app.doc.size, 501); eq((await pixel(app, 300, 300))[3], 255);
    app.destroy();
  }
});
test('la barra solo sale con la herramienta', async () => {
  const app = await ready(); const bar = app.root.querySelector('.eraser-bar'); assert(!bar.hidden);
  app.tools.register({ id: 'otra' }); app.tools.activate('otra'); assert(bar.hidden); app.destroy();
});
// python tools/dev.py test "eraser&bench"
if (new URLSearchParams(location.search).has('bench')) {
  test('medición de corte en trazos largos que rodean la goma', () => {
    const pts = strokePoints(Array.from({ length: 3001 }, (_, i) => [400 + Math.cos(i / 15) * 260, 300 + Math.sin(i / 15) * 180]));
    const times = [];
    for (let j = 0; j < 8; j++) {
      const start = performance.now();
      for (let i = 0; i < 100; i++) eq(cutPoints(pts, { ax: 350 + i, ay: 300, bx: 351 + i, by: 302 }, 10, () => 2), null);
      if (j) times.push(performance.now() - start);
    }
    console.error('3000 segmentos × 100 pasos (ms)', times.sort((a, b) => a - b));
  });
  for (const tool of ['slice', 'erase-item']) test(`medición de ${tool} en 5000 trazos`, async () => {
    const app = await ready(10, tool), active = app.tools.active;
    app.doc.commit('muchos', (tx) => { for (let i = 0; i < 5000; i++) tx.put({ type: 'stroke', brush: 'pen', color: '#333333', size: 2, smoothing: 0, points: line((i % 50) * 16, (i % 50) * 16 + 12, 20 + Math.floor(i / 50) * 5, 30) }); });
    await app.scene.settled();
    const times = [], path = Array.from({ length: 240 }, (_, i) => ({ x: 40 + i * 3, y: 30 + i * 2, pointerType: 'pen' }));
    for (let j = 0; j < 8; j++) {
      const start = performance.now();
      active.onDown(path[0]);
      for (const p of path) active.onMove(p);
      if (j) times.push(performance.now() - start);
      if (j === 7) active.onUp(path.at(-1)); else active.onCancel();
    }
    console.error(tool, '240 pasos (ms)', times.sort((a, b) => a - b), 'elementos finales', app.doc.size);
    assert(app.doc.size !== 5000); app.doc.undo(); eq(app.doc.size, 5000); app.destroy();
  });
}
test('cinco mil trazos: cada paso cabe en un cuadro', async () => {
  const app = await ready(10);
  app.doc.commit('muchos', (tx) => { for (let i = 0; i < 5000; i++) tx.put({ type: 'stroke', brush: 'pen', color: '#333333', size: 2, smoothing: 0, points: line((i % 50) * 16, (i % 50) * 16 + 12, 20 + Math.floor(i / 50) * 5, 30) }); });
  await app.scene.settled(); await drag(app, [[100, 100]], { up: false });
  const r = app.stage.getBoundingClientRect(), t0 = performance.now();
  for (let i = 0; i < 100; i++) app.stage.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'pen', buttons: 1, clientX: r.left + 100 + i * 5, clientY: r.top + 100 + i * 3 }));
  const each = (performance.now() - t0) / 100; app.input.cancel(); assert(each < 16, `${each.toFixed(1)} ms por paso`); await wait(0); app.destroy();
});
test('con ink: cortar no cambia la forma de lo que queda', async () => {
  const wave = strokePoints(Array.from({ length: 90 }, (_, i) => [100 + i * 6, 300 + 60 * Math.sin(i / 7)]));
  for (const brush of ['pen', 'fountain', 'dynamic', 'marker', 'fixed']) for (const smoothing of [0, 0.4, 0.7]) {
    const app = await mount(['ink', 'eraser']); if (!app.features.ink) return app.destroy();
    put(app, { brush, smoothing, size: 14, points: wave, unit: 1, color: '#000000' }); app.style.set({ tool: 'slice', brush: null, size: 30 });
    const shot = async () => { await app.scene.settled(); const c = app.stage.querySelector('.cv-base'); return c.getContext('2d').getImageData(0, 0, c.width, c.height); };
    const a = await shot(); await drag(app, [[370, 200], [370, 300], [370, 400]]); eq(app.doc.size, 2, brush); const b = await shot();
    let bad = 0; const where = new Set(), d = app.scene.dpr;
    for (let i = 3; i < a.data.length; i += 4) { const x = ((i >> 2) % a.width) / d; if (Math.abs(x - 370) > 40 && Math.abs(a.data[i] - b.data[i]) > 110) { bad++; where.add(Math.round(x / 20) * 20); } }
    assert(bad < 25, `${brush} ${smoothing}: ${bad} píxeles distintos en x = ${[...where]}`); app.destroy();
  }
});
