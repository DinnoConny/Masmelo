import { test, assert, eq, near, mount, wait } from '../../tests/harness.js';
import { VALUES, slotAngle, placeWheel, settle, stripByWheel, dockAt, toCorner, barLines, stepSize, sector, sampleWidth, fineGain, detent, isFaint, DISC, EDGE, TOP } from './geometry.js';
import { families, sections } from './brushes-menu.js';
import { flatPoints } from './sample.js';

const part = (app, id) => app.root.querySelector(`[data-part="${id}"]`);
const center = (el) => { const r = (el.querySelector('.w-value') ?? el.querySelector('.w-content') ?? el).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
/** Contacto sobre lo que haya en ese punto: comprueba también que la pieza recibe el puntero. */
async function touch(points, { id = 1, type = 'mouse', hold = 0, press = 0, up = true } = {}) {
  const fire = (name, [x, y], buttons) => {
    if (name === 'pointerdown') touch.target = document.elementFromPoint(x, y);
    touch.target.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: id, pointerType: type, button: name === 'pointermove' ? -1 : 0, buttons, clientX: x, clientY: y }));
  };
  fire('pointerdown', points[0], 1); if (press) await wait(press);
  for (const p of points.slice(1)) fire('pointermove', p, 1);
  if (hold) await wait(hold);
  if (up) fire('pointerup', points[points.length - 1], 0);
  await wait(5);
}
const tap = (app, id) => touch([center(part(app, id))]);
async function ready(features = []) {
  const app = await mount([...features, 'wheel']);
  const brush = (id, family, extra = {}) => app.brushes.register({ id, name: id, family, familyName: family, icon: 'brush', defaults: { size: 7, opacity: 0.6, smoothing: 0.1 }, ...extra });
  brush('pen', 'ink'); brush('fixed', 'ink'); brush('mask-hard', 'mask', { mask: true });
  app.tools.register({ id: 'brush', name: 'Pincel', uses: { size: true, opacity: true, smoothing: true, color: true } });
  app.tools.register({ id: 'select', name: 'Selección', icon: 'select', menu: true, uses: {} });
  app.tools.register({ id: 'slice', name: 'Cortar', icon: 'minus', menu: true, uses: { size: true }, defaults: { size: 12 } });
  app.style.select(0);
  await wait(360);
  return app;
}

