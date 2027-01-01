import { test, assert, eq, near, mount, drag, wait } from '../../tests/harness.js';
import { strokePoints, STRIDE } from '../../core/geom.js';
import { createGuide, pathOf, handles, dragHandle, setLock, readings, setReading, corners, arcCircle, TYPES } from './model.js';
import { createFollower } from './path.js';
import { classify, recognize } from './recognize.js';

const DEG = 180 / Math.PI;
function random(seed) { let s = seed * 7919 + 13; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
/** Recorre vértices a paso corto, redondeando las esquinas como una mano. */
function walk(v, n = 240, round = 0.02) {
  const cum = [0]; for (let i = 1; i < v.length; i++) cum.push(cum[i - 1] + Math.hypot(v[i][0] - v[i - 1][0], v[i][1] - v[i - 1][1]));
  const L = cum[cum.length - 1], at = (s) => { let i = 1; while (i < v.length - 1 && cum[i] < s) i++; return lerp(v[i - 1], v[i], (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)); };
  return Array.from({ length: n + 1 }, (_, i) => { const s = (L * i) / n, a = at(Math.max(0, s - round * L / 2)), b = at(Math.min(L, s + round * L / 2)), c = at(s); return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]; });
}
/** Temblor fino más una deriva lenta, relativo al tamaño de la forma (≈ 1). */
function hand(pairs, seed, amount = 0.006) {
  const r = random(seed), p = [r() * 6, r() * 6, r() * 6, r() * 6], f = [2 + r() * 3, 2 + r() * 3];
  return pairs.map(([x, y], i) => { const u = i / pairs.length; return [x + amount * (1.6 * Math.sin(p[0] + f[0] * 6.28 * u) + (r() - 0.5)), y + amount * (1.6 * Math.sin(p[1] + f[1] * 6.28 * u) + (r() - 0.5))]; });
}
const place = (pairs, { size = 200, rot = 0, flip = false } = {}) => {
  const out = pairs.map(([x, y]) => [400 + size * (x * Math.cos(rot) - y * Math.sin(rot)), 300 + size * (x * Math.sin(rot) + y * Math.cos(rot))]);
  return flip ? out.reverse() : out;
};
const ngon = (n, a0 = 0) => Array.from({ length: n + 1 }, (_, i) => [0.5 * Math.cos(a0 + (i * 2 * Math.PI) / n), 0.5 * Math.sin(a0 + (i * 2 * Math.PI) / n)]);
const oval = (rx, ry, turn = 1, n = 200) => Array.from({ length: n + 1 }, (_, i) => { const t = (i / n) * turn * 2 * Math.PI; return [rx * Math.cos(t), ry * Math.sin(t)]; });
const SHAPES = {
  line: [walk([[-0.5, 0], [0.5, 0]])],
  curve: [oval(0.5, 0.5, 0.3), oval(0.5, 0.5, 0.2), oval(0.6, 0.35, 0.25)],
  arrow: [walk([[-0.5, 0], [0.5, 0], [0.3, -0.16], [0.5, 0], [0.31, 0.17]], 260, 0.01), walk([[-0.5, 0], [0.5, 0], [0.32, -0.15], [0.33, 0.15]], 260, 0.01), walk([[-0.5, 0], [0.5, 0], [0.3, -0.16], [0.3, 0.16], [0.5, 0.01]], 260, 0.01)],
  triangle: [walk([...ngon(3, 0.3)]), walk([[-0.5, 0.3], [0.5, 0.3], [-0.5, -0.4], [-0.5, 0.3]])],
  square: [walk([[-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4], [-0.4, -0.4]]), walk([[-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4], [-0.4, -0.3]])],
  rect: [walk([[-0.5, -0.25], [0.5, -0.25], [0.5, 0.25], [-0.5, 0.25], [-0.5, -0.25]]), walk([[-0.5, -0.1], [0.5, -0.1], [0.5, 0.1], [-0.5, 0.1], [-0.5, -0.1]]), walk([[0, -0.3], [0.5, -0.3], [0.5, 0.3], [-0.5, 0.3], [-0.5, -0.3], [0, -0.3]])],
  circle: [oval(0.5, 0.5), oval(0.5, 0.5, 1.08), oval(0.5, 0.5, 0.96)],
  ellipse: [oval(0.5, 0.3), oval(0.5, 0.18), oval(0.5, 0.35, 1.06)],
  polygon: [walk(ngon(5)), walk(ngon(6)), walk([[-0.5, 0.3], [0.5, 0.3], [0.25, -0.3], [-0.25, -0.3], [-0.5, 0.3]])],
};
const arc = (x, y, r, a, b, n = 30) => Array.from({ length: n + 1 }, (_, i) => { const t = (a + ((b - a) * i) / n) / DEG; return [x + r * Math.cos(t), y + r * Math.sin(t)]; });
const LETTERS = {
  a: [...arc(0, 0, 0.3, -40, -380), [0.3, 0.1], [0.32, 0.28], [0.45, 0.3]], e: [[-0.28, 0.02], [0.28, 0], ...arc(0, 0, 0.3, 0, -310)],
  S: [...arc(0, -0.25, 0.25, -30, -270), ...arc(0, 0.25, 0.25, -90, 150)], M: [[-0.4, 0.5], [-0.35, -0.5], [0, 0.2], [0.35, -0.5], [0.4, 0.5]],
  W: [[-0.5, -0.4], [-0.25, 0.4], [0, -0.2], [0.25, 0.4], [0.5, -0.4]], L: [[0, -0.5], [0, 0.5], [0.5, 0.5]], V: [[-0.3, -0.5], [0, 0.5], [0.3, -0.5]],
  Z: [[-0.3, -0.4], [0.3, -0.4], [-0.3, 0.4], [0.3, 0.4]], N: [[-0.3, 0.5], [-0.3, -0.5], [0.3, 0.5], [0.3, -0.5]], U: [[-0.25, -0.5], [-0.25, 0.2], ...arc(0, 0.2, 0.25, 180, 0), [0.25, -0.5]],
  P: [[-0.2, 0.5], [-0.2, -0.5], ...arc(0, -0.25, 0.25, -90, 90), [-0.2, 0]], 2: [...arc(0, -0.25, 0.25, 190, 390), [-0.25, 0.5], [0.3, 0.5]],
  3: [...arc(0, -0.25, 0.25, 200, 440), ...arc(0, 0.25, 0.25, -80, 160)], 6: [[0.2, -0.5], [-0.2, 0], ...arc(0, 0.25, 0.25, 190, -170)], 8: [...arc(0, -0.2, 0.2, 90, 450), ...arc(0, 0.22, 0.22, -90, -450)],
  9: [...arc(0, -0.25, 0.22, 0, -360), [0.22, 0], [0.18, 0.5]], g: [...arc(0, -0.2, 0.25, 0, -360), [0.25, 0.3], ...arc(0, 0.3, 0.25, 0, 150)], h: [[-0.2, -0.6], [-0.2, 0.4], [-0.2, 0.1], ...arc(0, 0.1, 0.2, 180, 360), [0.2, 0.4]],
  7: [[-0.25, -0.5], [0.25, -0.5], [-0.05, 0.5]], 1: [[-0.2, -0.25], [0, -0.5], [0, 0.5]], 4: [[0.05, -0.5], [-0.3, 0.15], [0.3, 0.15], [0.1, -0.1], [0.1, 0.5]],
};
const cursive = (n) => Array.from({ length: 300 }, (_, i) => { const t = (i / 300) * n * 2 * Math.PI; return [t * 0.045 - 0.11 * Math.sin(t) - 0.5, 0.16 * Math.cos(t) * (1 + 0.4 * Math.sin(t * 0.37))]; });
const spiral = (turns) => Array.from({ length: 300 }, (_, i) => { const u = i / 300, t = u * turns * 2 * Math.PI, r = 0.5 * (1 - 0.8 * u); return [r * Math.cos(t), r * Math.sin(t)]; });
const zigzag = (n) => walk(Array.from({ length: n }, (_, i) => [-0.5 + i / n, i % 2 ? 0.25 : -0.25]), 300, 0.005);

