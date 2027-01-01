import { test, assert, eq, near, mount, drag, pixel, wait } from '../../tests/harness.js';
import { rotation, multiply } from '../../core/geom.js';
import { wrap, layout } from './layout.js';
import { layoutOf } from './kind.js';

const mono = (s) => ({ width: s.length * 0.5, left: 0, right: s.length * 0.5 });
const metrics = { ascent: 0.9, descent: 0.3 };
const put = (app, patch = {}) => { let it; app.doc.commit('x', (tx) => { it = tx.put({ type: 'text', text: 'Hola', m: [1, 0, 0, 1, 100, 100], size: 40, font: 'sans', color: '#ff0000', opacity: 1, align: 'left', bold: false, italic: false, width: null, ...patch }); }); return it; };
async function ready() { const app = await mount(['text']); app.style.set({ tool: 'text', brush: null, size: 40, color: '#ff0000' }); return app; }
const area = (app) => app.root.querySelector('.text-area');
const type = (app, value) => { area(app).value = value; area(app).dispatchEvent(new Event('input', { bubbles: true })); };
const tap = (app, x, y, opts) => drag(app, [[x, y]], opts);
const red = async (app, r) => {
  await app.scene.settled(); const c = app.stage.querySelector('.cv-base'), d = app.scene.dpr;
  const px = c.getContext('2d').getImageData(r.x * d, r.y * d, r.w * d, r.h * d).data; let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 128) n++; return n;
};

