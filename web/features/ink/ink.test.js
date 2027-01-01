import { test, assert, eq, near, wait, mount, drag, pixel } from '../../tests/harness.js';
import { strokePoints, rotation, scaling, translation, containsRect, inflate } from '../../core/geom.js';
import { Tracer, Sieve } from './tracer.js';
import { SPECS, BRUSHES, press, specOf } from './brushes.js';
import { createEncoder } from './encode.js';
import { createPredictor } from './predict.js';
import { heightField } from './textures.js';

const IDS = ['pen', 'fountain', 'dynamic', 'fixed', 'wire', 'pencil-soft', 'pencil-hard', 'marker', 'airbrush', 'watercolor', 'fill', 'dotted', 'mask-hard', 'mask-soft'];
const wave = (n = 120, amp = 40, x0 = 100, y0 = 300) => Array.from({ length: n }, (_, i) => [x0 + i * 4, y0 + Math.sin(i / 9) * amp]);
const points = (pairs, p = 0.5) => strokePoints(pairs, p);
const trace = (pts, smoothing, brush = 'pen', size = 6) => { const t = new Tracer(SPECS[brush], { size, smoothing, unit: 1 }); t.push(pts); return t.finish(); };
const only = (app) => [...app.doc.all()];
const use = (app, patch) => app.style.set({ tool: 'brush', color: '#000000', opacity: 1, size: 10, smoothing: 0.35, ...patch });
const alphaAt = async (app, x, y) => (await pixel(app, x, y))[3];