for (const [type, variants] of Object.entries(SHAPES)) {
  test(`reconoce: ${type}`, () => {
    const fails = []; let total = 0;
    variants.forEach((base, v) => {
      for (const size of [48, 120, 400, 1500]) for (const rot of [0, 0.4, 1.3, 2.7, 4.1]) for (const flip of [false, true]) for (const seed of [1, 2, 3]) {
        total++;
        const got = classify(place(hand(base, seed + v * 10 + Math.round(rot * 10)), { size, rot, flip }))?.type ?? 'nada';
        if (got !== type) fails.push(`${v}/${size}/${rot}/${flip ? 'r' : 'd'}/${seed}:${got}`);
      }
    });
    assert(fails.length <= total * 0.02, `${fails.length} de ${total}: ${fails.slice(0, 24).join(' ')}`);
  });
}
test('no toca garabatos, espirales, letras ni palabras', () => {
  const fails = [], cases = { ...Object.fromEntries(Object.entries(LETTERS).map(([k, v]) => [k, walk(v, 200, 0.03)])), cursiva3: cursive(3), cursiva6: cursive(6), espiral2: spiral(2), espiral3: spiral(3), espiral15: spiral(1.5), zigzag4: zigzag(5), zigzag9: zigzag(9), tachón: walk([[-0.5, 0], [0.5, 0.02], [-0.5, 0.04], [0.5, 0.05]]), ocho: Array.from({ length: 200 }, (_, i) => [0.5 * Math.sin(i / 31.8), 0.25 * Math.sin(i / 15.9)]), serpiente: Array.from({ length: 200 }, (_, i) => [i / 200 - 0.5, 0.08 * Math.sin(i / 16)]) };
  for (let s = 0; s < 40; s++) { const r = random(s + 50); cases[`garabato${s}`] = walk(Array.from({ length: 7 + (s % 9) }, () => [r() - 0.5, r() - 0.5]), 300, 0.05); }
  for (const [name, base] of Object.entries(cases)) for (const size of [40, 200, 900]) for (const rot of [0, 0.15, -0.2]) for (const flip of [false, true]) for (const seed of [1, 2]) {
    const got = classify(place(hand(base, seed, 0.005), { size, rot, flip }));
    if (got) fails.push(`${name}/${size}/${rot}/${flip}:${got.type}`);
  }
  eq(fails.length, 0, [...new Set(fails)].slice(0, 30).join(' '));
});
test('la forma limpia conserva la presión media, el tamaño y el sitio', () => {
  const raw = strokePoints(place(hand(SHAPES.circle[0], 4), { size: 300 }), 0.5).map((v, i) => (i % STRIDE === 2 ? (i % 12 === 2 ? 0.3 : 0.7) : v));
  const r = recognize(raw); eq(r.type, 'circle');
  for (let i = 0; i < r.points.length; i += STRIDE) { near(r.points[i + 2], 0.5, 0.01); near(Math.hypot(r.points[i] - 400, r.points[i + 1] - 300), 150, 6); }
  near(r.points[0], r.points[r.points.length - STRIDE], 1e-6);
  const rect = recognize(strokePoints(place(hand(SHAPES.rect[0], 2), { size: 300, rot: 0.03 }))).points; eq(rect.length, 5 * STRIDE); near(rect[1], rect[STRIDE + 1], 0.001, 'a nivel');
});
test('ajustar sin levantar: la recta sigue al lápiz y el círculo crece desde su centro', () => {
  const l = recognize(strokePoints(place(SHAPES.line[0]))), e = l.points.length - STRIDE, p = l.adjust(500, 380);
  near(p[0], 300, 1); near(p[e], 500, 2); near(p[e + 1], 380, 2); eq(l.adjust(501, 301), l.points);
  const c = recognize(strokePoints(place(SHAPES.circle[0]))).adjust(600, 300); near(Math.hypot(c[0] - 400, c[1] - 300), 200, 2);
});