test('ajuste de línea: por palabras, palabras largas y líneas vacías', () => {
  eq(wrap('uno dos tres', 4, mono), ['uno dos', 'tres']); eq(wrap('abcdefghij', 2, mono), ['abcd', 'efgh', 'ij']); eq(wrap('a\n\nb', 50, mono), ['a', '', 'b']);
  eq(wrap('uno dos tres', null, mono), ['uno dos tres']); eq(wrap('bien-hecho si', 3, mono), ['bien-', 'hecho', 'si']); eq(wrap('x', 0.1, mono), ['x']);
});
test('composición: alineación y alto', () => {
  const l = layout({ text: 'aaaa\nbb', size: 10, align: 'right' }, mono, metrics); eq([l.w, l.h, l.lines[1].x], [20, 26, 10]); near(l.lines[0].y, 9.5);
  eq(layout({ text: 'bb', size: 10, align: 'center', width: 50 }, mono, metrics).lines[0].x, 20);
});
test('tocar, escribir y tocar fuera crea el texto en un paso', async () => {
  const app = await ready(); await tap(app, 200, 200); assert(document.activeElement === area(app)); eq(app.doc.size, 0);
  type(app, 'Hola\nmundo'); await tap(app, 600, 500);
  eq(app.doc.size, 1); const [it] = app.doc.all(); eq([it.text, it.size, it.color, it.width], ['Hola\nmundo', 40, '#ff0000', null]);
  near(app.kinds.bounds(it).x, 200, 3); assert(app.root.querySelector('.text-host').hidden); assert(await red(app, { x: 195, y: 170, w: 160, h: 110 }) > 300);
  app.doc.undo(); eq(app.doc.size, 0); app.destroy();
});
test('vacío no deja nada y vaciar uno existente lo borra', async () => {
  const app = await ready(); await tap(app, 200, 200); type(app, '  '); await tap(app, 600, 500); eq(app.doc.size, 0); eq(app.doc.canUndo, false);
  const it = put(app); app.features.text.edit(it.id); type(app, ''); await tap(app, 600, 500); eq(app.doc.size, 0); app.destroy();
});
test('el texto pintado y el editor ocupan lo mismo, con giro y zoom', async () => {
  const app = await ready(); app.view.set({ zoom: 1.7, rot: 0.4, cx: 250, cy: 180 });
  const it = put(app, { m: multiply([1, 0, 0, 1, 150, 130], rotation(0.3)), text: 'Medida justa\ndos' });
  app.features.text.edit(it.id); const r = area(app).getBoundingClientRect(), b = app.kinds.outline(it).map(([x, y]) => app.view.toScreen(x, y));
  near(r.left, Math.min(...b.map((p) => p[0])), 2); near(r.top, Math.min(...b.map((p) => p[1])), 2); near(r.bottom, Math.max(...b.map((p) => p[1])), 30); eq(area(app).scrollHeight <= area(app).clientHeight + 1, true);
  app.destroy();
});
test('el navegador parte las líneas donde el lienzo', async () => {
  const app = await ready(); const text = 'El veloz murciélago hindú comía feliz cardillo y kiwi mientras la cigüeña tocaba el saxofón detrás del palenque de paja';
  for (const font of ['sans', 'serif', 'mono', 'hand']) for (const width of [180, 333]) {
    const it = put(app, { text, font, width, size: 23 }); app.features.text.edit(it.id);
    eq(Math.round(area(app).scrollHeight / layoutOf(it).lineHeight), layoutOf(it).lines.length, `${font} ${width}`); app.doc.commit('x', (tx) => tx.del(it.id));
  }
  app.destroy();
});
test('tocar un texto lo edita oculto y conserva id y orden', async () => {
  const app = await ready(), it = put(app); await tap(app, 120, 125); eq(area(app).value, 'Hola'); eq(await red(app, { x: 95, y: 95, w: 120, h: 60 }), 0);
  type(app, 'Adiós'); await tap(app, 600, 500); eq(app.doc.size, 1); const now = app.doc.get(it.id); eq([now.text, now.z], ['Adiós', it.z]); assert(await red(app, { x: 95, y: 95, w: 120, h: 60 }) > 100);
  app.doc.undo(); assert(app.doc.get(it.id) === it); app.destroy();
});
test('doble toque con Selección edita; con pincel no', async () => {
  const app = await ready(), it = put(app); app.tools.register({ id: 'select' }); app.tools.register({ id: 'brush' });
  app.tools.activate('brush'); await tap(app, 120, 125); await tap(app, 120, 125); eq(app.features.text.editing, null); await wait(450);
  app.tools.activate('select'); await tap(app, 120, 125); await wait(40); eq(app.features.text.editing, null); await tap(app, 121, 126); eq(app.features.text.editing, it.id); app.destroy();
});
test('los atajos no saltan al escribir, Escape termina y T activa la herramienta', async () => {
  const app = await ready(); let fired = 0; app.commands.register({ id: 'x', title: 'x', keys: ['b'], run: () => fired++ });
  const key = (target, k) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  await tap(app, 200, 200); type(app, 'b'); key(area(app), 'b'); eq(fired, 0); key(area(app), 'Escape'); eq(app.doc.size, 1); key(app.stage, 'b'); eq(fired, 1);
  app.style.set({ tool: 'otra' }); app.tools.register({ id: 'otra' }); app.tools.activate('otra'); eq(app.commands.get('tool.text').keys, ['t']); app.commands.run('tool.text'); eq(app.tools.active.id, 'text'); app.destroy();
});
test('arrastrar marca el ancho; centrar no mueve el centro', async () => {
  const app = await ready(); await drag(app, [[200, 200], [300, 210], [420, 210]]); type(app, 'uno dos tres cuatro cinco seis'); await tap(app, 700, 550);
  const [it] = app.doc.all(); near(it.width, 220); assert(layoutOf(it).lines.length > 1); near(app.kinds.bounds(it).x, 200, 3);
  const c = put(app, { align: 'center', m: [1, 0, 0, 1, 300, 400] }), mid = (i) => { const b = app.kinds.keyPoints(i)[4]; return b[0]; }, before = mid(c);
  app.features.text.edit(c.id); type(app, 'Hola a todo el mundo'); app.root.querySelector('.text-done').click(); near(mid(app.doc.get(c.id)), before, 0.01); app.destroy();
});
test('la barra cambia el texto abierto y la rueda también', async () => {
  const app = await ready(), it = put(app); app.features.text.edit(it.id); const bar = app.root.querySelector('.text-bar'); assert(!bar.hidden);
  bar.querySelector('.text-bold').click(); app.style.set({ color: '#0000ff', size: 60 }); bar.querySelector('.text-done').click();
  const now = app.doc.get(it.id); eq([now.bold, now.color, now.size], [true, '#0000ff', 60]); app.tools.register({ id: 'otra' }); app.tools.activate('otra'); assert(bar.hidden); app.destroy();
});
test('tipo: transformar, tocar y SVG con escape', async () => {
  const app = await ready(), it = put(app, { text: 'a < b & "c"\n\nfin', align: 'center', bold: true, opacity: 0.5 });
  const moved = app.kinds.transform(it, [2, 0, 0, 2, 10, 0]); eq(moved.m, [2, 0, 0, 2, 210, 200]); near(app.kinds.bounds(moved).h, 2 * app.kinds.bounds(it).h, 0.01);
  assert(app.kinds.hit(it, 110, 120, 1)); assert(!app.kinds.hit(it, 90, 120, 1));
  const svg = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${app.kinds.svg(it)}</svg>`, 'image/svg+xml'), el = svg.querySelector('text');
  assert(!svg.querySelector('parsererror')); eq([...el.children].map((t) => t.textContent), ['a < b & "c"', 'fin']); eq(el.getAttribute('text-anchor'), 'middle'); eq(el.getAttribute('fill-opacity'), '0.5'); app.destroy();
});

test('una palabra larga se parte sin medir repetidamente todo el sufijo ni dividir grafemas', () => {
  const token = 'a'.repeat(5000);
  let measured = 0;
  const parts = wrap(token, 10, (s) => { measured += s.length; return mono(s); });
  eq(parts.length, 250); eq(parts.join(''), token); assert(measured < 100000, measured);
  eq(wrap('a\u0301b', 0.5, mono), ['a\u0301', 'b']);
});

test('una nota larga se ajusta sola y conserva el cursor a la vista al escribir', async () => {
  const app = await ready(); await tap(app, 410, 210);
  const value = 'Una nota de trabajo larga. '.repeat(37);
  type(app, value);
  const r = area(app).getBoundingClientRect();
  assert(r.bottom <= app.root.querySelector('.text-bar').getBoundingClientRect().top, 'la barra tapa el cursor');
  assert(r.width < app.view.w && r.height > app.view.h);
  area(app).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }));
  const [note] = app.doc.all();
  assert(note.width > 0); eq(note.text, value.trimEnd());
  app.destroy();
});

test('marco, interlineado, fuente y formatos se guardan en un paso y vuelven al editar', async () => {
  const app = await ready(); await drag(app, [[210, 120], [450, 220]]);
  type(app, 'Notas\nA & B');
  const click = (sel) => app.root.querySelector(sel).click();
  const pick = (sel, name) => {
    click(sel);
    const row = [...app.root.querySelectorAll('.text-menu .menu-item')].find((e) => e.querySelector('.grow').textContent === name);
    row.click();
  };
  pick('.text-frame', 'Menta'); pick('.text-spacing', 'Amplio'); pick('.text-font', 'Libro');
  for (const key of ['b', 'i']) area(app).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ctrlKey: true }));
  click('.text-done');
  const [note] = app.doc.all();
  eq([note.frame, note.leading, note.font, note.bold, note.italic], ['mint', 1.5, 'book', true, true]);
  near(layoutOf(note).h, 120);
  assert(app.kinds.hit(note, 195, 115, 0)); assert(app.kinds.bounds(note).w > 280);
  assert((await pixel(app, 200, 112))[3] > 200, 'relleno');
  const svg = app.kinds.svg(note);
  assert(svg.includes('<rect ') && svg.includes('A &amp; B') && svg.includes('Palatino'));
  app.features.text.edit(note.id); eq(area(app).value, note.text);
  assert(app.root.querySelector('.text-frame.on')); click('.text-done');
  app.doc.undo(); eq(app.doc.size, 0); app.destroy();
});

test('mover el marco y cambiar el ancho conserva el punto de alineación y permite cancelar', async () => {
  const app = await ready(), it = put(app, { width: 260, align: 'right', frame: 'outline' });
  app.features.text.edit(it.id);
  const move = app.root.querySelector('.text-move'), grip = app.root.querySelector('.text-resize');
  const fire = (name, x) => grip.dispatchEvent(new PointerEvent(name, { pointerId: 1, clientX: x }));
  fire('pointerdown', 100); fire('pointermove', 0); fire('pointercancel', 0);
  near(area(app).getBoundingClientRect().width, 260);
  move.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true }));
  fire('pointerdown', 100); fire('pointermove', 140); fire('pointerup', 140);
  app.root.querySelector('.text-done').click();
  const note = app.doc.get(it.id);
  near(note.width, 220); near(note.m[4] + note.width, 360); near(note.m[5], 110);
  app.doc.undo(); eq(app.doc.get(it.id), it); app.destroy();
});

test('exportar una nota con marco conserva el texto y su presentación', async () => {
  const app = await mount(['text', 'export']);
  const it = put(app, { text: 'Caja & nota', size: 22, frame: 'honey', leading: 1.5, color: '#181818' });
  const { render, unpack } = app.features.export;
  const saved = await unpack(await render({ format: 'masmelo' }));
  eq(saved.doc.items.find((x) => x.id === it.id), it);
  const output = (format) => render({ format, region: 'drawing', ppi: 96 });
  const svg = new DOMParser().parseFromString(await (await output('svg')).text(), 'image/svg+xml');
  assert(svg.querySelector('rect[rx]')); eq(svg.querySelector('text').textContent, it.text);
  assert((await (await output('dxf')).text()).includes(it.text));
  const pdf = await output('pdf'); eq(pdf.type, 'application/pdf'); assert(pdf.size > 500);
  app.destroy();
});