test('doce pinceles con ficha e icono, sin herramientas de máscara', async () => {
  const app = await mount(['ink']);
  eq(app.brushes.list().map((b) => b.id).sort(), IDS.filter((b) => !b.startsWith('mask')).sort());
  eq(app.tools.get('mask'), null);
  for (const b of BRUSHES) { eq(b.presets.length, 4); assert(b.markup.includes('<') && !/NaN|undefined/.test(b.markup)); }
  app.destroy();
});
test('suavizado: 0 crudo, 0.5 quita el temblor y 1 deja una recta', () => {
  const noisy = points(Array.from({ length: 150 }, (_, i) => [i * 3, (i % 2 ? 1.5 : -1.5)]));
  const raw = trace(noisy, 0).V, mid = trace(noisy, 0.5).V;
  assert(Math.max(...raw.y) === 1.5); assert(Math.max(...mid.y.slice(2, -2).map(Math.abs)) < 0.4, 'sigue temblando');
  const line = trace(points(wave(120, 60)), 1).V, n = line.x.length - 1;
  for (let i = 0; i <= n; i++) near(line.y[i], line.y[0] + ((line.x[i] - line.x[0]) / (line.x[n] - line.x[0])) * (line.y[n] - line.y[0]), 1.5);
});
test('el suavizado respeta los extremos y no encoge las curvas', () => {
  const pts = points(wave(200, 50)), V = trace(pts, 0.35).V;
  near(V.x[0], 100, 0.01); near(V.y[0], 300, 0.01); near(V.x.at(-1), pts.at(-6), 0.01); near(V.y.at(-1), pts.at(-5), 0.01);
  near(Math.max(...V.y), 350, 1);
});
test('ir por partes da lo mismo que de una vez', () => {
  for (const brush of ['pen', 'dynamic']) for (const s of [0, 0.2, 0.35, 0.5, 0.8]) {
    const pts = points(wave(400, 50)), whole = trace(pts, s, brush), t = new Tracer(SPECS[brush], { size: 6, smoothing: s, unit: 1 });
    for (let i = 0; i < pts.length; i += 18) { t.push(pts.slice(i, i + 18)); t.preview([900, 20, 0.5, 0, 0, 9000], () => {}); }
    t.finish();
    eq(t.V.x.length, whole.V.x.length, `s=${s}`); eq(t.ranges.length, whole.ranges.length);
    for (let i = 0; i < t.V.x.length; i++) { near(t.V.x[i], whole.V.x[i], 1e-6); near(t.V.r[i], whole.V.r[i], 1e-6); }
  }
});
test('arranque rápido sin borrón: el ancho no salta ni con marcas de tiempo repetidas', () => {
  const run = (ms, gap = 20) => points(Array.from({ length: 40 }, (_, i) => [100 + i * gap, 300])).map((v, i) => (i % 6 === 5 ? ms((i - 5) / 6) : v));
  const cases = { rápido: run((i) => i * 8), parado: run((i) => (i ? 300 + i * 8 : 0)), agrupado: run((i) => Math.floor(i / 4) * 32), iguales: run(() => 0), lento: run((i) => i * 16, 3) };
  for (const brush of ['pen', 'fountain']) for (const [name, pts] of Object.entries(cases)) {
    const { V } = trace(pts, 0.35, brush, 10), body = V.r.filter((_, i) => V.d[i] > 20 && V.d[i] < V.d.at(-1) - 20), lo = Math.min(...body), hi = Math.max(...body);
    assert(hi - lo < 0.12 * hi, `${brush} ${name}: cuerpo ${lo.toFixed(2)}..${hi.toFixed(2)}`);
    assert(V.r[0] < lo && V.r.at(-1) < lo, `${brush} ${name}: punta ${V.r[0].toFixed(2)}`);
    for (let i = 1; i < V.r.length; i++) assert(Math.abs(V.r[i] - V.r[i - 1]) <= 0.25 * (V.d[i] - V.d[i - 1]) + 1e-6, `${brush} ${name}: salto en ${i}`);
  }
});
const pen = (pairs, p = () => 0.6, ms = 8) => pairs.flatMap(([x, y], i) => [x, y, p(i / (pairs.length - 1), i), 0, 0, i * ms]);
const ring = (n, r = 90) => Array.from({ length: n }, (_, i) => [400 + Math.cos((i / n) * 7) * r, 300 + Math.sin((i / n) * 7) * r]);
test('la presión se nota: un tercio flojo, normal en la mano media y más de 1,6 firme', () => {
  const wide = (brush, p) => { const { V } = trace(pen(wave(60, 10), () => p), 0.25, brush, 10); return V.r[V.r.length >> 1] / 5; };
  for (const b of ['pen', 'fountain', 'dynamic']) {
    const [light, hand, firm] = [0.25, 0.55, 0.87].map((p) => wide(b, p));
    assert(light / hand < 0.42 && firm / hand > 1.55, `${b}: ${[light, hand, firm].map((v) => v.toFixed(2))}`); near(hand, 1, 0.15, b);
  }
  for (const b of ['pencil-soft', 'pencil-hard', 'airbrush', 'watercolor', 'marker']) assert(wide(b, 0.87) > 1.05 * wide(b, 0.25), b);
  for (const b of ['fixed', 'wire', 'dotted', 'mask-hard']) eq(wide(b, 0.9), wide(b, 0.2), b);
  for (let i = 1; i <= 100; i++) assert(press(i / 100) > press((i - 1) / 100) && press(i / 100) - press((i - 1) / 100) < 0.03);
});
test('los trazos guardados con la primera versión conservan su ancho', () => {
  for (const [b, p, r] of [['dynamic', 0.5, 0.705], ['airbrush', 1, 1.25], ['watercolor', 0.5, 1]]) near(specOf(b, 1).radius(p, 0, 1), r, 1e-9, b);
  const pts = pen(wave(40, 20), (u) => 0.3 + 0.5 * u), t = new Tracer(specOf('pen', 1), { size: 10, smoothing: 0.35, law: 1 }); t.push(pts); t.finish();
  const mid = t.V.r.slice(5, -5); assert(Math.max(...mid) / Math.min(...mid) < 1.15, 'la pluma vieja no sigue la presión');
});
test('puntos muy separados: curva redonda, sin esquinas ni huecos, con ancho continuo', () => {
  for (const n of [9, 14, 40]) for (const ms of [8, 0, 16]) for (const p of [() => 0.6, () => 0.5, (u) => 0.25 + 0.6 * Math.sin(u * 3.1)]) {
    const { V } = trace(pen(ring(n), p, ms), 0.25, 'pen', 6), c = V.x.length;
    for (let i = 1; i < c - 1; i++) {
      const a = Math.atan2(V.y[i] - V.y[i - 1], V.x[i] - V.x[i - 1]), b = Math.atan2(V.y[i + 1] - V.y[i], V.x[i + 1] - V.x[i]), turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      assert(turn < 0.45, `n=${n}: esquina de ${turn.toFixed(2)}`); assert(Math.abs(V.r[i] - V.r[i - 1]) <= 0.2 * (V.d[i] - V.d[i - 1]) + 1e-6, 'escalón de ancho');
      if (i > 3 && i < c - 4) near(Math.hypot(V.x[i] - 400, V.y[i] - 300), 90, n === 9 ? 9 : 4, `n=${n}`);
    }
    assert(V.r.every((r) => r > 0.3), 'se corta');
  }
});
test('la caja contiene la curva que une puntos lejanos', async () => {
  const app = await mount(['ink']), it = { ...app.features.ink.make({ brush: 'pen', size: 8, points: pen(ring(7)) }), id: 'a' };
  const b = app.kinds.bounds(it); assert(app.kinds.outline(it).every(([x, y]) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)); app.destroy();
});
test('una esquina entre rectas sigue siendo esquina', () => {
  const { V } = trace(pen([[0, 0], [50, 0], [100, 0], [150, 0], [150, 50], [150, 100], [150, 150]]), 0.25);
  assert(Math.max(...V.x) < 154); assert(Math.min(...V.y) > -4); assert(V.x.some((x, i) => Math.hypot(x - 150, V.y[i]) < 3));
});
test('letra pequeña: el suavizado de fábrica no la encoge', () => {
  const s = BRUSHES[0].defaults.smoothing, r = 3, { V } = trace(pen(Array.from({ length: 80 }, (_, i) => [Math.cos(i / 4) * r + i * 0.25, Math.sin(i / 4) * r])), s, 'fixed');
  const mid = V.y.slice(10, -10); assert(Math.max(...mid) > 0.85 * r && Math.min(...mid) < -0.85 * r, `${Math.max(...mid)}`);
});
test('la punta llega siempre al último punto real', () => {
  const pts = pen(ring(60)), t = new Tracer(SPECS.pen, { size: 4, smoothing: 0.35 });
  for (let i = 0; i < pts.length; i += 6) { t.push(pts.slice(i, i + 6)); t.preview([], () => { near(t.V.x.at(-1), pts[i], 1e-6); near(t.V.y.at(-1), pts[i + 1], 1e-6); }); }
});
test('adelanto: un cuadro hacia delante, apagado al frenar, al girar y sin tiempos', () => {
  const run = (list) => { const p = createPredictor(1); for (const [x, y, time] of list) p.push({ x, y, time }); return p.ahead(); };
  const [a] = run([0, 1, 2, 3, 4].map((i) => [i * 8, 0, i * 8])); assert(a.x > 36 && a.x <= 32 + 20, `${a.x}`); near(a.y, 0, 1e-9);
  const [far] = run([0, 1, 2, 3].map((i) => [i * 400, 0, i * 16])); assert(far.x - 1200 <= 20);
  eq(run([[0, 0, 0], [20, 0, 16], [40, 0, 32], [44, 0, 48]]), []); eq(run([[0, 0, 0], [20, 0, 16], [40, 0, 32], [40, 20, 48]]), []);
  eq(run([[0, 0, 5], [20, 0, 5], [40, 0, 5], [60, 0, 5]]), []); eq(run([[0, 0, 0], [20, 0, 16]]), []);
});
test('el adelanto no se guarda', async () => {
  const app = await mount(['ink']); use(app, { brush: 'pen', size: 6 }); await drag(app, [[100, 300], [140, 300], [180, 300], [220, 300]], { step: 16 });
  const xs = only(app)[0].points.filter((_, i) => i % 6 === 0); eq(Math.max(...xs), 220); eq(xs.at(-1), 220); app.destroy();
});
test('valores imposibles: no se guardan y lo ya guardado se dibuja', async () => {
  const encode = createEncoder({ t0: 0, digits: 2, respond: (p) => p, tilt: true }), ev = { x: 1, y: 2, pressure: 0.4, tilt: 0.5, azimuth: 1, time: 0, pointerType: 'pen' };
  eq(encode({ ...ev, azimuth: NaN, tilt: NaN, twist: NaN }), [1, 2, 0.4, 0, 0, 0]); encode(ev);
  eq(encode({ ...ev, x: NaN, azimuth: undefined, tilt: null, pressure: NaN, time: NaN }), [1, 2, 0.4, 0.5, 1, 0]);
  const app = await mount(['ink']);
  for (const brush of IDS) for (const hole of [NaN, null]) for (const version of [undefined, 2]) {
    const pts = pen(wave(40, 20)); for (let i = 0; i < pts.length; i += 6) { pts[i + 4] = hole; if (i % 18 === 0) pts[i + 3] = hole; if (i % 30 === 0) pts[i + 2] = hole; }
    const it = { ...app.features.ink.make({ brush, size: 10, points: pts }), ink: version, id: 'n' }, b = app.kinds.bounds(it);
    assert(Object.values(b).every(Number.isFinite), brush); assert(app.kinds.outline(it).flat().every(Number.isFinite), brush); assert(!/NaN|null/.test(app.kinds.svg(it, {})), brush);
    assert(app.kinds.outline(app.kinds.transform({ ...it }, rotation(0.5, 0, 0))).flat().every(Number.isFinite), `${brush} girado`);
  }
  app.destroy();
});
test('inclinación: ensancha el lápiz y un salto entra poco a poco', () => {
  const tilted = (f) => { const pts = pen(wave(90, 0)); for (let i = 3; i < pts.length; i += 6) pts[i] = f((i - 3) / 6); return trace(pts, 0.2, 'pencil-soft', 10).V; };
  const flat = tilted(() => 0.1), side = tilted(() => 0.8), jump = tilted((i) => (i > 45 ? 0.8 : 0.1)), blip = tilted((i) => (i === 45 ? 0.9 : 0.1));
  assert(side.r.at(-5) > 3 * flat.r.at(-5)); for (let i = 1; i < jump.r.length; i++) assert(jump.r[i] - jump.r[i - 1] <= 0.8 * (jump.d[i] - jump.d[i - 1]) + 0.01, 'salto');
  assert(Math.max(...blip.r) < 1.2 * Math.max(...flat.r), 'un dato suelto se nota');
});
test('apoyar y apretar sin mover engorda el punto', () => {
  const s = new Sieve(1); for (const p of [0.1, 0.3, 0.7, 0.4]) eq(s.add([5, 5, p, 0, 0, 0]), []); eq(s.rest[2], 0.7);
});
const shot = async (app) => { await app.scene.settled(); const c = app.stage.querySelector('.cv-base'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; };
const far = (a, b) => { let n = 0; for (let i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 24 || Math.abs(a[i - 3] - b[i - 3]) * a[i] > 24 * 255) n++; return n; };
for (const [brush, opacity] of [['pen', 1], ['pen', 0.5], ['airbrush', 0.6], ['pencil-soft', 0.9], ['watercolor', 0.6], ['fill', 0.5]]) {
  test(`al soltar ${brush} con opacidad ${opacity}: pintar por partes coincide con repintar todo`, async () => {
    const app = await mount(['ink']); app.doc.commit('a', (tx) => tx.put(app.features.ink.make({ brush: 'fixed', size: 60, color: '#cc5522', opacity: 1, points: pen([[60, 300], [740, 320]]) })));
    await app.scene.settled(); use(app, { brush, opacity, size: 24 });
    await drag(app, ring(160, 200).map(([x, y], i) => [x, y, 0.3 + 0.4 * Math.sin(i / 20) ** 2]), { step: 1 });
    const now = await shot(app); app.scene.redraw(); const again = await shot(app);
    assert(far(now, again) < 40, `${brush} ${opacity}: ${far(now, again)} px`); assert(now.some((v) => v), brush); app.destroy();
  });
}
test('tinta sobre un repintado en curso: añade una sola vez sin reconstruir el fondo', async () => {
  const app = await mount(['ink']), { doc, scene } = app;
  const kind = app.kinds.get('stroke'), { steps, long } = kind;
  const line = (color) => app.features.ink.make({ brush: 'fixed', color, opacity: 0.5, size: 12, points: pen([[120, 120], [145, 145]]) });
  let visits = 0;
  try {
    await scene.settled();
    kind.long = () => true;
    kind.steps = function* (ctx, it, env) {
      if (it.id === 'fondo' && ++visits === 1) {
        doc.commit('Tinta', (tx) => tx.put(line('#ff0000')));
      }
      yield* steps(ctx, it, env);
    };
    doc.commit('Fondo', (tx) => {
      tx.put({ ...line('#0000ff'), id: 'fondo' });
      tx.put(line('#00ff00'));
    });
    const result = await shot(app);
    eq(doc.size, 3);
    eq(visits, 1, 'el fondo se volvió a pintar');
    scene.redraw();
    eq(far(result, await shot(app)), 0, 'la tinta se perdió o se duplicó');
  } finally { kind.steps = steps; kind.long = long; app.destroy(); }
});
for (const brush of ['watercolor', 'pen']) test(`escritura densa con ${brush}: conserva capas, color y deshacer`, async () => {
  const app = await mount(['ink']), { doc, scene } = app;
  const layers = ['base', 'tinta'].map((id) => ({ ...doc.layers[0], id, name: id }));
  const items = Array.from({ length: 200 }, (_, i) => ({
    ...app.features.ink.make({ brush: 'fixed', color: '#44aabb', size: 2, opacity: 0.6, points: pen([[310 + 2 * i, 190], [330 + 2 * i, 410]]) }),
    id: 'line' + i, layer: 'tinta', z: i,
  }));
  doc.load({ layers, items, settings: { autoLayers: false } });
  doc.setActiveLayer(brush === 'pen' ? 'base' : 'tinta');
  use(app, { brush, color: '#ce2311', size: 25, opacity: 0.7 });
  const initial = await shot(app);
  for (const y of [260, 300, 340]) await drag(app, wave(26, 14, 440, y), { step: 2 });
  const after = await shot(app);
  assert(far(after, initial) > 200);
  scene.redraw(); assert(far(after, await shot(app)) < 40, 'al reconstruir desde los vectores');
  for (let i = 0; i < 3; i++) doc.undo();
  assert(far(initial, await shot(app)) < 40, 'deshacer');
  for (let i = 0; i < 3; i++) doc.redo();
  assert(far(after, await shot(app)) < 40, 'rehacer');
  await drag(app, wave(20, 20, 450, 280), { step: 2, up: false });
  app.input.cancel();
  assert(far(after, await shot(app)) < 40, 'cancelar');
  app.destroy();
});
test('ráfaga entre capas: no duplica la tinta ni acumula pantallas al cambiar la vista', async () => {
  const app = await mount(['ink']), { doc, scene } = app;
  const layers = ['base', 'frente'].map((id) => ({ ...doc.layers[0], id, name: id }));
  const items = Array.from({ length: 500 }, (_, i) => ({
    ...app.features.ink.make({ brush: 'fixed', color: '#537fc3', size: 1, opacity: 0.15, points: pen([[350 + i % 200, 230], [450, 360]]) }),
    id: 'prev' + i, layer: layers[i % 2].id, z: i,
  }));
  doc.load({ layers, items, settings: { autoLayers: false } }); doc.setActiveLayer('base');
  use(app, { brush: 'pen', color: '#f09636', size: 8, opacity: 0.4 });
  await scene.settled();
  const burst = async () => {
    for (let i = 0; i < 12; i++) await drag(app, wave(35, 20, 390, 253 + i * 6));
    assert(app.stage.querySelectorAll('.cv-ink').length <= 3);
  };
  await burst(); app.view.panBy(10, 0); await scene.settled(); await burst();
  const after = await shot(app);
  eq(doc.size, 524);
  scene.redraw(); assert(far(after, await shot(app)) < 40, 'repintado completo');
  app.destroy();
});
test('caché entre capas: 150 trazos en una capa usada, cambio de opacidad y borrado', async () => {
  const app = await mount(['ink']), { doc, scene } = app;
  const layers = ['base', 'frente'].map((id) => ({ ...doc.layers[0], id, name: id }));
  const line = (x, color) => app.features.ink.make({ brush: 'fixed', color, size: 3, opacity: 0.5, points: pen([[x, 210], [x + 16, 320]]) });
  const items = Array.from({ length: 1100 }, (_, i) => ({
    ...line(280 + i % 400, '#30839d'), id: 'prev' + i, layer: layers[i % 2].id, z: i,
  }));
  doc.load({ layers, items, settings: { autoLayers: false } }); doc.setActiveLayer('base');
  await scene.settled();
  for (let i = 0; i < 150; i++) {
    doc.commit('Trazo', (tx) => tx.put({ ...line(375 + i, '#ff4030'), layer: 'base' }));
    if (i === 139) {
      const now = await shot(app); scene.redraw();
      assert(far(now, await shot(app)) < 40, 'renovación tras 128 trazos');
    }
  }
  doc.commit('Opacidad', (tx) => tx.layers(doc.layers.map((l) => ({ ...l, opacity: 0.65 }))));
  doc.commit('Borrar', (tx) => tx.del('prev181'));
  const result = await shot(app); scene.redraw();
  assert(far(result, await shot(app)) < 40, 'invalidación de capas');
  app.destroy();
});
test('al soltar no se bloquea: el trazo no desaparece y el siguiente no pierde puntos', async () => {
  const app = await mount(['ink']); use(app, { brush: 'airbrush', size: 60, opacity: 0.5 }); await app.scene.settled();
  const list = ring(900, 220), r = app.stage.getBoundingClientRect(), fire = (n, [x, y], b) => app.stage.dispatchEvent(new PointerEvent(n, { bubbles: true, pointerId: 1, pointerType: 'pen', isPrimary: true, buttons: b, pressure: 0.6, clientX: r.left + x, clientY: r.top + y }));
  const alpha = (sel, [x, y]) => Math.max(...[...app.stage.querySelectorAll(sel)].map((c) => c.getContext('2d').getImageData(x * app.scene.dpr, y * app.scene.dpr, 1, 1).data[3]));
  fire('pointerdown', list[0], 1); for (const p of list) fire('pointermove', p, 1); await wait(60);
  const t0 = performance.now(); fire('pointerup', list.at(-1), 0); const took = performance.now() - t0;
  assert(alpha('.cv-ink', list[450]) > 200, 'sigue a la vista'); assert(took < 60, `soltar ${took.toFixed(0)} ms`);
  fire('pointerdown', [20, 20], 1); for (let i = 1; i <= 20; i++) fire('pointermove', [20 + i * 8, 20], 1); fire('pointerup', [180, 20], 0);
  const [a, b] = only(app); eq(app.doc.size, 2); eq(b.points[0], 20); eq(b.points.at(-6), 180); assert(a.z < b.z);
  await app.scene.settled(); await wait(40); eq(alpha('.cv-ink', list[450]), 0, 'se retira'); assert((await pixel(app, ...list[450].map(Math.round)))[3] > 60); assert((await pixel(app, 100, 20))[3] > 60); app.destroy();
});
test('punta anticipada: agrupa la ráfaga, respeta la cancelación y no repite al refrescar', async () => {
  const app = await mount(['ink']), { scene } = app;
  let calls = 0;
  const paint = () => calls++;
  try {
    await scene.settled();
    for (let i = 0; i < 10; i++) scene.requestInk(paint, true);
    eq(calls, 0);
    await new Promise(requestAnimationFrame);
    await wait(25);
    eq(calls, 1);
    scene.requestInk(paint, true);
    scene.cancelInk(paint);
    await new Promise(requestAnimationFrame);
    await wait(25);
    eq(calls, 1);
  } finally { scene.cancelInk(paint); app.destroy(); }
});
test('la punta se pinta antes de otros trabajos del cuadro y se cancela sin dejar tinta', async () => {
  const app = await mount(['ink']), { scene } = app;
  use(app, { brush: 'pen', size: 4 }); await scene.settled();
  const order = [], tip = app.stage.querySelector('.cv-ink-tip').getContext('2d'), fill = tip.fill;
  tip.fill = function (...args) { order.push('punta'); return fill.apply(this, args); };
  const off = scene.overlay('prueba', () => order.push('controles'));
  try {
    await drag(app, [[50, 100], [70, 110], [90, 100]], { up: false });
    await new Promise(requestAnimationFrame);
    eq(order[0], 'punta'); assert(order.includes('controles'));
    app.input.cancel(); order.length = 0;
    await drag(app, [[50, 120], [70, 110]], { up: false }); app.input.cancel();
    await new Promise(requestAnimationFrame);
    assert(!order.includes('punta')); eq(app.doc.size, 0);
  } finally { off(); tip.fill = fill; app.destroy(); }
});
test('ráfaga antes del primer cuadro: soltar no repinta todo el aerógrafo en el lienzo provisional', async () => {
  const app = await mount(['ink']);
  use(app, { brush: 'airbrush', size: 40, opacity: 0.6 });
  await app.scene.settled();
  const pts = Array.from({ length: 3000 }, (_, i) => [400 + Math.cos(i / 25) * (40 + i / 14), 300 + Math.sin(i / 25) * (30 + i / 20), 0.6]);
  const ctx = app.stage.querySelector('.cv-ink').getContext('2d'), draw = ctx.drawImage;
  let stamps = 0;
  ctx.drawImage = function (...args) { stamps++; return draw.apply(this, args); };
  try { await drag(app, pts); } finally { ctx.drawImage = draw; }
  eq(stamps, 0);
  await drag(app, [[20, 20], [90, 20], [180, 20]]);
  eq(app.doc.size, 2);
  assert((await pixel(app, 440, 300))[3] > 60);
  assert((await pixel(app, 90, 20))[3] > 60);
  const now = await shot(app);
  app.scene.redraw();
  assert(far(now, await shot(app)) < 40);
  app.destroy();
});
test('la caja no cambia al girar un cuarto de vuelta', async () => {
  const app = await mount(['ink']), it = { ...app.features.ink.make({ brush: 'pen', size: 8, points: pen(ring(18)) }), id: 'a' };
  const a = app.kinds.bounds(it), b = app.kinds.bounds(app.kinds.transform(it, rotation(Math.PI / 2, 0, 0))); near(a.w, b.h, 0.5); near(a.h, b.w, 0.5); app.destroy();
});
test('la criba descarta puntos sobrantes sin mover la línea', () => {
  const s = new Sieve(1), out = [];
  for (let i = 0; i <= 200; i++) out.push(...s.add([i, 10, 0.5, 0, 0, i * 4]));
  out.push(...s.rest);
  assert(out.length / 6 < 40, `quedan ${out.length / 6}`); eq(out.at(-6), 200);
});
test('el grano del papel es determinista y está repartido', () => {
  const a = heightField('soft', 64), b = heightField('soft', 64);
  eq([...a.slice(0, 40)], [...b.slice(0, 40)]); near(a.reduce((s, v) => s + v, 0) / a.length, 0.5, 0.01);
});
test('todos los pinceles pintan en vivo y al confirmar', async () => {
  for (const brush of IDS.filter((b) => !b.startsWith('mask') && b !== 'fill')) {
    const app = await mount(['ink']); use(app, { brush, size: 20 });
    await drag(app, wave(60, 10), { up: false }); await app.scene.settled();
    const sum = (sel) => { const c = app.stage.querySelector(sel); if (c.hidden || !c.width || !c.height) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i]; return n; };
    const before = sum('.cv-ink') + sum('.cv-ink-tip') + sum('.cv-base'); assert(before > 5000, `${brush} no se ve en vivo`);
    const r = app.stage.getBoundingClientRect();
    app.stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'pen', clientX: r.left + 336, clientY: r.top + 302.7, pressure: 0 }));
    await app.scene.settled(); await app.scene.settled();
    eq(app.doc.size, 1, brush); near(sum('.cv-base') / before, 1, 0.03, brush); eq(sum('.cv-live') + sum('.cv-ink') + sum('.cv-ink-tip'), 0, brush);
    app.destroy();
  }
});
test('relleno: pinta la zona encerrada', async () => {
  const app = await mount(['ink']); use(app, { brush: 'fill', size: 2 });
  await drag(app, [[200, 200], [300, 200], [400, 200], [400, 400], [200, 400], [200, 220]]);
  assert(await alphaAt(app, 300, 300) > 250); assert(app.kinds.hit(only(app)[0], 300, 300, 1)); app.destroy();
});
test('un trazo que se cruza a media opacidad no se oscurece ni deja huecos', async () => {
  for (const brush of ['pen', 'dynamic', 'fixed', 'marker']) {
    const app = await mount(['ink']); use(app, { brush, size: 30, opacity: 0.5, smoothing: 0.2 });
    const loop = Array.from({ length: 90 }, (_, i) => [400 + Math.cos(i / 10) * 120, 300 + Math.sin(i / 10) * 60]);
    await drag(app, loop);
    for (const [x, y] of [loop[5], loop[30], loop[67], loop[80]]) near(await alphaAt(app, x, y), 128, 3, brush);
    app.destroy();
  }
});
test('curvas cerradísimas con trazo grueso: sin huecos', async () => {
  const app = await mount(['ink']); use(app, { brush: 'dynamic', size: 40, smoothing: 0 });
  const zig = Array.from({ length: 40 }, (_, i) => [300 + i * 3, 300 + (i % 2 ? 6 : -6)]);
  await drag(app, zig);
  for (let x = 300; x < 415; x += 5) eq(await alphaAt(app, x, 300), 255, `x=${x}`);
  app.destroy();
});
test('tocar sin mover deja un punto', async () => {
  for (const brush of ['pen', 'fixed', 'wire', 'dynamic', 'marker', 'dotted', 'airbrush', 'fill']) {
    const app = await mount(['ink']); use(app, { brush, size: 20 });
    await drag(app, [[300, 300]]); eq(app.doc.size, 1, brush); assert(await alphaAt(app, 300, 300) > 60, brush); app.destroy();
  }
});
test('cancelar una acuarela mezclada restaura su capa', async () => {
  const app = await mount(['ink']);
  app.doc.commit('Manual', (tx) => tx.settings({ autoLayers: false }));
  use(app, { brush: 'watercolor', size: 40 });
  await drag(app, [[300, 250], [300, 300], [300, 350]], { up: false });
  assert(await alphaAt(app, 300, 300) > 0);
  app.input.cancel(); eq(await alphaAt(app, 300, 300), 0); eq(app.doc.size, 0); app.destroy();
});
test('los dibujos anteriores conservan el efecto de ambas máscaras al cargar y repintar', async () => {
  for (const [brush, max] of [['mask-hard', 0], ['mask-soft', 40]]) {
    const app = await mount(['ink']), { doc } = app;
    const line = { type: 'stroke', layer: doc.activeLayer.id, id: 'line', z: 1, brush: 'fixed', color: '#000000',
      size: 30, opacity: 1, smoothing: 0, points: points([[100, 300], [700, 300]]) };
    const mask = { ...line, id: 'mask', z: 2, brush, size: 40, points: points(wave(40, 0, 250, 300)) };
    doc.load({ layers: doc.layers, items: [line, mask] });
    assert(await alphaAt(app, 320, 300) <= max, brush);
    eq(await alphaAt(app, 550, 300), 255);
    app.scene.redraw();
    assert(await alphaAt(app, 320, 300) <= max, brush);
    app.destroy();
  }
});
test('máscara densa: repetir un cuadro no redibuja los trazos ni acumula opacidad', async () => {
  for (const count of [1, 3]) {
    const app = await mount(['ink']), { doc, scene, kinds } = app;
    const layers = Array.from({ length: count }, (_, i) => ({ ...doc.layers[0], id: 'L' + i, opacity: i ? 0.6 : 1, locked: i === 1 }));
    const items = Array.from({ length: 240 }, (_, i) => ({
      type: 'stroke', layer: layers[i % count].id, id: 's' + i, z: i + 1, brush: 'fixed', size: 8, smoothing: 0,
      color: ['#884422', '#336699', '#44aa55'][i % count], opacity: 1, points: points([[200, 300], [700, 300]]),
    }));
    doc.load({ layers, items }); await scene.settled();
    const prior = await shot(app), zone = { x: 470, y: 245, w: 100, h: 110 };
    const mask = { ...items[0], id: 'hole', brush: 'mask-hard', size: 50, opacity: 0.5, points: points([[512, 265], [512, 335]]) };
    const active = layers.filter((l) => !l.locked);
    const show = (it) => active.forEach((l, i) => scene.setVirtual(l.id, it, i === active.length - 1 ? zone : null));
    show(mask);
    const during = await shot(app);
    assert(far(prior, during) > 100, 'borra en las dos losetas');
    const kind = kinds.get('stroke'), draw = kind.draw;
    let calls = 0;
    kind.draw = (ctx, it, env) => { if (it.id !== mask.id) calls++; draw(ctx, it, env); };
    try {
      for (let i = 0; i < 5; i++) show(mask);
      eq(far(during, await shot(app)), 0);
      eq(calls, 0, 'no recorre la tinta anterior');
    } finally { kind.draw = draw; }
    show(null);
    eq(far(prior, await shot(app)), 0, 'cancelar restaura las capas');
    doc.commit('Máscara', (tx) => active.forEach((l) => tx.put({ ...mask, id: 'hole' + l.id, z: 300, layer: l.id })));
    eq(far(during, await shot(app)), 0, 'coincide con el repintado normal');
    app.destroy();
  }
});
test('un estilo antiguo no crea máscaras desde el gesto de pincel', async () => {
  const app = await mount(['ink']); use(app, { brush: 'fixed', size: 30 });
  await drag(app, [[100, 300], [700, 300]]);
  for (const brush of ['mask-hard', 'mask-soft']) {
    use(app, { brush, size: 30 });
    await drag(app, [[400, 250], [400, 300], [400, 350]]);
    assert(only(app).every((it) => !it.brush.startsWith('mask')));
  }
  app.destroy();
});
test('la presión usa la respuesta de Ajustes', async () => {
  const app = await mount(['ink']); use(app, { brush: 'dynamic' }); const p = () => only(app).at(-1).points[2], stroke = [[100, 100, 0.25], [200, 100, 0.25]];
  await drag(app, stroke); near(p(), 0.25); app.prefs.set('pressureCurve', 0); await drag(app, stroke); near(p(), 0.25);
  app.features.settings = { pressure: (v) => v * 2 }; await drag(app, stroke); near(p(), 0.5); app.destroy();
});
test('la goma del lápiz corta la tinta y vuelve al pincel', async () => {
  const app = await mount(['ink', 'eraser']); use(app, { brush: 'fixed', size: 20 });
  await drag(app, [[100, 300], [700, 300]]);
  const r = app.stage.getBoundingClientRect(), fire = (t, x, y, b) => app.stage.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 4, pointerType: 'pen', buttons: b, pressure: 0.5, clientX: r.left + x, clientY: r.top + y }));
  fire('pointerdown', 400, 260, 32); fire('pointermove', 400, 300, 32); fire('pointermove', 400, 340, 32); fire('pointerup', 400, 340, 0);
  eq(only(app).map((it) => it.brush), ['fixed', 'fixed']); eq(app.tools.active.id, 'brush'); eq(await alphaAt(app, 400, 300), 0); app.destroy();
});
test('capas automáticas y capa bloqueada u oculta', async () => {
  const app = await mount(['ink']); use(app, { brush: 'pen' });
  await drag(app, [[100, 100], [200, 100]]); use(app, { brush: 'watercolor' }); await drag(app, [[100, 200], [200, 200]]);
  eq(app.doc.layers.map((l) => l.auto).sort(), ['pen', 'watercolor']);
  app.doc.commit('o', (tx) => tx.layers(app.doc.layers.map((l) => ({ ...l, visible: false })))); await drag(app, [[100, 300], [200, 300]]); eq(app.doc.size, 2);
  app.doc.commit('o', (tx) => { tx.layers(app.doc.layers.map((l) => ({ ...l, visible: true, locked: true }))); tx.settings({ autoLayers: false }); });
  await drag(app, [[100, 300], [200, 300]]); eq(app.doc.size, 2); assert(app.root.querySelector('.toast')); app.destroy();
});
test('place reparte varias familias nuevas en una transacción', async () => {
  const app = await mount(['ink']), ink = app.features.ink;
  app.doc.commit('x', (tx) => { for (const brush of ['pen', 'marker', 'fill', 'pen', 'marker']) ink.place(tx, ink.make({ brush, points: points([[0, 0], [50, 50]]) })); });
  eq(app.doc.size, 5); eq(app.doc.layers.map((l) => l.auto).sort(), ['fill', 'marker', 'pen']);
  for (const it of app.doc.all()) eq(app.doc.layer(it.layer).auto, app.brushes.get(it.brush).family); app.destroy();
});
test('mantener al final convierte en forma y seguir arrastrando la ajusta', async () => {
  const app = await mount(['ink']); use(app, { brush: 'fixed' }); app.prefs.set('shapeHoldMs', 60);
  app.hooks.holdShapes.push((pts) => ({ points: points([[pts[0], pts[1]], [500, 500]]), adjust: (ev) => points([[pts[0], pts[1]], [ev.x, ev.y]]) }));
  await drag(app, wave(20, 20, 100, 100), { up: false }); await wait(150); await drag(app, [[600, 400]], { type: 'mouse', id: 9, up: false });
  const r = app.stage.getBoundingClientRect(), fire = (t, x, y) => app.stage.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 1, pointerType: 'pen', buttons: 1, pressure: 0.5, clientX: r.left + x, clientY: r.top + y }));
  fire('pointermove', 640, 420); fire('pointerup', 640, 420);
  const [it] = only(app); eq(it.smoothing, 0); eq(it.points.length, 12); near(it.points[6], 640); near(it.points[7], 420); app.destroy();
});
test('filtros: point, finish y exact', async () => {
  const app = await mount(['ink']); use(app, { brush: 'fixed', smoothing: 0.5 }); let ctx;
  app.hooks.strokeFilters.push((c) => { ctx = c; return { exact: true, point: (ev) => ({ ...ev, x: Math.round(ev.x / 50) * 50, y: Math.round(ev.y / 50) * 50 }), finish: (p) => [...p, 777, 0, 0.5, 0, 0, 999] }; });
  await drag(app, [[101, 99], [160, 104], [203, 97], [198, 204]]);
  const [it] = only(app); eq(it.smoothing, 0); eq(it.points.at(-6), 777); assert(it.points.filter((_, i) => i % 6 === 0).slice(0, -1).every((x) => x % 50 === 0)); eq(ctx.brush.id, 'fixed'); app.destroy();
});
test('transformar: grosor según size, el alambre no cambia y la caja contiene lo pintado', async () => {
  const app = await mount(['ink']), ink = app.features.ink, k = app.kinds;
  for (const brush of IDS) {
    const it = { ...ink.make({ brush, size: 12, smoothing: 0.35, points: points(wave(50, 30)) }), id: 'a' };
    k.draw(app.stage.querySelector('.cv-live').getContext('2d'), it, { zoom: 1 });
    const big = k.transform(it, scaling(2), { size: true }); near(big.size, brush === 'wire' ? 12 : 24); eq(k.transform(it, scaling(2), { size: false }).size, 12);
    near(big.unit / it.unit, 2);
    const moved = k.transform(it, translation(10, 5)), fresh = { ...moved };
    const a = k.outline(moved), b = k.outline(fresh); eq(a.length, b.length); near(a.at(-1)[0], b.at(-1)[0], 0.01); near(a[9][1], b[9][1], 0.01);
    const turned = k.transform(it, rotation(0.7, 100, 300)); assert(containsRect(inflate(k.bounds(turned), 1), { ...k.bounds(turned) }));
    assert(k.hit(it, 100, 300, 2)); assert(!k.hit(it, 100, 500, 2)); assert(k.keyPoints(it).length >= 3);
  }
  app.destroy();
});
test('deformar añade puntos donde hacen falta', async () => {
  const app = await mount(['ink']), it = app.features.ink.make({ brush: 'fixed', smoothing: 0, points: points([[0, 0], [400, 0]]) });
  const bent = app.kinds.warp(it, (x, y) => [x, y + 50 * Math.sin((x / 400) * Math.PI)]); assert(bent.points.length > 60);
  eq(app.kinds.warp(it, (x, y) => [x + 5, y]).points.length, 12); app.destroy();
});
test('centerline y halfWidth describen lo dibujado', async () => {
  const app = await mount(['ink']), ink = app.features.ink, it = ink.make({ brush: 'dynamic', size: 20, smoothing: 0.5, points: points(wave(80), 0.5) });
  const line = ink.centerline(it), a = app.kinds.outline(it), b = app.kinds.outline({ ...it, points: line, smoothing: 0 });
  near(line[0], a[0][0], 0.01); near(a.at(-1)[1], b.at(-1)[1], 0.01); near(ink.halfWidth(it, 10), press(0.5) ** 1.15 * 10, 0.01); app.destroy();
});
test('un trazo cortado conserva la punta que no se tocó', async () => {
  const app = await mount(['ink']), ink = app.features.ink, it = ink.make({ brush: 'pen', size: 12, smoothing: 0.35, points: points(wave(80, 20)) });
  const whole = trace(it.points, 0.35, 'pen', 12).V, line = ink.centerline(it), half = line.slice(Math.floor(line.length / 12) * 6), V = trace(half, 0, 'pen', 12).V;
  near(V.r.at(-1), whole.r.at(-1), 0.3); assert(V.r.at(-1) < 0.75 * V.r[0], 'pierde la punta'); near(V.r[0], Math.max(...V.r), 0.6, 'el corte queda entero'); app.destroy();
});
test('SVG válido para todos los pinceles', async () => {
  const app = await mount(['ink']);
  for (const brush of IDS) {
    const it = { ...app.features.ink.make({ brush, color: '#123456', points: points(wave(50)) }), id: 'z' }, s = app.kinds.svg(it, {});
    const d = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${s}</svg>`, 'image/svg+xml');
    assert(!d.querySelector('parsererror') && !/NaN|undefined|Infinity/.test(s), `${brush}: ${s.slice(0, 200)}`);
    if (['fixed', 'wire', 'mask-hard'].includes(brush)) assert(/fill="none" stroke="/.test(s));
    if (brush.startsWith('mask')) assert(s.includes('#ffffff'));
  }
  app.destroy();
});
test('un trazo larguísimo se mantiene fluido', async () => {
  const native = window.requestAnimationFrame, app = await mount(['ink']), slow = [];
  let spent = 0;
  window.requestAnimationFrame = (fn) => native((t) => { const a = performance.now(); fn(t); spent += performance.now() - a; });
  try {
    for (const [brush, smoothing] of [['pen', 0.35], ['pencil-soft', 0.2], ['airbrush', 0.3], ['fixed', 0.55], ['pen', 0.65], ['fixed', 0.8], ['pen', 0.95]]) {
      use(app, { brush, smoothing, size: 8 });
      const at = (i) => [400 + Math.cos(i / 25) * (40 + i / 14), 300 + Math.sin(i / 25) * (30 + i / 20)], r = app.stage.getBoundingClientRect();
      await drag(app, Array.from({ length: 3000 }, (_, i) => at(i)), { up: false });
      await app.scene.settled(); spent = 0;
      for (let i = 0; i < 20; i++) {
        const [x, y] = at(3000 + i), a = performance.now();
        app.stage.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'pen', buttons: 1, pressure: 0.5, clientX: r.left + x, clientY: r.top + y }));
        spent += performance.now() - a; await app.scene.settled();
      }
      slow.push(`${brush} ${smoothing}: ${(spent / 20).toFixed(1)} ms`); assert(spent / 20 < 25, slow.join(' · ')); app.input.cancel();
    }
  } finally { window.requestAnimationFrame = native; }
  console.error('tiempo de CPU por cuadro', slow.join(' · ')); app.destroy();
});
