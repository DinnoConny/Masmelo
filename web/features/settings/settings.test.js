import { test, assert, eq, near, mount, drag, pixel, wait } from '../../tests/harness.js';
import { tileNoise, random, grainStep } from './paper.js';
import { makePage, resizePage, turn, describe, PRESETS } from './artboard.js';
import { degrees, zoomText, parseZoom, nextZoom } from './viewtools.js';
import { prettyKey, findConflicts, assignKey } from './keys.js';
import { applyCurve, applyTouch } from './pressure.js';
import { swAllowed, installSteps } from './pwa.js';
import { bytes, readBackup } from './index.js';

const key = (target, k, more = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }));
function square(app) {
  app.kinds.register('caja', { draw(ctx, it) { ctx.fillStyle = '#ff0000'; ctx.fillRect(it.x, it.y, 40, 40); }, bounds: (it) => ({ x: it.x, y: it.y, w: 40, h: 40 }), transform: (it) => it, hit: () => true });
  app.doc.commit('x', (tx) => tx.put({ type: 'caja', x: 100, y: 100 }));
}

test('papel: el ruido casa por los bordes y el grano se acota', () => {
  const n = tileNoise(64, 8, random(3)); near(n[63], n[0], 0.3); assert(n.some((v) => v > 0.3) && n.some((v) => v < -0.3));
  for (const z of [0.01, 0.9, 3, 77]) { const s = z * grainStep(z); assert(s > 0.7 && s < 1.42, `escala ${s}`); }
});
test('mesa: medidas, orientación y tiradores', () => {
  near(PRESETS.find((p) => p.id === 'a4').w, 793.7, 0.1); eq(PRESETS.find((p) => p.id === 'letter').w, 816);
  const r = makePage(100, 200, [0, 0], 'x'); eq(r, { x: -50, y: -100, w: 100, h: 200, preset: 'x' }); eq(turn(r), { x: -100, y: -50, w: 200, h: 100, preset: 'x' });
  eq(makePage(100, 200, [0, 0], 'x', true).w, 200);
  eq(resizePage(r, -1, -1, 10, 20), { x: -40, y: -80, w: 90, h: 180, preset: 'custom' }); eq(resizePage(r, 1, 1, 100, 0, true).h, 400); eq(describe(makePage(96, 48, [0, 0]), 'in'), '1 × 0,5 in');
});
test('vista: textos y escalones', () => {
  eq(degrees(-Math.PI / 2), -90); eq(degrees(Math.PI * 2), 0); eq(zoomText(1.5), '150 %'); eq(zoomText(0.012), '1,2 %');
  eq(parseZoom('150 %'), 1.5); eq(parseZoom('1,5x'), 1.5); assert(Number.isNaN(parseZoom('a'))); eq(nextZoom(1, 1), 1.5); eq(nextZoom(1, -1), 0.75);
});
test('atajos: texto, conflictos y reasignación', () => {
  eq(prettyKey('ctrl+shift+n'), 'Ctrl + Mayús + N'); eq(prettyKey('ctrl++'), 'Ctrl + +');
  const list = [{ id: 'a', keys: ['x', 'y'] }, { id: 'b', keys: ['x'] }], of = (c) => c.keys;
  eq([...findConflicts(list, of)], [['x', ['a', 'b']]]); eq(assignKey({}, list, of, 'b', 'y'), { a: ['x'], b: ['y'] });
});
test('presión, copia de ajustes, bytes y service worker', () => {
  eq(applyCurve(0.5), 0.5); assert(applyCurve(0.5, 1) > 0.7 && applyCurve(0.5, -1) < 0.2);
  eq(bytes(1500000), '1,5 MB'); eq(readBackup('{"app":"masmelo","kind":"prefs","prefs":{"a":1}}'), { a: 1 });
  const at = (u) => swAllowed(new URL(u)); eq(['https://x.y/', 'http://localhost:1/', 'http://192.168.1.5/', 'https://x.y/?nosw', 'http://localhost/tests/run.html'].map(at), [true, true, false, false, false]);
  assert(installSteps('Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0').some((s) => s.includes('Añadir a pantalla de inicio')));
});
test('sensibilidad: crece siempre, sin saltos, y Normal no cambia nada', () => {
  for (const t of ['soft', 'normal', 'hard']) {
    eq(applyTouch(0, t), 0); near(applyTouch(1, t), 1, 1e-9);
    for (let i = 1; i <= 200; i++) { const d = applyTouch(i / 200, t) - applyTouch((i - 1) / 200, t); assert(d > 0 && d < 0.012, `${t} en ${i / 200}: ${d}`); }
  }
  eq(applyTouch(0.37), 0.37); assert(applyTouch(0.4, 'soft') > 0.5 && applyTouch(0.6, 'hard') < 0.52);
});
test('zona de prueba: enseña presión e inclinación y pinta', async () => {
  const app = await mount(['ink', 'settings']); app.features.settings.open('Lápiz');
  const pad = app.root.querySelector('.pen-pad'), r = pad.getBoundingClientRect(), fire = (t, x, pressure) => pad.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 3, pointerType: 'pen', buttons: 1, pressure, tiltX: 40, clientX: r.left + x, clientY: r.top + 40 }));
  fire('pointerdown', 20, 0.3); for (let i = 1; i < 20; i++) fire('pointermove', 20 + i * 6, 0.3 + i * 0.03); fire('pointerup', 140, 0);
  const text = app.root.querySelector('.pen-meters').textContent; assert(text.includes('87 %') && text.includes('40°'), text);
  assert(pad.getContext('2d').getImageData(0, 0, pad.width, pad.height).data.some((v) => v > 200)); eq(app.doc.size, 0);
  const choose = (t) => [...app.root.querySelectorAll('[data-section="pressure"] button')].find((b) => b.textContent === t).click();
  choose('Suave'); assert(app.features.settings.pressure(0.4) > 0.5); choose('Normal'); eq(app.features.settings.pressure(0.4), 0.4); app.destroy();
});
test('ventana: pestañas, secciones tardías y teclas aisladas', async () => {
  const app = await mount(['settings']), s = app.features.settings;
  for (const t of ['Lienzo', 'Interacción', 'Lápiz', 'Atajos', 'Aplicación', 'Ayuda']) { s.open(t); assert(app.root.querySelectorAll('.settings-section').length > 0, t); assert(!app.root.querySelector('.settings').textContent.includes('no se pudo mostrar'), t); }
  const off = s.addSection({ id: 'x', tab: 'ayuda', order: 1, render: () => app.ui.h('b.extra', {}, 'hola') }); assert(app.root.querySelector('.extra'));
  off(); assert(!app.root.querySelector('.extra')); s.addSection({ id: 'y', tab: 'Nueva', render: () => 'z' }); eq(app.root.querySelectorAll('.settings-tabs button').length, 7);
  const before = app.tools.active?.id; key(app.root.querySelector('.settings-card'), 'h'); eq(app.tools.active?.id, before);
  key(app.root.querySelector('.settings-card'), 'Escape'); assert(!app.root.querySelector('.settings')); app.destroy();
});
test('el foco sigue en la ventana al cambiar de pestaña', async () => {
  const app = await mount(['settings']), s = app.features.settings; s.open('Lienzo');
  const tab = [...app.root.querySelectorAll('.settings-tabs button')][2]; tab.focus(); tab.click();
  eq(document.activeElement.textContent, 'Lápiz'); document.activeElement.blur();
  const before = app.tools.active?.id; key(document.body, 'h'); eq(app.tools.active?.id, before); key(document.body, 'Escape'); assert(!app.root.querySelector('.settings'));
  app.prefs.set('pressureCurve', 0); eq(s.pressure(0.3), 0.3); app.prefs.set('pressureCurve', 1); assert(s.pressure(0.3) > 0.5); app.prefs.set('pressure', false); eq(s.pressure(0.9), 0.5); app.destroy();
});
test('fondo de fábrica con textura', async () => {
  const app = await mount(['settings']); app.features.settings.open('Lienzo');
  [...app.root.querySelectorAll('.paper-card')].find((b) => b.textContent === 'Kraft').click(); eq(app.doc.settings.paper, 'kraft');
  app.features.settings.close(); await wait(60);
  const seen = new Set(); for (let i = 0; i < 12; i++) seen.add((await pixel(app, 300 + i * 9, 300, '.cv-paper')).join()); assert(seen.size > 3, `solo ${seen.size} tonos`);
  app.doc.undo(); eq(app.doc.settings.paper, 'plain'); app.destroy();
});
test('mesa: formato, tirador con un solo paso y ajustar al dibujo', async () => {
  const app = await mount(['settings']), a = app.features.settings.artboard; square(app);
  app.features.settings.open('Lienzo'); [...app.root.querySelectorAll('.page-card')].find((b) => b.textContent === 'A4').click(); near(app.doc.settings.artboard.h, 1122.52, 0.1); app.features.settings.close();
  a.set({ x: 200, y: 200, w: 200, h: 100, preset: 'custom' }); app.view.set({ cx: 400, cy: 300, zoom: 1, rot: 0 }); a.edit();
  await drag(app, [[400, 300], [420, 310], [450, 340]]); eq(app.doc.settings.artboard, { x: 200, y: 200, w: 250, h: 140, preset: 'custom' });
  await drag(app, [[300, 250], [320, 260], [310, 250]]); eq(app.doc.settings.artboard.x, 210); app.doc.undo(); app.doc.undo(); eq(app.doc.settings.artboard.w, 200);
  a.stopEdit(); a.fitToDrawing(10); eq(app.doc.settings.artboard, { x: 90, y: 90, w: 60, h: 60, preset: 'custom' }); app.destroy();
});
test('herramientas de mover, zoom y girar', async () => {
  const app = await mount(['settings']);
  app.commands.run('tool.pan'); await drag(app, [[100, 100], [130, 90], [150, 120]]); eq(app.view.toScreen(100, 100).map(Math.round), [150, 120]);
  app.view.set({ cx: 400, cy: 300, zoom: 1, rot: 0 }); app.tools.activate('zoom'); await drag(app, [[200, 200], [200, 150], [200, 100]]); near(app.view.zoom, Math.exp(0.7), 0.01); eq(app.view.toScreen(200, 200).map(Math.round), [200, 200]);
  app.view.set({ cx: 400, cy: 300, zoom: 1, rot: 0 }); app.tools.activate('rotate'); await drag(app, [[500, 300], [480, 380], [400, 400]]); near(app.view.rot, Math.PI / 2, 0.001);
  const readout = app.root.querySelector('.view-readout');
  eq(readout.textContent, '100 %90°');
  app.commands.run('view.in'); await app.motion.idle();
  eq(app.view.zoom, 1.5); eq(readout.textContent, '150 %90°');
  app.commands.run('view.out'); app.commands.run('view.out'); await app.motion.idle();
  eq(app.view.zoom, 0.75); eq(readout.textContent, '75 %90°');
  app.commands.run('view.upright'); await app.motion.idle();
  eq(app.view.rot, 0); eq(readout.textContent, '75 %'); app.destroy();
});
test('acercar durante otro movimiento olvida el destino del zoom anterior', async () => {
  const app = await mount(['settings']);
  app.commands.run('view.in'); await app.motion.idle();
  app.view.set({ zoom: 4 });
  app.motion.fling({ vx: 1 });
  app.commands.run('view.in'); await app.motion.idle();
  eq(app.view.zoom, 6); app.destroy();
});
test('presentación entra y sale', async () => {
  const app = await mount(['settings']); app.commands.run('present'); assert(app.root.classList.contains('ui-hidden')); assert(!app.root.querySelector('.present-exit').hidden);
  await drag(app, [[100, 100], [200, 200]], { up: false }); assert(!app.root.querySelector('.present-halo').hidden);
  key(window, 'Escape'); assert(!app.root.classList.contains('ui-hidden')); app.commands.run('present'); app.root.classList.remove('ui-hidden'); await wait(10); assert(app.root.querySelector('.present-exit').hidden); app.destroy();
});
test('grabar un atajo nuevo y quitarlo', async () => {
  const app = await mount(['settings']); app.features.settings.open('Atajos');
  const row = () => [...app.root.querySelectorAll('.key-row')].find((r) => r.textContent.startsWith('Girar el lienzo'));
  row().querySelector('.key-chip').click(); key(document.body, 'j', { ctrlKey: true }); await wait(20);
  eq(app.prefs.get('keys'), { 'tool.rotate': ['ctrl+j'] }); assert(row().textContent.includes('Ctrl + J')); row().querySelector('.icon-btn').click(); eq(app.prefs.get('keys'), {}); app.destroy();
});