test('cada guía: las asas dejan el punto donde se sueltan y no tapan la guía', () => {
  for (const [type] of TYPES) for (const lock of [false, true]) for (const rot of [0, 0.7]) {
    const g = setLock(createGuide(type, 400, 300, 200, rot), lock), path = pathOf(g);
    for (const k of handles(g, 1)) {
      if (type !== 'angle' && !(type === 'line' && !lock)) assert(path.project(k.x, k.y).d > 24, `${type} ${k.id} tapa`);
      if (k.kind !== 'size') continue;
      const same = dragHandle(g, k.id, k.at), at = handles(same, 1).find((q) => q.id === k.id).at;
      near(at[0], k.at[0], 0.01, `${type} ${k.id} x`); near(at[1], k.at[1], 0.01, `${type} ${k.id} y`);
      const free = dragHandle(g, k.id, [k.at[0] + 31, k.at[1] + 17]), q = handles(free, 1).find((h) => h.id === k.id).at;
      if (!lock && ['line', 'rect', 'polygon'].includes(type)) { near(q[0], k.at[0] + 31, 0.01, `${type} ${k.id}`); near(q[1], k.at[1] + 17, 0.01, `${type} ${k.id}`); }
    }
  }
});
test('restricciones', () => {
  const make = (t) => setLock(createGuide(t, 0, 0, 100), true);
  near(Math.abs(arcCircle(make('arc')).sweep), Math.PI, 1e-9); near(Math.abs(make('angle').open), Math.PI / 2, 1e-9);
  const e = dragHandle(make('ellipse'), 'right', [90, 5]); eq(e.rx, e.ry); const r = dragHandle(make('rect'), 'c2', [200, 90]); near(r.w, r.h);
  const line = createGuide('line', 0, 0, 100); near(pathOf(line).project(500, 3).x, 500); near(pathOf(setLock(line, true)).project(500, 3).x, 70);
  eq(corners(make('polygon')).length, 6);
});
test('medidas escritas', () => {
  for (const [type] of TYPES) for (const lock of [false, true]) {
    const g = setLock(createGuide(type, 0, 0, 100), lock);
    for (const r of readings(g)) { const v = r.kind === 'count' ? 5 : r.kind === 'angle' ? 33 : 77, after = readings(setReading(g, r.id, v)).find((q) => q.id === r.id); near(after.value, v, 1e-6, `${type} ${r.id}`); }
  }
});
const follow = (g, pairs, px = 1) => { const f = createFollower(pathOf(g), px), pts = strokePoints(pairs.map(([x, y]) => f.move(x, y))); pairs.forEach((_, i) => { pts[i * STRIDE + 2] = 0.2 + (0.6 * i) / pairs.length; }); return f.finish(pts); };
test('los trazos siguen la guía exactamente', () => {
  const e = createGuide('ellipse', 400, 300, 200, 0.4), ring = oval(0.72, 0.43, 0.985, 60).map(([x, y]) => [400 + 200 * (x * Math.cos(0.4) - y * Math.sin(0.4)), 300 + 200 * (x * Math.sin(0.4) + y * Math.cos(0.4))]);
  const out = follow(e, ring), path = pathOf(e);
  for (let i = 0; i < out.length; i += STRIDE) near(path.project(out[i], out[i + 1]).d, 0, 1e-3);
  near(out[0], out[out.length - STRIDE], 0.01, 'cierra'); assert(out[2] < 0.25 && out[out.length - 4] > 0.7, 'presión');
  const r = createGuide('rect', 400, 300, 200), [a, b, c] = corners(r), v = follow(r, [[a[0] + 50, a[1] + 4], [b[0] - 12, b[1] - 5], [b[0] + 6, b[1] + 10], [c[0] + 3, c[1] - 30]]);
  assert([0, 1, 2, 3, 4].some((i) => v[i * STRIDE] === b[0] && v[i * STRIDE + 1] === b[1]), 'pasa por la esquina');
  const s = follow(setLock(createGuide('line', 400, 300, 200), true), [[400, 303], [900, 290]]); near(s[s.length - STRIDE], 540); near(s[s.length - STRIDE + 1], 300);
  const ang = createGuide('angle', 400, 300, 200), w = follow(ang, Array.from({ length: 40 }, (_, i) => [ang.x + 150 - i * 3, ang.y - 4])); near(w[w.length - STRIDE + 1], ang.y, 1e-6, 'no salta al otro lado');
});

