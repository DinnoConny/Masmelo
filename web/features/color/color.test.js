import { test, assert, eq, near, mount, drag, pixel, wait } from '../../tests/harness.js';
import { hexToHsl, hslToHex, parseColor, oklchToHex, hexToOklch, hexToRgb, colorName, labelInk } from './convert.js';
import { chartSheet } from './color-wheel.js';
import { FIRST, buildChart, renderChart, cellAt, centreOf, findColor, nearest, neighbour, outer } from './chart.js';
import { unitFor, optionsRadius, visible, cornerFor, flingSpeed, glide, turnBetween } from './place.js';
import * as P from './palettes.js';

const square = { draw(ctx, it) { ctx.globalAlpha = it.opacity; ctx.fillStyle = it.color; ctx.fillRect(it.x, it.y, 80, 80); }, bounds: (it) => ({ x: it.x, y: it.y, w: 80, h: 80 }), transform: (it) => it, hit: () => true };
async function withSquare(item = {}) {
  const app = await mount(['color']);
  app.kinds.register('stroke', square);
  app.tools.register({ id: 'brush' }); app.tools.register({ id: 'select' }); app.style.sync();
  app.doc.commit('a', (tx) => tx.put({ type: 'stroke', x: 100, y: 100, color: '#3366cc', opacity: 0.5, brush: 'marker', size: 17, smoothing: 0.6, ...item }));
  await app.scene.settled();
  return app;
}
const fire = (el, type, x = 0, y = 0, extra = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 5, pointerType: 'touch', button: type === 'pointermove' ? -1 : 0, clientX: x, clientY: y, ...extra }));
const $ = (app, sel) => app.root.querySelector(sel), mid = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
const tap = (el, at = mid(el), extra) => { fire(el, 'pointerdown', ...at, extra); fire(el, 'pointerup', ...at, extra); };
const turnOf = (app) => +/rotate\((-?[\d.e-]+)rad/.exec($(app, '.cw-turner').style.transform)[1];
const AT = { x: 130, y: 160, inner: 100 }, cells = buildChart(), code = (c) => cells.find((x) => x.code === c);
/** Punto de pantalla de una celda con la carta abierta alrededor de `at`. */
const spot = (app, cell, at = AT) => { const { r, a } = centreOf(cell), d = r * unitFor(at.inner, innerWidth, innerHeight), t = a + turnOf(app); return [at.x + d * Math.cos(t), at.y + d * Math.sin(t)]; };
const around = (r, at = AT) => (a) => [at.x + r * Math.cos(a), at.y + r * Math.sin(a)];
const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

test('HSL va y vuelve, y el hexadecimal se lee con o sin almohadilla', () => {
  for (const c of ['#000000', '#ffffff', '#e07a5f', '#3d405b', '#81b29a', '#00ff7f']) eq(hslToHex(...hexToHsl(c)), c);
  eq([parseColor('ABC'), parseColor(' #E07a5f '), parseColor('rgb(1, 2, 300)'), parseColor('hola')], ['#aabbcc', '#e07a5f', '#0102ff', null]);
  const [r, g, b] = hexToRgb(oklchToHex(0.7, 0, 0)); assert(Math.abs(r - g) < 2 && Math.abs(g - b) < 2, 'sin croma es gris');
});
test('OKLCH va y vuelve, y cada color tiene un nombre', () => {
  for (const c of ['#e07a5f', '#3d405b', '#81b29a']) { const [L, C, H] = hexToOklch(c); eq(hexToRgb(oklchToHex(L, C, H)).map((v, i) => Math.abs(v - hexToRgb(c)[i]) <= 1), [true, true, true]); }
  eq(['#ffffff', '#000000', '#808080', '#d21f2b', '#6b4a2f', '#1f5fd0', '#bfe8c4'].map(colorName), ['blanco', 'negro', 'gris', 'rojo', 'marrón oscuro', 'azul', 'verde claro']);
});
test('la carta: más de 300 celdas distintas, con negro, blanco y grises, y columnas de largos variados', () => {
  assert(cells.length >= 300 && cells.length <= 360, `${cells.length} celdas`);
  eq([new Set(cells.map((c) => c.hex)).size, new Set(cells.map((c) => c.code)).size], [cells.length, cells.length]);
  eq([code('Negro').hex, code('Blanco').hex], ['#000000', '#ffffff']); eq(cells.filter((c) => c.group === 'grey').length, 44);
  const columns = Map.groupBy(cells.filter((c) => c.group === 'column'), (c) => c.a0), lengths = [...columns.values()].map((c) => c.length);
  assert(columns.size >= 50 && new Set(lengths).size >= 5, `largos ${lengths}`); assert(lengths.slice(1).filter((n, i) => n !== lengths[i]).length > columns.size / 2, 'borde irregular');
  for (const col of columns.values()) col.forEach((c, i) => { if (i) { near(c.r0, col[i - 1].r1, 1e-9, 'se tocan'); assert(hexToOklch(c.hex)[0] > hexToOklch(col[i - 1].hex)[0], `${c.code} más claro hacia fuera`); } });
});
test('la carta encuentra la celda bajo el lápiz, la más parecida y la vecina', () => {
  for (const turn of [0, 1.3, -4]) for (const c of cells) { const { r, a } = centreOf(c); eq(cellAt(cells, Math.cos(a + turn) * r, Math.sin(a + turn) * r, turn)?.code, c.code); }
  eq([cellAt(cells, 1.5, 0), cellAt(cells, outer(cells) + 0.1, 0)], [null, null]); eq(findColor(cells, '#ffffff').code, 'Blanco');
  eq(nearest(cells, '#010101').code, 'Negro');
  const c = code('Az15'); eq(neighbour(cells, c, 0, 1).code, 'Az14'); eq(neighbour(cells, c, 0, -1).code, 'Az16'); eq(neighbour(cells, neighbour(cells, c, 1, 0), -1, 0).code, 'Az15');
  for (const dir of [1, -1]) { let at = code('Ne1'); const seen = new Set(); while (!seen.has(at)) { seen.add(at); at = neighbour(cells, at, dir, 0); } eq(seen.size, cells.filter((x) => x.group === 'vivid').length, 'da la vuelta entera'); }
});
test('las marcas contrastan y cada muestra conserva su color sin rótulos', () => {
  for (const c of cells) {
    const [r, g, b] = hexToRgb(c.hex).map((v) => v <= 10 ? v / (255 * 12.92) : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
    assert((labelInk(c.hex) === '#fff' ? 1.05 / l : l / 0.05) >= 4.5, c.code);
  }
  for (const dpr of [1, 2]) {
    const unit = 84, { canvas, R } = renderChart(cells, unit, dpr);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    for (const c of cells) {
      const { r, a } = centreOf(c);
      const x = Math.floor((R + unit * r * Math.cos(a)) * dpr), y = Math.floor((R + unit * r * Math.sin(a)) * dpr);
      const pixels = ctx.getImageData(x - 5, y - 5, 10, 10).data, rgb = [...hexToRgb(c.hex), 255];
      assert(pixels.every((v, i) => v === rgb[i % 4]), c.code);
    }
  }
});
test('el borde se intensifica al acercarse al papel y solo ocupa el píxel interior', () => {
  for (const dpr of [1, 2]) {
    function sample(hex, paper) {
      const cell = { a0: -0.1, a1: 0.1, r0: 1, r1: 1.8, hex };
      const { canvas, R } = renderChart([cell], 100, dpr, paper);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const at = (x) => [...ctx.getImageData((R + x) * dpr, R * dpr, 1, 1).data];
      const rgb = hexToRgb(hex);
      eq(at(140), [...rgb, 255]); eq(at(177), [...rgb, 255]); eq(at(180)[3], 0);
      return at(178)[0] - rgb[0];
    }
    const light = sample('#ffffff', '#ffffff'), pale = sample('#eeeeee', '#ffffff');
    assert(light < pale && pale < 0);
    const dark = sample('#000000', '#101010'), dim = sample('#222222', '#101010');
    assert(dark > dim && dim > 0);
    eq(sample('#ffffff', '#101010'), 0); eq(sample('#000000', '#ffffff'), 0);
    eq(sample('#114947', '#fbfaf7'), 0);
  }
});
test('la carta reutiliza su imagen solo si el fondo coincide', () => {
  const first = chartSheet(84, '#fbfaf7');
  assert(first === chartSheet(84, '#fbfaf7'));
  const next = chartSheet(84, '#101010');
  assert(next.canvas !== first.canvas && next === chartSheet(84, '#101010'));
});
test('colocación: todo en múltiplos de la rueda, opciones a la vista y esquina libre', () => {
  eq([unitFor(116, 1000, 1600), unitFor(116, 400, 800), unitFor(300, 2000, 2000), unitFor(0, 1280, 800)], [116, 84, 150, 108]);
  for (const [w, ht] of [[1000, 1600], [1280, 800], [400, 800]]) for (const [x, y] of [[130, 188], [w - 130, 188], [130, ht - 130], [w - 130, ht - 130]]) {
    const inner = 116, u = unitFor(inner, w, ht), r = optionsRadius(u, inner); assert(r > inner + 50 && r + 34 < 2.62 * u, 'entre la rueda y el primer anillo');
    const [m, span] = visible({ x, y }, r, w, ht, 34, 1.8); assert(span * r > 4 * 44, `${w}×${ht} ${x},${y}: caben las cinco opciones`);
    for (const a of [m - span / 2, m, m + span / 2]) { const px = x + r * Math.cos(a), py = y + r * Math.sin(a); assert(px >= 30 && px <= w - 30 && py >= 30 && py <= ht - 30); }
  }
  const box = (x, y) => ({ left: x, right: x, top: y, bottom: y });
  eq(cornerFor(box(900, 700), 1000, 800), { x: 938, y: 738 }); const c = cornerFor(box(100, 100), 1000, 800, 56, { x: 130, y: 188, inner: 116 }); assert(c.x !== 62 || c.y !== 118, 'no tapa la rueda');
});
test('giro: el impulso sale de lo último movido y se frena solo', () => {
  const s = Array.from({ length: 10 }, (_, i) => ({ turn: i * 0.05, time: i * 10 }));
  near(flingSpeed(s, 92), 0.005, 1e-6); eq(flingSpeed(s, 200), 0, 'parado antes de soltar'); eq(flingSpeed([], 0), 0);
  let v = 0.005, sum = 0; for (let i = 0; i < 400; i++) { const [d, left] = glide(v, 16); sum += d; v = left; } assert(v < 1e-5); near(sum, 0.005 * 520, 0.01);
  near(turnBetween(3, -3), 2 * Math.PI - 6, 1e-9);
});
test('paletas: crear, borrar, ordenar y mover colores', () => {
  let l = P.defaultPalettes(); assert(l.every((p) => p.colors.length === 8 && p.colors.every((c) => parseColor(c) === c)));
  l = P.add(l, 'x', 'X', ['#111111', '#222222', '#333333'], 0); eq(l[0].colors.length, 8); eq(l[0].colors[3], null);
  l = P.moveColor(l, { id: 'x', i: 0 }, { id: 'x', i: 2 }); eq(l[0].colors.slice(0, 3), ['#222222', '#333333', '#111111']);
  const other = l[1].colors[0]; l = P.moveColor(l, { id: 'x', i: 0 }, { id: l[1].id, i: 0 }); eq([l[0].colors[0], l[1].colors[0]], [other, '#222222']);
  l = P.movePalette(l, 'x', 2); eq(l[2].id, 'x'); eq(P.rename(l, 'x', '  ')[2].name, 'X'); eq(P.remove(l, 'x').length, l.length - 1);
  eq(P.pushRecent(['#a', '#b'], '#b'), ['#b', '#a']);
});
test('cuentagotas: al levantar toma el color visible y vuelve a la herramienta', async () => {
  const app = await withSquare();
  app.commands.run('color.pick'); eq(app.tools.active.id, 'picker');
  const before = app.style.get().color;
  await drag(app, [[20, 20], [140, 140]], { up: false }); eq(app.style.get().color, before, 'no cambia antes de levantar');
  await drag(app, [[20, 20], [140, 140]]);
  eq(app.tools.active.id, 'brush'); const [r] = hexToRgb(app.style.get().color);
  near(r, 0x33 * 0.5 + 0.5 * hexToRgb(app.doc.settings.background)[0], 3);
  app.destroy();
});
test('cuentagotas con opacidad y con estilo completo', async () => {
  const app = await withSquare();
  app.prefs.set('picker.alpha', true); app.tools.activate('picker'); await drag(app, [[140, 140]]);
  near(app.style.get().opacity, 0.5, 0.02); near(hexToRgb(app.style.get().color)[2], 0xcc, 3);
  app.prefs.set('picker.style', true); app.tools.activate('picker'); await drag(app, [[140, 140]]);
  const s = app.style.get(); eq([s.brush, s.size, s.smoothing, s.color, s.opacity], ['marker', 17, 0.6, '#3366cc', 0.5]);
  app.destroy();
});
test('un cuentagotas puesto en una ranura colorea la última ranura de dibujo', async () => {
  const app = await withSquare({ opacity: 1 });
  app.style.setSlot(7, { tool: 'picker' }); app.style.select(3); app.style.select(7); eq(app.tools.active.id, 'picker');
  await drag(app, [[140, 140]]); eq([app.style.index, app.style.get().color, app.style.slots[7].tool], [3, '#3366cc', 'picker']);
  app.destroy();
});
test('pick() devuelve el color, y null si se cancela o se cambia de herramienta', async () => {
  const app = await withSquare({ opacity: 1 }); const before = app.style.get().color;
  let p = app.features.color.pick(); await drag(app, [[140, 140]]); eq(await p, '#3366cc'); eq(app.style.get().color, before); eq(app.tools.active.id, 'brush');
  p = app.features.color.pick(); app.tools.activate('select'); eq(await p, null); eq(app.tools.active.id, 'select');
  p = app.features.color.pick(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); eq(await p, null); eq(app.tools.active.id, 'select');
  app.destroy();
});
test('abre al momento alrededor del punto dado y se cierra tocando el dibujo, con Esc o con su orden', async () => {
  const app = await withSquare(), color = app.features.color; await wait(500);
  let events = []; for (const n of ['color:open', 'color:close']) app.events.on(n, () => events.push(n));
  const t = performance.now(); color.open(AT, { mode: 'chart' }); app.root.getBoundingClientRect(); const ms = performance.now() - t;
  assert(ms < 100, `${ms} ms`); assert(color.isOpen && app.root.classList.contains('color-open')); eq(events, ['color:open']);
  const wide = $(app, '.cw'); assert(wide.scrollWidth <= wide.clientWidth && wide.scrollHeight <= wide.clientHeight, `se desborda ${wide.scrollWidth} > ${wide.clientWidth}`);
  const r = $(app, '.cw-at').getBoundingClientRect(); near(r.left, 130, 0.5); near(r.top, 160, 0.5);
  for (const b of app.root.querySelectorAll('.cw-option')) { const [x, y] = mid(b), d = Math.hypot(x - 130, y - 160); assert(d > 130 && d < 2.62 * 100, `${b.title} a ${d}`); }
  const shut = (why) => { assert(!color.isOpen && !app.root.classList.contains('color-open'), why); };
  tap($(app, '.cw-surface'), [130 + 130, 160 + 10]); shut('hueco'); await wait(180); assert(!$(app, '.cw'));
  color.open(AT); fire($(app, '.cw-surface'), 'pointerdown', 790, 590); shut('fuera de la carta');
  color.open(AT); key(document.body, 'Escape'); shut('Esc'); eq(events.length, 6);
  app.commands.run('color.open'); assert(color.isOpen); app.commands.run('color.open'); shut('orden'); app.destroy();
});
test('señalar un tono amplía el código y el hexadecimal sin elegirlo ni impedir el giro', async () => {
  const app = await withSquare(), before = app.style.get().color;
  app.features.color.open(AT, { mode: 'chart' });
  const s = $(app, '.cw-surface'), hint = $(app, '.cw-hint'), c = code('Az15'), p = spot(app, c);
  fire(s, 'pointermove', ...p, { pointerType: 'mouse' });
  assert(!$(app, '.cw-codes') && app.root.querySelectorAll('.cw-chart canvas').length === 1);
  assert(!hint.hidden && hint.textContent.includes(c.code) && hint.textContent.includes(c.hex.toUpperCase()));
  fire(s, 'pointerleave'); assert(hint.hidden);
  fire(s, 'pointerdown', ...p); assert(!hint.hidden);
  fire(s, 'pointermove', p[0] + 30, p[1]); assert(hint.hidden);
  fire(s, 'pointerup', p[0] + 30, p[1]); eq(app.style.get().color, before);
  app.features.color.close(); app.destroy();
});
test('tocar elige aunque tiemble 8 px y no cierra; fallar entre anillos tampoco', async () => {
  const app = await withSquare(); app.features.color.open(AT, { mode: 'chart' }); const s = $(app, '.cw-surface');
  for (const pointerType of ['pen', 'touch', 'mouse']) {
    const c = code({ pen: 'Ro26', touch: 'Ve25', mouse: 'Gn4' }[pointerType]), p = spot(app, c), o = { pointerType };
    if (pointerType === 'touch') await wait(560);                       // pasado el rato en que la palma no cuenta
    fire(s, 'pointerdown', ...p, o); fire(s, 'pointermove', p[0] + 5, p[1] + 5, o); fire(s, 'pointerup', p[0] + 5, p[1] + 5, o); await wait(320);
    eq(app.style.get().color, c.hex, pointerType); assert(app.features.color.isOpen && $(app, '.cw-sign.now'));
  }
  tap(s, around(2.99 * unitFor(100, innerWidth, innerHeight))(0.4)); assert(app.features.color.isOpen, 'entre anillos');
  app.features.color.close(); eq(app.prefs.get('recentColors')[0], code('Gn4').hex); app.destroy();
});
test('el lápiz inclinado elige la muestra inicial aunque se desplace o se anuncie como dedo', async () => {
  const app = await withSquare(); app.features.color.open(AT, { mode: 'chart' });
  const s = $(app, '.cw-surface');
  for (const [id, pointerType, tiltX] of [['Ro26', 'pen', 42], ['Ve25', 'touch', 28], ['Gn4', 'touch', 0]]) {
    const c = code(id), [x, y] = spot(app, c);
    fire(s, 'pointermove', x, y, { pointerType: 'pen', tiltX: 35 });
    const o = { pointerType, tiltX, width: 3, height: 4 };
    fire(s, 'pointerdown', x, y, o);
    fire(s, 'pointermove', x + 15, y + 8, o);
    assert(!s.classList.contains('spinning'));
    fire(s, 'pointerup', x + 15, y + 8, o);
    await wait(320); eq(app.style.get().color, c.hex, id);
  }
  tap(s, [780, 590], { width: 55, height: 48 }); assert(app.features.color.isOpen);
  app.destroy();
});
test('carta: acepta la punta ancha tras el vuelo y la inclinación que llega al mover', async () => {
  const app = await withSquare(); app.features.color.open(AT, { mode: 'chart' });
  const s = $(app, '.cw-surface'), [x, y] = spot(app, code('Ve25'));
  fire(s, 'pointerdown', x, y);
  fire(s, 'pointermove', x + 13, y, { tiltY: 35 });
  fire(s, 'pointerup', x + 13, y);
  eq(app.style.get().color, code('Ve25').hex);
  await wait(320);
  const p = spot(app, code('Ro26'));
  fire(s, 'pointermove', ...p, { pointerType: 'pen', tiltX: 40 });
  tap(s, p, { width: 18, height: 9 });
  eq(app.style.get().color, code('Ro26').hex); app.destroy();
});
for (const pointerType of ['pen', 'touch']) test(`arrastrar gira 1:1 con ${pointerType}, sigue por impulso y no elige`, async () => {
  const app = await withSquare(), before = app.style.get().color, o = { pointerType }; app.features.color.open(AT, { mode: 'chart' }); await wait(260);
  const s = $(app, '.cw-surface'), on = around(300), t0 = turnOf(app);
  fire(s, 'pointerdown', ...on(0), o); fire(s, 'pointermove', ...on(0.1), o); for (const a of [0.3, 0.6, 0.8]) { await wait(16); fire(s, 'pointermove', ...on(a), o); }
  await wait(40); near(turnOf(app) - t0, 0.7, 0.02, 'sigue al contacto'); fire(s, 'pointermove', ...on(1), o); fire(s, 'pointerup', ...on(1), o);
  const t1 = turnOf(app); await wait(150); assert(turnOf(app) > t1 + 0.1, 'sigue girando'); tap(s, on(0), o); const t2 = turnOf(app); await wait(60); near(turnOf(app), t2, 1e-6, 'un toque la para');
  eq(app.style.get().color, before); assert(app.features.color.isOpen);
  app.features.color.close(); app.features.color.open(AT, { mode: 'chart' }); app.destroy();
});
test('el lápiz manda sobre el dedo y la palma no cierra', async () => {
  const app = await withSquare(); app.features.color.open(AT, { mode: 'chart' }); const s = $(app, '.cw-surface'), on = around(300), pen = { pointerType: 'pen', pointerId: 9 };
  fire(s, 'pointerdown', ...on(0)); fire(s, 'pointermove', ...on(0.2)); fire(s, 'pointerdown', ...spot(app, code('Ci14')), pen); fire(s, 'pointermove', ...on(0.9)); fire(s, 'pointerup', ...spot(app, code('Ci14')), pen);
  await wait(40); eq(app.style.get().color, code('Ci14').hex); fire(s, 'pointerdown', 790, 590); assert(app.features.color.isOpen);
  app.features.color.close(); app.destroy();
});
test('el color actual se ve al abrir, y las flechas pasan a la celda vecina', async () => {
  const app = await withSquare();
  for (const c of ['Mg25', 'Ol22', 'Vi25']) { app.style.set({ color: code(c).hex }); app.features.color.open(AT, { mode: 'chart' }); const [x, y] = spot(app, code(c)); assert(x > 0 && y > 0 && x < innerWidth && y < innerHeight, `${c} en ${x}, ${y}`); app.features.color.close(); await wait(180); }
  app.features.color.open(AT, { mode: 'chart' }); key($(app, '.cw-chart'), 'ArrowDown'); await wait(40); eq(app.style.get().color, code('Vi24').hex); assert(/Vi24/.test($(app, '.cw-chart').getAttribute('aria-label')));
  app.features.color.close(); app.destroy();
});
test('mantener pulsada una celda la guarda en la paleta favorita, y otra vez la quita', async () => {
  const app = await withSquare(); app.prefs.set('palettes', [{ id: 'a', name: 'A', colors: Array(8).fill(null) }]); const before = app.style.get().color;
  app.features.color.open(AT, { mode: 'chart' }); const s = $(app, '.cw-surface'), press = async () => { const p = spot(app, code('Tu24')); fire(s, 'pointerdown', ...p); await wait(540); fire(s, 'pointerup', ...p); };
  await press(); eq(app.features.color.palette().colors[0], code('Tu24').hex); assert($(app, '.cw-sign.kept')); eq(app.style.get().color, before);
  await press(); eq(app.features.color.palette().colors[0], null); app.features.color.close(); app.destroy();
});
test('con la rueda de herramientas: sigue a la vista, responde a los toques y la carta va con ella', async () => {
  const app = await mount(['ink', 'selection', 'color', 'wheel']), k = app.features.wheel; await wait(60); app.features.color.open(null, { mode: 'chart' }); await wait(260);
  const c = k.center(), top = document.elementFromPoint(c.x, c.y); assert(top?.closest('.wheel'), `en el centro está ${top?.className}`);
  assert(getComputedStyle($(app, '.wheel')).visibility === 'visible' && +getComputedStyle($(app, '.wheel')).opacity > 0.9);
  app.events.emit('wheel:move', { x: 300, y: 250, inner: c.inner }); near($(app, '.cw-at').getBoundingClientRect().left, 300, 0.5); assert(app.features.color.isOpen);
  app.features.color.close(); app.destroy();
});
test('lejos de la rueda se abre en una esquina con su punto de color', async () => {
  const app = await withSquare(), log = []; app.features.color.open({ x: 300, y: 100 }, { value: '#808080', mode: 'chart', onInput: (c) => log.push(c), onChange: (c) => log.push(c) });
  assert(!app.root.classList.contains('color-open')); const dot = $(app, '.cw-dot-own'), [x, y] = mid(dot); near(Math.min(x, innerWidth - x), 62, 1); near(Math.min(y - 56, innerHeight - y), 62, 1);
  const at = { x, y, inner: 0 }; tap($(app, '.cw-surface'), spot(app, code('Sa13'), at)); eq(log.at(-1), code('Sa13').hex);
  fire(dot, 'pointerdown', x, y); await wait(460); fire(dot, 'pointerup', x, y); eq(log.at(-1), '#808080', 'mantener vuelve al de antes'); assert(app.features.color.isOpen);
  tap(dot); assert(!app.features.color.isOpen); app.destroy();
});
test('arcos: arrastrar sin salto ni dar la vuelta, teclas y escribir el valor', async () => {
  const app = await withSquare(), log = [];
  app.features.color.open(AT, { value: '#808080', opacity: 1, mode: 'rgb', onInput: (c) => log.push(['i', c]), onChange: (c) => log.push(['c', c]) }); await wait(260);
  const s = $(app, '.cw-surface'), knobs = [...app.root.querySelectorAll('.cw-knob')], [x, y] = mid(knobs[0]), r = Math.hypot(x - 130, y - 160), a = Math.atan2(y - 160, x - 130), on = (d) => around(r)(a + d);
  near(r, 2.86 * unitFor(100, innerWidth, innerHeight), 1.5);
  fire(knobs[0], 'pointerdown', x + 6, y); fire(knobs[0], 'pointerup', x + 6, y); eq(log.at(-1)?.[1] ?? '#808080', '#808080', 'sin salto');
  fire(knobs[0], 'pointerdown', x, y); for (const d of [-0.1, -0.5, -1.2, -2.2, -2.9]) fire(s, 'pointermove', ...on(d)); await wait(40); eq(log.at(-1), ['i', '#ff8080']);
  fire(s, 'pointerup', ...on(-2.9)); eq(log.at(-1), ['c', '#ff8080']);
  key(knobs[1], 'ArrowRight'); eq(log.at(-1), ['c', '#ff8180']);
  app.root.querySelectorAll('.cw-label')[2].click(); const field = $(app, '.cw-type'); field.value = '10'; key(field, 'Enter'); eq(log.at(-1), ['c', '#ff810a']); assert(app.features.color.isOpen && !$(app, '.cw-type'));
  $(app, '[data-mode="hsl"]').click(); eq([...app.root.querySelectorAll('.cw-knob')].map((k) => k.getAttribute('aria-label')), ['Tono', 'Saturación', 'Luz']);
  const low = app.root.querySelectorAll('.cw-knob')[2]; key(low, 'Home'); eq(log.at(-1)[1], '#000000'); key(low, 'PageUp'); key(low, 'PageUp'); assert(hexToHsl(log.at(-1)[1])[1] > 0.9, 'pasar por el negro conserva tono y saturación');
  tap(s, [130 + 130, 160 + 10]); assert(!app.features.color.isOpen); app.destroy();
});
test('estrella: hexadecimal, recientes y opacidad solo fuera de la rueda', async () => {
  const app = await withSquare(), first = app.style.get().color; app.features.color.open(AT, { mode: 'chart' }); assert(!$(app, '.cw-card'), 'no está fija');
  $(app, '[data-mode="saved"]').click(); assert(!$(app, '.cw-range'), 'la opacidad es de la rueda');
  const hex = $(app, '.cw-hex'); hex.value = '81b29a'; hex.dispatchEvent(new Event('change')); eq(app.style.get().color, '#81b29a');
  tap($(app, '.cw-dot')); eq(app.style.get().color, first); key(document.body, 'Escape'); assert(!$(app, '.cw-card') && app.features.color.isOpen, 'Esc cierra primero la tarjeta'); app.features.color.close();
  const log = []; app.features.color.open({ x: 300, y: 100 }, { value: '#808080', opacity: 1, mode: 'palettes', onInput() {}, onChange: (c, o) => log.push([c, o]) });
  const range = $(app, '.cw-range'); range.value = 40; range.dispatchEvent(new Event('input')); range.dispatchEvent(new Event('change')); eq(log.at(-1), ['#808080', 0.4]); eq($(app, '.cw-amount').value, '40 %');
  app.features.color.close(); app.destroy();
});
test('paletas: guardar en un hueco, elegir, arrastrar, quitar y empezar otra', async () => {
  const app = await withSquare(); app.prefs.set('palettes', [{ id: 'a', name: 'A', colors: ['#112233', ...Array(7).fill(null)] }]);
  const colors = (i = 0) => app.prefs.get('palettes')[i].colors, slot = (i) => $(app, `.cw-dot[data-pal="a"][data-i="${i}"]`);
  app.style.set({ color: '#abcdef' }); app.features.color.open(AT, { mode: 'palettes' }); await wait(200);
  const [x, y] = mid(slot(0)), pen = { pointerType: 'pen', tiltX: 36 };
  fire(slot(0), 'pointerdown', x, y, pen);
  fire(slot(0), 'pointermove', x + 14, y + 8, pen);
  assert(!$(app, '.cw-ghost'));
  fire(slot(0), 'pointerup', x + 14, y + 8, pen); eq(app.style.get().color, '#112233');
  app.style.set({ color: '#abcdef' });
  tap(slot(1)); eq(colors()[1], '#abcdef'); tap(slot(0)); eq(app.style.get().color, '#112233');
  const move = (from, to) => { const p = mid(from); fire(from, 'pointerdown', ...p); fire(from, 'pointermove', p[0] + 20, p[1]); fire(from, 'pointermove', ...to); fire(from, 'pointerup', ...to); };
  move(slot(0), mid(slot(1))); eq(colors().slice(0, 2), ['#abcdef', '#112233']); assert(!$(app, '.cw-ghost'));
  move(slot(1), [20, 590]); eq(colors()[1], null); assert(app.features.color.isOpen);
  $(app, '.cw-new').click(); eq(app.prefs.get('palettes').length, 2); eq(colors(0)[0], '#112233'); eq(app.features.color.palette().name, 'Paleta 2');
  const name = $(app, '.cw-name'); name.value = 'Mar'; name.dispatchEvent(new Event('change')); eq(app.features.color.palette().name, 'Mar');
  $(app, '[aria-label="Eliminar: Mar"]').click(); eq(app.prefs.get('palettes').length, 1);
  const strip = app.features.color.strip(); strip.querySelectorAll('.c-chip')[0].click(); eq(app.style.get().color, '#abcdef');
  app.features.color.close(); app.destroy();
});
test('dentro de un diálogo queda por encima y usable, y Esc solo cierra la rueda', async () => {
  const app = await withSquare(), b = document.createElement('button'); let c = null;
  const done = app.ui.dialog({ title: 'X', content: b }); app.features.color.open(b, { value: '#ffffff', onInput: (v) => { c = v; }, onChange: (v) => { c = v; }, mode: 'chart' });
  await wait(260); assert($(app, '.cw').closest('dialog')); assert(!$(app, '[data-mode="picker"]'), 'sin cuentagotas');
  const [x, y] = mid($(app, '.cw-dot-own')), p = spot(app, code('Blanco'), { x, y, inner: 0 }), top = document.elementFromPoint(...p); assert(top?.matches('.cw-surface') || top?.closest('.cw'), `encima hay ${top?.className}`);
  tap($(app, '.cw-surface'), p); eq(c, '#ffffff');
  key(document.activeElement, 'Escape'); assert(!app.features.color.isOpen && $(app, 'dialog[open]'));
  $(app, 'dialog [aria-label="Cerrar"]').click(); await done; app.destroy();
});
test('la usan la selección y el texto: cambia lo elegido y no quita el cursor de escribir', async () => {
  const app = await mount(['ink', 'selection', 'text', 'color']), pick = (c) => { const [x, y] = mid($(app, '.cw-dot-own')); tap($(app, '.cw-surface'), spot(app, code(c), { x, y, inner: 0 })); };
  app.prefs.set('color.mode', 'chart');
  let id; app.doc.commit('a', (tx) => { id = tx.put(app.features.ink.make({ brush: 'pen', color: '#c03028', size: 8, points: [200, 300, 0.5, 0, 0, 0, 400, 320, 0.5, 0, 0, 90] })).id; });
  app.selection.set([id]); await wait(80);
  $(app, '.sel-bar [aria-label="Color"]').click(); assert(app.features.color.isOpen); await wait(40); pick('Tu24'); await wait(40); eq(app.doc.get(id).color, code('Tu24').hex); app.features.color.close(); app.selection.clear();
  app.tools.activate('text'); await drag(app, [[300, 200]], { type: 'mouse' }); await wait(80);
  const field = document.activeElement; assert(/^(TEXTAREA|INPUT)$/.test(field.tagName) || field.isContentEditable, `escribe en ${field.tagName}`);
  $(app, '.text-color').click(); await wait(40); assert(app.features.color.isOpen); pick('Ro26'); await wait(40);
  eq(document.activeElement, field, 'conserva el cursor'); app.features.color.close(); app.destroy();
});