test('escalas de valores', () => {
  for (const v of [0.3, 1, 3, 26, 600]) near(VALUES.size.fromT(VALUES.size.toT(v)), v, 0.05);
  eq(VALUES.size.parse('3,5'), 3.5); eq(VALUES.size.format(3.5), '3,5'); eq(VALUES.opacity.parse('40'), 0.4);
  eq(VALUES.size.fromT(5), 600); assert(stepSize(0.5, 1) > 0.5 && stepSize(0.5, -1) < 0.5 && stepSize(0.3, -1) === 0.3);
  assert(!sector(44, 84, 0, 120).includes('NaN')); eq([slotAngle(0), slotAngle(7)], [-126, 126]);
});
test('colocación dentro de la ventana', () => {
  const a = placeWheel({ scale: 1 }, 1280, 800); assert(a.y - DISC >= 56);
  const b = placeWheel({ x: 5000, y: 5000, scale: 9 }, 1280, 800); assert(b.x + DISC * b.scale <= 1280 && b.y + DISC * b.scale <= 800);
  assert(placeWheel({ scale: 1.7 }, 375, 700).scale * DISC * 2 <= 375);
  assert(stripByWheel(a, 1280, 800).top > a.y + DISC); assert(stripByWheel(b, 1280, 800).top + 46 <= 800);
  eq(dockAt(5, 300, 800, 600).edge, 'left'); eq(dockAt(400, 595, 800, 600), { edge: 'bottom', along: 0.5 });
  eq(barLines(15, 700, 46), { lines: 1, per: 15 }); eq(barLines(15, 360, 46), { lines: 3, per: 5 });
});
test('familias y trazo de muestra', () => {
  eq(families([{ id: 'a', family: 'x' }, { id: 'b', family: 'y' }, { id: 'c', family: 'x' }]).map((f) => f.items.length), [2, 1]);
  eq(sections([{ id: 'a', family: 'x' }, { id: 'm', family: 'y', mask: true }, { id: 'c', family: 'x' }]).map((g) => g.items.length), [2, 1]);
  for (const p of [flatPoints(96, 46, 8), flatPoints(40, 30, 200), flatPoints(40, 30, 2, true)]) { eq(p.length % 6, 0); assert(p.every(Number.isFinite)); }
  eq(sampleWidth(3), 3); assert(sampleWidth(600) <= 20 && sampleWidth(60) > sampleWidth(20));
  assert(isFaint('#ffffff', 1, true) && !isFaint('#ffffff', 1, false) && isFaint('#22201f', 1, false) && !isFaint('#22201f', 1, true));
});
test('deslizar: fino al alejarse y paradas suaves sin saltos', () => {
  eq(fineGain(10), 1); near(fineGain(-400), 0.15); assert(fineGain(120) < 1);
  eq(detent(0.503, [0.5], 0.02), 0.5); eq(detent(0.6, [0.5], 0.02), 0.6); near(detent(0.5199, [0.5], 0.02), 0.52, 0.001);
  let last = -1; for (let t = 0.45; t < 0.55; t += 0.001) { const v = detent(t, [0.5], 0.03); assert(last < 0 || (v >= last - 1e-9 && v - last < 0.004)); last = v; }
});
test('al soltar se arrima al borde cercano', () => {
  const r = DISC + EDGE, near_ = settle({ x: r + 20, y: 500, scale: 1 }, 1280, 800); eq(near_.x, r); eq(near_.y, 500);
  eq(settle({ x: 640, y: 30, scale: 1 }, 1280, 800).y, TOP + DISC); eq(settle({ x: 640, y: 400, scale: 1 }, 1280, 800).x, 640);
  eq(toCorner({ edge: 'top', along: 0.2 }).along, 0); eq(toCorner({ edge: 'top', along: 0.5 }).along, 0.5);
});
test('tocar elige; tocar otra vez abre y cierra los pinceles', async () => {
  const app = await ready();
  await tap(app, 'slot:2'); eq(app.style.index, 2); assert(!app.root.querySelector('.b-grid'));
  await wait(300); const at = center(part(app, 'slot:2')); await touch([at]); assert(app.root.querySelector('.b-grid'));
  await wait(20); app.root.querySelector('.popover').style.visibility = 'hidden';
  await touch([at]); assert(!app.root.querySelector('.b-grid'), 'debía cerrarse');
  app.destroy();
});
test('elegir pincel o herramienta conserva el color y aplica sus valores', async () => {
  const app = await ready(); app.style.set({ color: '#ff0000' });
  app.features.wheel.openBrushes(0); app.root.querySelector('[data-brush="fixed"]').click();
  const s = app.style.get(); eq([s.brush, s.color, s.size, s.opacity, s.smoothing], ['fixed', '#ff0000', 7, 0.6, 0.1]);
  app.features.wheel.openBrushes(0); app.root.querySelector('[data-tool="slice"]').click();
  eq([app.style.get().tool, app.style.get().brush, app.style.get().size, app.style.get().color], ['slice', null, 12, '#ff0000']);
  app.features.wheel.openBrushes(3); app.root.querySelector('[data-tool="select"]').click();
  eq([app.style.index, app.style.get().tool], [3, 'select']);
  eq(part(app, 'size').getAttribute('aria-disabled'), 'true');
  await tap(app, 'size'); assert(!app.root.querySelector('.v-card'));
  app.destroy();
});
test('una herramienta fuera de las ranuras se ve en el centro', async () => {
  const app = await ready(); app.tools.activate('slice');
  eq(app.root.querySelectorAll('.w-part.on').length, 0); assert(part(app, 'color').classList.contains('guest')); assert(part(app, 'color').getAttribute('aria-label').includes('Cortar'));
  eq(part(app, 'size').getAttribute('aria-disabled'), 'true');
  await tap(app, 'slot:0'); eq(app.tools.active.id, 'brush'); assert(part(app, 'slot:0').classList.contains('on')); assert(!app.root.querySelector('.b-grid'));
  app.destroy();
});
test('los grosores se leen derechos y el color activo tiene contraste', async () => {
  const app = await ready();
  const numbers = [...app.root.querySelectorAll('.w-number')];
  for (const n of numbers) {
    if (!n.textContent) continue;
    const m = n.getScreenCTM();
    assert(m.a > 0 && m.d > 0 && Math.abs(m.b) < 0.001 && Math.abs(m.c) < 0.001, 'número girado');
    const p = n.getBoundingClientRect();
    assert(n.closest('[data-part]').contains(document.elementFromPoint(p.x + p.width / 2, p.y + p.height / 2)));
  }
  app.style.set({ color: '#ff7959' });
  assert(getComputedStyle(numbers[0]).fill !== 'rgb(255, 255, 255)', 'el salmón necesita texto oscuro');
  app.style.set({ color: '#152238' });
  eq(getComputedStyle(numbers[0]).fill, 'rgb(255, 255, 255)');
  app.destroy();
});
test('la palma no cancela la elección del lápiz en la rueda', async () => {
  const app = await ready(), p = center(part(app, 'slot:2'));
  await touch([p], { type: 'pen', up: false });
  const tip = touch.target;
  await touch([center(part(app, 'slot:4'))], { id: 2, type: 'touch' });
  tip.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'pen', clientX: p[0], clientY: p[1] }));
  eq(app.style.index, 2); app.destroy();
});
test('un temblor al elegir una ranura nunca inicia el arrastre ni cambia de sitio la rueda', async () => {
  const app = await ready(), el = app.root.querySelector('.wheel'), pos = el.style.transform;
  for (const [i, type] of [[1, 'pen'], [2, 'touch'], [3, 'mouse']]) {
    const p = center(part(app, `slot:${i}`));
    await touch([p, [p[0] + 14, p[1] + 8], [p[0] + 4, p[1] + 1]], { type, up: false });
    assert(!el.classList.contains('moving'), type);
    touch.target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: type, clientX: p[0] + 4, clientY: p[1] + 1 }));
    eq(app.style.index, i); eq(el.style.transform, pos);
  }
  app.destroy();
});
test('pinceles superiores: la deriva elige la ranura y abre la activa sin desplazar la rueda', async () => {
  const app = await ready(), wheel = app.root.querySelector('.wheel'), pos = wheel.style.transform;
  for (const i of [1, 2, 0]) {
    const p = center(part(app, `slot:${i}`));
    const points = [p, [p[0] + 25, p[1] + 7], [p[0] + 3, p[1] + 2]];
    await touch(points, { type: 'pen' });
    eq(app.style.index, i); eq(wheel.style.transform, pos);
    await touch(points, { type: 'pen' });
    assert(app.root.querySelector('.b-grid')); eq(wheel.style.transform, pos);
    app.ui.closePopover();
  }
  app.destroy();
});
test('el borde no intercepta el extremo visible del pincel superior', async () => {
  const app = await ready(), { x, y, inner } = app.features.wheel.center();
  await touch([[x, y - inner + 1]], { type: 'pen' });
  eq(app.style.index, 1);
  await touch([[x, y - inner - 3]], { type: 'pen' });
  assert(app.root.querySelector('.b-grid')); app.destroy();
});
test('arrastrar desde una ranura mueve la rueda sin cambiar de herramienta', async () => {
  const app = await ready(), p = center(part(app, 'slot:3')), slots = app.style.slots, x = app.root.querySelector('.wheel').getBoundingClientRect().left;
  await touch([p, [p[0] + 30, p[1]], [p[0] + 120, p[1] + 40]], { type: 'pen' }); await wait(320);
  eq(app.style.index, 0); eq(app.style.slots, slots); near(app.root.querySelector('.wheel').getBoundingClientRect().left, x + 120, 2);
  app.destroy();
});
test('mantener una ranura y llevarla a otra las intercambia; soltarla ahí abre los pinceles', async () => {
  const app = await ready(), a = app.style.slots[0], b = app.style.slots[3];
  const p = center(part(app, 'slot:0')), q = center(part(app, 'slot:3'));
  await touch([p, [p[0] + 12, p[1]], q], { press: 470 });
  eq(app.style.slots[3], a); eq(app.style.slots[0], b); eq(app.style.index, 3); assert(app.root.querySelector('.wheel-ghost').hidden);
  await touch([p], { press: 470 }); assert(app.root.querySelector('.b-grid'));
  app.destroy();
});
test('suavizado: cambia de valor en cada toque aunque la punta se mueva dentro del botón', async () => {
  const app = await ready();
  await tap(app, 'smoothing'); await wait(220);
  const buttons = app.root.querySelectorAll('.v-preset');
  for (const i of [0, 2, 1, 3, 0]) {
    const p = center(buttons[i]);
    await touch([p, [p[0] + 12, p[1] + 5]], { type: 'pen' });
    eq(app.style.get().smoothing, VALUES.smoothing.presets[i]);
    eq(buttons[i].getAttribute('aria-pressed'), 'true');
  }
  app.destroy();
});
test('valores rápidos: salir del botón o perder la captura no bloquea el siguiente toque', async () => {
  const app = await ready();
  await tap(app, 'opacity'); await wait(220);
  const row = app.root.querySelector('.v-presets'), buttons = row.querySelectorAll('.v-preset');
  const p = center(buttons[0]), q = center(buttons[1]), before = app.style.get().opacity;
  await touch([p, q], { type: 'pen' }); eq(app.style.get().opacity, before);
  await touch([p], { type: 'pen', up: false });
  row.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, pointerType: 'pen' }));
  assert(!row.querySelector('.pressed')); eq(app.style.get().opacity, before);
  await touch([q, [q[0] + 14, q[1]]], { type: 'pen', id: 2 });
  eq(app.style.get().opacity, 0.5); app.destroy();
});
test('rueda: al tocar un ajuste con deriva de la punta se abre su tarjeta', async () => {
  const app = await ready();
  for (const name of ['smoothing', 'size', 'opacity']) {
    const p = center(part(app, name)), before = app.style.get()[name];
    await touch([p, [p[0] + 12, p[1] + 5]], { type: 'pen' });
    assert(app.root.querySelector('.v-' + name), name);
    eq(app.style.get()[name], before); app.ui.closePopover();
  }
  app.destroy();
});
test('arrastrar el segmento cambia el valor; tocarlo abre la tarjeta', async () => {
  const app = await ready(), p = center(part(app, 'size')), before = app.style.get().size;
  await touch([p, [p[0] + 10, p[1]], [p[0] + 90, p[1]]], { up: false });
  assert(app.style.get().size > before * 2); assert(!app.root.querySelector('.wheel-readout').hidden);
  touch.target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: p[0], clientY: p[1] }));
  assert(app.root.querySelector('.wheel-readout').hidden);
  await tap(app, 'opacity'); assert(app.root.querySelector('.v-card'));
  app.style.set({ opacity: 0.33 });
  const r = app.root.querySelector('.v-preset').getBoundingClientRect();
  await touch([[r.left + 20, r.top + 20]], { hold: 480 });
  const field = app.root.querySelector('.v-field'); assert(field, 'mantener debía dejar escribir'); field.value = '33';
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  eq(app.prefs.get('wheelPresets')['pen:opacity'][0], 0.33); eq(app.style.get().opacity, 0.33); assert(!app.root.querySelector('.v-field'));
  await tap(app, 'size'); assert(app.root.querySelector('.v-stage:not([hidden])'));
  app.destroy();
});
test('un toque que tiembla sigue siendo un toque; cambiar de lápiz a dedo no corta el gesto', async () => {
  const app = await ready(), p = center(part(app, 'size')), size = app.style.get().size;
  await touch([p, [p[0] + 5, p[1]], [p[0] + 6, p[1] + 1]]); assert(app.root.querySelector('.v-card')); eq(app.style.get().size, size); app.ui.closePopover();
  const q = center(part(app, 'opacity')), el = document.elementFromPoint(...q);
  const f = (n, id, type, x) => el.dispatchEvent(new PointerEvent(n, { bubbles: true, cancelable: true, pointerId: id, pointerType: type, button: n === 'pointermove' ? -1 : 0, buttons: 1, clientX: x, clientY: q[1] }));
  app.style.set({ opacity: 0.9 }); f('pointerdown', 4, 'pen', q[0]); f('pointermove', 4, 'pen', q[0] - 20); f('pointermove', 4, 'touch', q[0] - 40); const mid = app.style.get().opacity; near(mid, 0.715, 0.04);
  f('pointerdown', 9, 'touch', q[0] - 42); f('pointermove', 9, 'touch', q[0] - 80); assert(app.style.get().opacity < mid - 0.1); f('pointerup', 9, 'touch', q[0] - 80);
  assert(!app.root.querySelector('.scrub') && app.root.querySelector('.wheel-readout').hidden);
  app.destroy();
});
test('mover, pellizcar y recordar', async () => {
  const app = await ready(), p = center(part(app, 'color'));
  await touch([p, [p[0] + 20, p[1]], [p[0] + 200, p[1] + 90]]);
  const c = app.prefs.get('toolWheel'); near(c.x, p[0] + 200, 2); near(c.y, p[1] + 90, 2);
  const width = () => app.root.querySelector('.wheel').getBoundingClientRect().width, w = width(), [x, y] = center(part(app, 'color'));
  const el = document.elementFromPoint(x, y);
  const f = (n, id, px) => el.dispatchEvent(new PointerEvent(n, { bubbles: true, pointerId: id, pointerType: 'touch', button: 0, buttons: 1, clientX: px, clientY: y }));
  f('pointerdown', 5, x - 20); f('pointerdown', 6, x + 20); f('pointermove', 6, x + 28); f('pointerup', 5, x - 20); f('pointerup', 6, x + 28);
  near(width(), w * 1.2, 3); near(app.prefs.get('toolWheel').scale, 1.2, 0.02);
  app.destroy();
});
test('el disco sigue al papel y se mueve por el borde', async () => {
  const app = await ready(), el = app.root.querySelector('.wheel'); assert(!el.classList.contains('on-dark'));
  app.doc.commit('papel', (tx) => tx.settings({ background: '#1d2226' })); assert(el.classList.contains('on-dark'));
  const r = app.root.querySelector('.wheel').getBoundingClientRect(), p = [r.left + r.width / 2, r.bottom - 5];
  await touch([p, [p[0], p[1] + 20], [p[0] + 60, p[1] + 80]]); await wait(320); near(app.root.querySelector('.wheel').getBoundingClientRect().left, r.left + 60, 2);
  app.destroy();
});
test('la ranura elegida se llena de su color y el punto del centro abre y cierra el color', async () => {
  const app = await ready(['color']); app.style.select(3); await wait(150);
  const fills = [...app.root.querySelectorAll('.w-fill')]; eq(fills.map((f) => f.classList.contains('on')), [0, 0, 0, 1, 0, 0, 0, 0].map(Boolean)); eq(fills[3].style.fill, 'rgb(242, 184, 168)');
  assert(part(app, 'slot:3').querySelector('.w-number').textContent === '26'); assert(app.root.querySelector('.w-value').textContent === '26 pt');
  const c = app.features.wheel.center(); near(c.inner, DISC * (app.prefs.get('toolWheel')?.scale ?? 1), 1);
  await tap(app, 'color'); assert(app.features.color.isOpen); await wait(300); await tap(app, 'color'); assert(!app.features.color.isOpen, 'el punto debía cerrarlo');
  app.destroy();
});
test('deshacer y rehacer se activan cuando toca', async () => {
  const app = await ready(); eq(part(app, 'undo').getAttribute('aria-disabled'), 'true');
  app.doc.commit('fondo', (tx) => tx.settings({ background: '#112233' })); eq(part(app, 'undo').getAttribute('aria-disabled'), 'false');
  await tap(app, 'undo'); eq(part(app, 'redo').getAttribute('aria-disabled'), 'false'); eq(part(app, 'undo').getAttribute('aria-disabled'), 'true');
  app.destroy();
});
test('teclas: ranuras, grosor y goma de ida y vuelta', async () => {
  const app = await ready(), key = (k) => { const c = app.commands.list().find((x) => x.keys?.includes(k)); app.commands.run(c.id); };
  key('3'); eq(app.style.index, 2); key('e'); eq(app.style.index, 6); key('e'); eq(app.style.index, 2);
  const s = app.style.get().size; key(']'); assert(app.style.get().size > s);
  app.destroy();
});
test('barra derecha: Editar y Texto, edición del único texto elegido y vuelta al último pincel', async () => {
  const app = await mount(['ink', 'text', 'selection', 'wheel']);
  const [edit, text] = app.ui.top.querySelectorAll('.bar-end .w-shortcuts button');
  eq([edit, text].map((b) => b.getAttribute('aria-label')), ['Editar', 'Texto']);
  const pressed = () => [edit, text].map((b) => b.getAttribute('aria-pressed') === 'true');
  app.style.select(2);
  app.style.setSlot(5, { tool: 'text', brush: null });
  edit.click(); eq(app.tools.active.id, 'edit'); eq(pressed(), [true, false]);
  let item;
  app.doc.commit('Nota', (tx) => {
    item = tx.put({ type: 'text', text: 'Hola', m: [1, 0, 0, 1, 200, 200], size: 24, color: '#222222', font: 'sans', opacity: 1, align: 'left', width: null });
  });
  app.selection.set([item.id]);
  text.click(); eq(app.tools.active.id, 'text'); eq(pressed(), [false, true]);
  eq(app.features.text.editing, item.id); eq(app.selection.size, 0);
  text.click(); eq(app.features.text.editing, null); eq(pressed(), [false, false]);
  eq(app.style.index, 2); eq(app.tools.active.id, 'brush');
  app.commands.run('selection.pen'); eq(pressed(), [true, false]);
  app.selection.set([item.id]); edit.click();
  eq(app.selection.size, 0); eq(app.style.index, 2); eq(app.tools.active.id, 'brush');
  app.root.classList.add('ui-hidden', 'presenting');
  eq(getComputedStyle(text).visibility, 'hidden');
  app.destroy();
});
test('barra derecha: solo aparecen accesos para herramientas disponibles', async () => {
  const app = await mount(['wheel', 'text']);
  const buttons = app.ui.top.querySelectorAll('.w-shortcuts button');
  eq(buttons.length, 1); buttons[0].click();
  eq(app.tools.active.id, 'text'); eq(app.features.text.editing, null);
  app.destroy();
});
test('foco itinerante y valores con flechas', async () => {
  const app = await ready(), key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  eq(app.root.querySelectorAll('.wheel [tabindex="0"]').length, 1);
  assert([...app.root.querySelectorAll('.wheel [data-part][role]')].every((e) => e.getAttribute('aria-label')));
  key(part(app, 'slot:0'), 'ArrowRight'); eq(part(app, 'slot:1').getAttribute('tabindex'), '0');
  key(part(app, 'slot:1'), 'Enter'); eq(app.style.index, 1);
  const v = app.style.get().size; key(part(app, 'size'), 'ArrowUp'); assert(app.style.get().size > v);
  app.destroy();
});
test('modos barra y compacta, con la tira de la paleta', async () => {
  const app = await ready(['color']), strip = () => app.root.querySelector('.wheel-strip');
  assert(!strip(), 'oculta de fábrica'); app.prefs.set('paletteStrip', true); app.commands.run('wheel.mode', 'compact'); app.commands.run('wheel.mode', 'wheel');
  assert(strip(), 'falta la tira'); assert(strip().getBoundingClientRect().top >= app.root.querySelector('.wheel').getBoundingClientRect().bottom);
  app.commands.run('wheel.mode', 'toolbar'); await wait(300);
  eq(app.root.querySelectorAll('.wheel-dock .d-cell').length, 14); assert(!app.root.querySelector('.wheel')); assert(strip().classList.contains('upright'));
  await tap(app, 'slot:4'); eq(app.style.index, 4);
  const p = center(part(app, 'color')); await touch([p, [p[0] + 30, p[1]], [400, 590]]); await wait(300);
  const r = app.root.querySelector('.wheel-dock').getBoundingClientRect(); assert(r.width > r.height && r.bottom <= 600 && r.left >= 0 && r.right <= 800, JSON.stringify(r));
  app.commands.run('wheel.mode', 'compact'); await wait(300); eq(app.root.querySelectorAll('.d-cell').length, 5); assert(!strip());
  await tap(app, 'current'); assert(app.root.querySelector('.s-grid'));
  app.commands.run('wheel.mode', 'wheel'); assert(app.root.querySelector('.wheel')); assert(strip());
  await wait(360); await tap(app, 'color'); assert(app.features.color.isOpen);
  app.destroy();
});
test('muestra real cuando ink está disponible', async () => {
  const app = await ready(); let drawn = 0;
  app.kinds.register('stroke', { draw: () => drawn++, bounds: () => ({ x: 0, y: 0, w: 1, h: 1 }) });
  app.features.ink = { make: (o) => ({ type: 'stroke', ...o }) };
  app.features.wheel.openBrushes(0); await wait(200);
  eq(app.root.querySelectorAll('.b-sample').length, 3); assert(drawn >= 3, `muestras: ${drawn}`);
  app.destroy();
});