const fake = (x, y, type = 'pen') => ({ x, y, sx: x, sy: y, pressure: 0.5, pointerType: type });
test('en la aplicación: mostrar, arrastrar, restringir con doble toque y recordar', async () => {
  const app = await mount(['guides']), G = app.features.guides; eq(G.active(), null); eq(G.captures(400, 300), false);
  G.show('line'); let g = G.active(); eq([g.x, g.y], [400, 300]);
  const end = () => handles(G.active(), 1).find((k) => k.id === 'b');
  let k = end(); await drag(app, [[k.x, k.y], [k.x + 20, k.y - 20], [650, 200]]);
  const q = end(); near(q.x, 650, 1); near(q.y, 200, 1); near(corners(G.active())[0][0], 400 - g.len / 2, 0.01);
  k = handles(G.active(), 1).find((h) => h.kind === 'move'); await drag(app, [[k.x, k.y]]); await drag(app, [[k.x, k.y]]); eq(G.active().lock, true);
  await drag(app, [[k.x, k.y], [k.x - 30, k.y + 40]]); eq(G.active().lock, true); g = G.active();
  eq(app.prefs.get('guide').shapes.line, g); app.events.emit('tool:change', 'x'); eq(G.active(), g);
  app.commands.run('guides.toggle'); eq(G.active(), null); app.commands.run('guides.toggle'); eq(G.active(), g); app.destroy();
});
test('filtro de trazo: cerca sigue, lejos queda libre', async () => {
  const app = await mount(['guides']); app.features.guides.show('line');
  const filter = (x, y) => app.hooks.strokeFilters.map((f) => f({ start: fake(x, y) })).find(Boolean);
  eq(filter(400, 340), undefined); const f = filter(400, 318); near(f.point({ ...fake(450, 320), pressure: 0.8 }).y, 300); eq(f.point({ ...fake(460, 320), pressure: 0.8 }).pressure, 0.8);
  app.view.set({ zoom: 4 }); eq(filter(400, 318), undefined); app.destroy();
});
test('mantener: respeta la preferencia y no repite lo que sigue la guía', async () => {
  const app = await mount(['guides']), hold = (p) => app.hooks.holdShapes[0](p, {}), pts = strokePoints(place(SHAPES.square[0]));
  eq(hold(pts).type, 'square'); app.prefs.set('shapeHold', false); eq(hold(pts), null); app.prefs.set('shapeHold', true);
  app.features.guides.show('line'); eq(hold(strokePoints(walk([[300, 300], [480, 300]]))), null); app.destroy();
});
test('medidas escritas en la barra y filas en Precisión', async () => {
  const app = await mount(['grid', 'guides', 'measure']); app.features.guides.show('line');
  const bar = app.root.querySelector('.guides-bar'); bar.querySelector('.guides-value').click();
  const input = bar.querySelector('input'); input.value = '10 cm'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  near(app.features.guides.active().len, 377.95, 0.1); eq(bar.querySelector('.guides-value span').textContent, '10 cm');
  const row = app.root.querySelector('[data-row=guides]'); assert(row.classList.contains('on')); row.querySelector('.icon-btn').click();
  row.querySelector('[title=Elipse]').click(); eq(app.features.guides.active().type, 'ellipse'); eq(row.querySelector('[aria-checked=true]').title, 'Elipse'); app.destroy();
});
test('con ink: el trazo guardado queda sobre la guía', async () => {
  const app = await mount(['ink', 'grid', 'guides']); if (!app.features.ink?.make) { app.destroy(); return; }
  app.style.select(0); app.features.guides.show('ellipse'); const g = app.features.guides.active(), path = pathOf(g);
  await drag(app, Array.from({ length: 30 }, (_, i) => { const t = 0.5 + i / 12; return [g.x + (g.rx + 6) * Math.cos(t), g.y + (g.ry + 5) * Math.sin(t), 0.4]; }));
  await wait(50); const it = app.doc.all().find((s) => s.type === 'stroke'); assert(it, 'sin trazo');
  for (let i = 0; i < it.points.length; i += STRIDE) near(path.project(it.points[i], it.points[i + 1]).d, 0, 0.05);
  eq(it.smoothing, 0); app.destroy();
});
test('con ink: esquinas vivas en el rectángulo y forma limpia al mantener', async () => {
  const app = await mount(['ink', 'guides']); if (!app.features.ink?.make) { app.destroy(); return; }
  app.style.select(0); app.features.guides.show('rect'); const c = corners(app.features.guides.active()), out = (p, d) => [p[0] + Math.sign(p[0] - 400) * d, p[1] + Math.sign(p[1] - 300) * d];
  await drag(app, walk([...c, c[0]].map((p) => out(p, 5)), 160, 0.02)); await wait(50);
  let it = [...app.doc.all()][0]; eq(it.points.length / STRIDE >= 5, true);
  for (const [x, y] of c) assert(Array.from({ length: it.points.length / STRIDE }, (_, i) => i * STRIDE).some((i) => Math.hypot(it.points[i] - x, it.points[i + 1] - y) < 0.2), `falta la esquina ${x},${y}`);
  for (let i = 0; i < it.points.length; i += STRIDE) near(pathOf(app.features.guides.active()).project(it.points[i], it.points[i + 1]).d, 0, 0.05);
  app.features.guides.hide(); app.doc.undo();
  await drag(app, place(hand(SHAPES.square[0], 5), { size: 260 }), { pause: 750 }); await wait(50);
  it = [...app.doc.all()][0]; eq(it.points.length, 5 * STRIDE); eq(it.smoothing, 0); app.doc.undo();
  await drag(app, place(hand(walk(LETTERS.M), 5), { size: 260 }), { pause: 750 }); await wait(50);
  assert([...app.doc.all()][0].points.length > 12 * STRIDE, 'la M no se toca'); app.destroy();
});
