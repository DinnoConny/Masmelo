// Pruebas de punta a punta: la aplicación real, con todos los módulos, usada como la usa su dueño.
// Un recorrido concreto: python tools/dev.py test "e2e&only=capas"

import { test, assert, eq, near } from './harness.js';
import { FEATURES } from '../main.js';
import { open, until, sleep, line, ring, path } from './e2e-driver.js';
import { png, head, text as textOf, sameItems, overlaps } from './e2e-files.js';

const only = new URLSearchParams(location.search).get('only')?.toLowerCase();
const LOADING = /\[módulo \S+\] no se pudo (cargar|iniciar)/;      // lo cuenta una sola prueba, no todas
let last = null;                                          // el recorrido anterior, por si se quedó a medias

/** Recorrido: abre la aplicación limpia, la usa y exige que la consola haya quedado en silencio. */
function journey(name, needs, fn, options) {
  if (only && !name.toLowerCase().includes(only)) return;
  test(name, async () => {
    last?.close();
    const s = last = await open(options);
    try {
      const missing = needs.filter((id) => !s.app.features[id]);
      if (missing.length) { console.error(`SALTADO «${name}»: falta ${missing.join(', ')}. ${s.errors.filter((e) => LOADING.test(e) && missing.some((id) => e.includes(`[módulo ${id}]`))).map((e) => e.slice(0, 260)).join(' ')}`); return; }
      await fn(s);
      await sleep(40);
      const bad = s.errors.filter((e) => !LOADING.test(e));
      if (bad.length) throw new Error(`la consola no está limpia:\n      ${[...new Set(bad)].join('\n      ')}`);
    } catch (err) {
      const bad = s.errors.filter((e) => !LOADING.test(e) && !err.message.includes(e));
      if (bad.length) err.message += `\n      consola: ${bad.slice(0, 4).join('\n      ')}`;
      err.stack = `${err.message}\n${(err.stack ?? '').split('\n').filter((l) => /e2e\.test\.js/.test(l)).slice(0, 3).join('\n')}`;
      throw err;
    } finally { s.close(); }
  });
}

// Zona central del lienzo, libre de paneles a 1280 × 800.
const AREA = [420, 130, 520, 560];
const brushOnly = (s, id, extra = {}) => { const b = s.app.brushes.get(id); s.app.style.select(0); s.app.style.set({ tool: 'brush', brush: id, color: '#c03028', ...b.defaults, ...extra }); };
const panelOf = (s, title) => [...s.doc.querySelectorAll('.panel')].find((p) => p.getAttribute('aria-label') === title);
async function openPanel(s, title) {
  const panel = await until(() => panelOf(s, title), `existe el panel ${title}`);
  if (panel.hidden) await s.click(new RegExp(`^${title}`), { scope: s.doc.querySelector('.topbar') });
  assert(!panel.hidden, `el botón ${title} no abre su panel`);
  await sleep(240);                                    // animación de entrada
  return panel;
}
const names = (s) => s.app.doc.layers.map((l) => l.name);
const center = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const screenBox = (s, items = s.app.selection.items()) => { const b = s.app.kinds.boundsOf(items), [x, y] = s.app.view.toScreen(b.x, b.y); return { x, y, w: b.w * s.app.view.zoom, h: b.h * s.app.view.zoom }; };

// ── 13 · Arranque y disposición ──────────────────────────────────────────────────────────────────

journey('arranque: se instalan todos los módulos sin errores', [], async (s) => {
  eq(FEATURES.filter((id) => !s.app.features[id]), [], 'módulos sin instalar:');
  eq(s.errors, [], 'errores al arrancar:');
  eq(s.all(/./, s.doc.querySelector('.topbar')).map(s.nameOf).filter((n, i, l) => l.indexOf(n) !== i), [], 'botones repetidos en la barra:');
  const ids = s.app.commands.list().flatMap((c) => s.app.commands.keysOf(c).map((k) => [k, c.id, !!c.when]));
  const clash = ids.filter(([k, id, when]) => !when && ids.some(([k2, id2, when2]) => k2 === k && id2 !== id && !when2)).map(([k, id]) => `${k} → ${id}`);
  eq(clash, [], 'teclas de fábrica repetidas:');
});

for (const [width, height] of [[1280, 800], [1000, 1600], [400, 800]]) {
  journey(`disposición a ${width}×${height}: nada se sale ni se pisa`, [], async (s) => {
    const { doc, rect } = s, bar = doc.querySelector('.topbar'), problems = [];
    await sleep(300);
    const inside = (el, what) => { const r = rect(el); if (r.left < -1 || r.top < -1 || r.right > width + 1 || r.bottom > height + 1) problems.push(`${what} se sale de la pantalla: ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`); };
    const controls = [...bar.querySelectorAll('button, input')].filter(s.visible);
    for (const b of controls) {
      inside(b, `barra: «${s.nameOf(b)}»`);
      const [x, y] = s.middle(b), top = doc.elementFromPoint(x, y);
      if (x > 0 && x < width && !(b.contains(top))) problems.push(`barra: «${s.nameOf(b)}» está debajo de ${s.describe(top)}`);
    }
    problems.push(...overlaps(controls, rect, s.nameOf).map((p) => `barra: ${p}`));
    const floating = () => [...doc.querySelectorAll('.ui-layer > *, #app > [data-ui]:not(.topbar):not(.toasts), #app > :not(.stage):not(.topbar):not(.ui-layer):not(.toasts)')].filter(s.visible).filter((el) => s.win.getComputedStyle(el).pointerEvents !== 'none');
    const label = (el) => el.getAttribute('aria-label') || el.className || el.tagName;
    for (const el of floating()) inside(el, `«${label(el)}»`);
    problems.push(...overlaps([...floating(), ...bar.children].filter(s.visible), rect, label).map((p) => `al abrir: ${p}`));
    // Cada panel, abierto solo, cabe entero y deja libre la barra.
    const panels = [...doc.querySelectorAll('.panel')], was = panels.map((p) => p.hidden);
    for (const p of panels) {
      const api = s.app.ui.panels.get([...s.app.ui.panels].find(([, v]) => v.el === p)[0]);
      panels.forEach((q) => { q.hidden = true; }); api.toggle(true); await sleep(40);
      inside(p, `panel ${label(p)}`);
      problems.push(...overlaps([p, ...[...bar.children].filter(s.visible)], rect, label));
    }
    panels.forEach((p, i) => { p.hidden = was[i]; });
    if (width >= 1000) {
      for (const p of panels) s.app.ui.panels.get([...s.app.ui.panels].find(([, v]) => v.el === p)[0]).toggle(true);
      await sleep(60);
      problems.push(...overlaps(floating(), rect, label).map((p) => `con todo abierto: ${p}`));
    }
    eq([...new Set(problems)], [], 'disposición:\n      ');
  }, { width, height });
}

// ── 1 · Dibujar ──────────────────────────────────────────────────────────────────────────────────

journey('dibujar: cada pincel deja tinta; deshacer y rehacer con el teclado', ['ink'], async (s) => {
  const { app } = s, brushes = app.brushes.list().filter((b) => !b.mask);
  assert(brushes.length >= 12, `faltan pinceles: ${brushes.map((b) => b.id)}`);
  let before = 0; const mute = [], steps = [0];
  for (const [i, b] of brushes.entries()) {
    brushOnly(s, b.id);
    const y = 170 + i * 38;
    await s.draw(b.id === 'fill' ? ring(880, y - 20, 24) : line(450, y, 820, y + 12, 12), { step: 1 });
    eq(app.doc.size, i + 1, `${b.id}: elementos`);
    const it = s.items().at(-1);
    eq([it.type, it.brush], ['stroke', b.id]);
    const now = await s.ink(...AREA);
    if (now < before + 20) mute.push(`${b.id} (${Math.round(now - before)})`);
    before = now; steps.push(now);
  }
  eq(mute, [], 'pinceles que no pintan:');
  for (let i = 0; i < brushes.length; i++) await s.key('ctrl+z');
  eq(app.doc.size, 0, 'tras deshacer todo'); near(await s.ink(...AREA), 0, 1, 'queda tinta:');
  for (let i = 0; i < brushes.length; i++) await s.key(i % 2 ? 'ctrl+y' : 'ctrl+shift+z');
  eq(app.doc.size, brushes.length); near(await s.ink(...AREA), before, before * 0.01, 'rehacer no devuelve la misma imagen:');
});

journey('dibujar: lápiz, dedo y ratón; con lápiz visto, el dedo mueve el lienzo', ['ink'], async (s) => {
  const { app } = s;
  brushOnly(s, 'fixed', { size: 6 });
  await s.draw(line(450, 200, 800, 200), { type: 'mouse' }); eq(app.doc.size, 1, 'ratón');
  await s.draw(line(450, 260, 800, 260), { type: 'touch', id: 9 }); eq(app.doc.size, 2, 'dedo antes de usar el lápiz');
  await s.draw(line(450, 320, 800, 320), { type: 'pen' }); eq(app.doc.size, 3, 'lápiz');
  await sleep(430);
  const [x0, y0] = app.view.toScreen(0, 0);
  await s.draw(line(450, 400, 550, 460), { type: 'touch', id: 9, rest: 160 });       // parado antes de soltar: sin inercia
  const [x1, y1] = app.view.toScreen(0, 0);
  eq(app.doc.size, 3, 'el dedo no dibuja'); near(x1 - x0, 100, 1); near(y1 - y0, 60, 1);
});

journey('dibujar: la presión cambia el grosor de la pluma dinámica y un toque deja un punto', ['ink'], async (s) => {
  brushOnly(s, 'dynamic', { size: 16 });
  await s.draw(line(450, 220, 850, 220, 14, 0.1)); const thin = await s.ink(...AREA);
  await s.draw(line(450, 320, 850, 320, 14, 0.95)); const thick = await s.ink(...AREA) - thin;
  assert(thick > thin * 2, `con presión ${Math.round(thick)}, sin ella ${Math.round(thin)}`);
  brushOnly(s, 'pen', { size: 8 });
  await s.tap(600, 420); eq(s.app.doc.size, 3); assert((await s.pixel(600, 420))[3] > 100, 'el punto no se ve');
});

journey('dibujar: con zoom y giro el trazo cae bajo el lápiz', ['ink'], async (s) => {
  brushOnly(s, 'fixed', { size: 3, smoothing: 0 });
  s.app.view.set({ cx: 1234, cy: -987, zoom: 3.2, rot: 0.7 });
  await s.draw(line(480, 250, 840, 520, 20));
  for (const t of [0.1, 0.5, 0.9]) assert((await s.pixel(480 + 360 * t, 250 + 270 * t))[3] > 200, `no hay tinta en ${t}`);
});

// ── 2 · Borrar ───────────────────────────────────────────────────────────────────────────────────

for (const size of [32, 120]) {
  journey(`borrar: goma de ${size} corta sin máscara y permite deshacer`, ['ink', 'eraser'], async (s) => {
    const { app } = s;
    brushOnly(s, 'fixed', { size: 24 });
    await s.draw(line(450, 300, 850, 300));
    const id = s.items()[0].id; eq((await s.pixel(650, 300))[3], 255);
    app.style.select(6); eq(app.tools.active.id, 'slice'); app.style.set({ size });
    await s.draw(line(650, 220, 650, 380), { during: async () => assert((await s.pixel(650, 300))[3] < 120, 'la goma no se ve mientras se dibuja') });
    assert((await s.pixel(650, 300))[3] < 60, `no borra: ${(await s.pixel(650, 300))[3]}`); eq((await s.pixel(480, 300))[3], 255);
    eq(app.doc.size, 2); assert(s.items().every(it => it.brush === 'fixed'));
    await s.key('ctrl+z'); eq((await s.pixel(650, 300))[3], 255, 'deshacer no devuelve lo borrado:'); assert(app.doc.get(id));
    await s.key('ctrl+y'); assert((await s.pixel(650, 300))[3] < 60);
  });
}

const twoFamilies = async (s) => {
  brushOnly(s, 'fixed', { size: 20 }); await s.draw(line(450, 250, 850, 250));
  brushOnly(s, 'marker', { size: 30, opacity: 1 }); await s.draw(line(450, 400, 850, 400));
  assert((await s.pixel(650, 250))[3] > 200 && (await s.pixel(650, 400))[3] > 200, 'los dos trazos se ven');
};
journey('borrar: con capas automáticas, la rueda y la goma del lápiz borran todo lo que tocan, en un paso', ['ink', 'layers', 'eraser'], async (s) => {
  const { app } = s; await twoFamilies(s);
  s.app.style.select(6); s.app.style.set({ size: 30 }); await s.draw(line(550, 180, 550, 480));
  eq([(await s.pixel(550, 250))[3] < 40, (await s.pixel(550, 400))[3] < 40], [true, true], 'borra [pluma, rotulador]:');
  eq(app.doc.layers.length, 2, 'no crea capas');
  await s.key('ctrl+z'); eq([(await s.pixel(550, 250))[3] > 200, (await s.pixel(550, 400))[3] > 200], [true, true], 'un solo deshacer devuelve [pluma, rotulador]:'); eq(app.doc.size, 2);
  brushOnly(s, 'fixed', { size: 20 });
  await s.draw(line(750, 180, 750, 480), { buttons: 32, button: 5 });
  eq([(await s.pixel(750, 250))[3] < 60, (await s.pixel(750, 400))[3] < 60], [true, true], 'la goma del lápiz borra [pluma, rotulador]:'); eq(app.tools.active.id, 'brush', 'vuelve a la herramienta');
});
journey('borrar: la goma respeta las capas bloqueadas', ['ink', 'layers', 'eraser'], async (s) => {
  await twoFamilies(s); await openPanel(s, 'Capas'); await s.click('Bloquear: Pluma');
  s.app.style.select(6); s.app.style.set({ size: 30 }); await s.draw(line(550, 180, 550, 480));
  assert((await s.pixel(550, 250))[3] > 200, 'borra en una capa bloqueada'); assert((await s.pixel(550, 400))[3] < 40, 'no borra en la libre');
});
journey('borrar: con capas manuales, la goma solo actúa en la activa', ['ink', 'layers', 'eraser'], async (s) => {
  const { app } = s; await twoFamilies(s); const panel = await openPanel(s, 'Capas');
  await s.check(/^Orden automático/, false, { scope: panel }); await s.click(row(panel, 'Pluma').querySelector('.layer-name')); eq(app.doc.activeLayer.name, 'Pluma');
  s.app.style.select(6); s.app.style.set({ size: 30 }); await s.draw(line(550, 180, 550, 480));
  assert((await s.pixel(550, 250))[3] < 40, 'no borra en la activa'); assert((await s.pixel(550, 400))[3] > 200, 'borra en otra capa');
});

journey('dibujar: tras tocar la respuesta a la presión en Ajustes, la presión sigue contando', ['ink', 'settings'], async (s) => {
  await s.click('Ajustes', { scope: s.doc.querySelector('.topbar') }); const card = await until(() => s.doc.querySelector('.settings-card'), 'se abre');
  await s.click('Lápiz', { scope: card });
  for (const v of [0.5, 0]) await s.setValue(/^Ajuste fino/, v, { scope: card });
  await s.click('Cerrar', { scope: card });
  brushOnly(s, 'dynamic', { size: 16 });
  await s.draw(line(450, 220, 850, 220, 14, 0.1)); const thin = await s.ink(...AREA);
  await s.draw(line(450, 320, 850, 320, 14, 0.95)); const thick = await s.ink(...AREA) - thin;
  assert(thick > thin * 2, `con la curva «Normal», mucha presión deja ${Math.round(thick)} y poca ${Math.round(thin)}`);
});

journey('borrar: cortar parte el trazo en dos', ['ink', 'eraser'], async (s) => {
  const { app } = s;
  brushOnly(s, 'pen', { size: 6 });
  await s.draw(line(450, 300, 850, 300, 30)); const id = s.items()[0].id;
  app.tools.activate('slice');
  await s.draw(line(650, 240, 650, 360));
  eq(app.doc.size, 2, 'trozos:'); eq((await s.pixel(650, 300))[3], 0); assert((await s.pixel(500, 300))[3] > 200);
  await s.key('ctrl+z'); eq(s.items().map((i) => i.id), [id]); assert((await s.pixel(650, 300))[3] > 200);
});

// ── 3 · Seleccionar ──────────────────────────────────────────────────────────────────────────────

async function picked(s, y = 360) {
  brushOnly(s, 'fixed', { size: 12 });
  await s.draw(path([560, y], [760, y], [760, y + 120], [560, y + 120]));
  await s.longPress(660, y);
  eq(s.app.selection.size, 1, 'mantener pulsado no selecciona:'); eq(s.app.tools.active?.id, 'brush', 'la herramienta vuelve sola');
  return s.items()[0];
}

journey('selección: mantener pulsado, mover, escalar y girar', ['ink', 'selection'], async (s) => {
  const { app } = s, item = await picked(s), b0 = app.kinds.bounds(item);
  // Mover desde dentro
  await s.draw(line(640, 420, 700, 380), { type: 'mouse' });
  const b1 = app.kinds.bounds(app.doc.get(item.id));
  near(b1.x - b0.x, 60, 2, 'mover x'); near(b1.y - b0.y, -40, 2, 'mover y');
  // Escalar desde la esquina inferior derecha
  const f = app.features.selection.frame, k = screenBox(s);
  const [cx, cy] = app.view.toScreen(f.cx + f.w / 2, f.cy + f.h / 2);
  await s.draw(line(cx + 8, cy + 8, cx + 8 + k.w / 2, cy + 8 + k.h / 2), { type: 'mouse' });
  const b2 = app.kinds.bounds(app.doc.get(item.id));
  near(b2.w / b1.w, 1.5, 0.08, 'escalar'); near(b2.x, b1.x, 3, 'la esquina contraria no se mueve'); assert(app.doc.get(item.id).size > 15, 'el grosor acompaña');
  await s.key('ctrl+z'); near(app.kinds.bounds(app.doc.get(item.id)).w, b1.w, 0.01, 'deshacer la escala');
  // Girar 90° con el tirador
  const g = app.features.selection.frame, [gx, gy] = app.view.toScreen(g.cx, g.cy), arm = g.h / 2 + 42;
  await s.draw(Array.from({ length: 13 }, (_, i) => [gx + arm * Math.sin((i / 12) * Math.PI / 2), gy - arm * Math.cos((i / 12) * Math.PI / 2)]), { type: 'mouse' });
  const b3 = app.kinds.bounds(app.doc.get(item.id)); near(b3.w, b1.h, 4, 'girar: ancho'); near(b3.h, b1.w, 4, 'girar: alto');
  eq(app.doc.size, 1);
  await s.tap(470, 640, { type: 'mouse' }); eq(app.selection.size, 0, 'tocar fuera deselecciona'); eq(app.doc.size, 1, 'y no dibuja');
});

journey('selección: color, tamaño y pincel desde la barra', ['ink', 'selection', 'color'], async (s) => {
  const { app } = s, item = await picked(s), now = () => app.doc.get(item.id);
  const bar = await until(() => { const b = s.doc.querySelector('.sel-bar'); return b && !b.hidden && b; }, 'aparece la barra de selección');
  await s.click('Cambiar pincel', { scope: bar }); await s.click('Rotulador'); eq(now().brush, 'marker');
  await until(() => s.find('Tamaño, opacidad y suavizado', bar), 'sigue la barra');
  await s.click('Tamaño, opacidad y suavizado', { scope: bar });
  const tune = await until(() => s.doc.querySelector('.popover'), 'se abre la tarjeta');
  await s.setValue(/^Tamaño/, 0.6, { scope: tune }); assert(now().size !== item.size, 'el tamaño no cambia');
  await s.setValue(/^Opacidad/, 0.5, { scope: tune }); near(now().opacity, 0.5, 0.01);
  await s.key('Escape'); eq(s.doc.querySelector('.popover'), null, 'Esc cierra la tarjeta'); eq(app.selection.size, 1, 'Esc no quita la selección a la vez');
  await s.click('Color', { scope: bar });
  const card = await until(() => s.doc.querySelector('.cw'), 'se abre el color'); await sleep(260);
  // Una celda de la carta; el hueco del centro la cierra.
  const was = now().color, [cx, cy] = s.middle(await until(() => s.doc.querySelector('.cw-dot-own'), 'el centro de la carta'));
  for (let d = 300; d < 440 && now().color === was; d += 35) for (let a = 0; a < 6.2 && now().color === was && s.doc.querySelector('.cw'); a += 0.7) {
    const x = cx + d * Math.cos(a), y = cy + d * Math.sin(a), on = s.doc.elementFromPoint(x, y);
    if (!on?.closest('.cw-surface')) continue;
    for (const type of ['pointerdown', 'pointerup']) on.dispatchEvent(new s.win.PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerdown' ? 1 : 0, clientX: x, clientY: y }));
    await sleep(20);
  }
  assert(now().color !== was, 'tocar la carta no cambia el color');
  if (!s.doc.querySelector('.cw')) { await s.click('Color', { scope: bar }); await until(() => s.doc.querySelector('.cw'), 'se vuelve a abrir el color'); await sleep(260); }
  await s.click('Recientes y paletas', { scope: s.doc.querySelector('.cw') }); const hex = await until(() => s.find('Color en hexadecimal'), 'el código del color');
  hex.focus(); await s.type('#1133aa', { replace: true }); hex.dispatchEvent(new s.win.Event('change', { bubbles: true })); await until(() => now().color === '#1133aa', 'escribir el código cambia el color');
});

journey('selección: duplicar, agrupar, desagrupar y eliminar con sus botones', ['ink', 'selection'], async (s) => {
  const { app } = s; await picked(s);
  const bar = s.doc.querySelector('.sel-bar');
  await until(() => !bar.hidden, 'aparece la barra');
  await s.click('Duplicar', { scope: bar }); eq(app.doc.size, 2); eq(app.selection.size, 1, 'queda elegida la copia');
  await s.key('ctrl+a'); eq(app.selection.size, 2, 'Ctrl+A');
  await s.click('Agrupar', { scope: bar }); const g = s.items().map((i) => i.group); assert(g[0] && g[0] === g[1], 'no quedan agrupados');
  await s.tap(470, 680, { type: 'mouse' }); eq(app.selection.size, 0);
  await s.longPress(660, 360); eq(app.selection.size, 2, 'tocar uno elige el grupo');
  await s.click('Desagrupar', { scope: bar }); eq(s.items().map((i) => i.group), [null, null]);
  await s.click('Eliminar', { scope: bar }); eq(app.doc.size, 0); await until(() => bar.hidden, 'la barra se va');
  await s.key('ctrl+z'); eq(app.doc.size, 2, 'deshacer');
});

journey('selección: lazo, Supr, copiar y pegar', ['ink', 'selection'], async (s) => {
  const { app } = s;
  brushOnly(s, 'fixed', { size: 8 });
  await s.draw(line(500, 300, 600, 300)); await s.draw(line(500, 340, 600, 340)); await s.draw(line(780, 560, 880, 560));
  await s.key('v'); eq(app.tools.active.id, 'select');
  await s.draw(ring(550, 320, 110), { type: 'mouse' }); eq(app.selection.size, 2, 'lazo:');
  await s.key('ctrl+c'); await s.key('ctrl+x'); eq(app.doc.size, 1, 'cortar');
  app.commands.run('selection.paste'); eq(app.doc.size, 3, 'pegar');
  await s.key('Delete'); eq(app.doc.size, 1, 'Supr'); await s.key('Escape'); eq(app.selection.size, 0);
});

journey('selección: cambiar de ranura en la rueda no altera lo elegido ni deja herramientas colgadas', ['ink', 'selection'], async (s) => {
  const { app } = s, item = await picked(s);
  app.style.select(3); app.style.select(0);
  eq(app.doc.get(item.id), item); eq(app.tools.active.id, 'brush');
  await s.draw(line(450, 200, 540, 200)); eq(app.doc.size, 2, 'dibujar fuera con algo elegido');
});

// ── 4 · Capas ────────────────────────────────────────────────────────────────────────────────────

async function threeLayers(s) {
  brushOnly(s, 'fixed', { size: 20 }); await s.draw(line(450, 220, 850, 220));
  brushOnly(s, 'pencil-soft', { size: 20 }); await s.draw(line(450, 320, 850, 320));
  brushOnly(s, 'marker', { size: 30 }); await s.draw(line(450, 420, 850, 420));
}
const row = (panel, name) => [...panel.querySelectorAll('.layer-row')].find((r) => r.querySelector('strong').textContent === name);
async function options(s, panel, name) {
  const r = row(panel, name), label = r.querySelector('.layer-name');
  if (label.getAttribute('aria-current') !== 'true') { await s.click(label); await sleep(330); }
  await s.click(label);
  return until(() => s.doc.querySelector('.layer-menu'), 'se abren las opciones de la capa');
}

journey('capas: automáticas por familia, ocultar, opacidad, unir, eliminar y deshacer', ['ink', 'layers'], async (s) => {
  const { app } = s; await threeLayers(s);
  eq([...names(s)].sort(), ['Lápiz', 'Pluma', 'Rotulador']); eq(app.doc.layers.map((l) => app.doc.list(l.id).length), [1, 1, 1]);
  const panel = await openPanel(s, 'Capas'); eq(panel.querySelectorAll('.layer-row').length, 3);
  await s.click('Ocultar: Pluma'); eq((await s.pixel(650, 220))[3], 0, 'oculta'); await s.click('Mostrar: Pluma'); eq((await s.pixel(650, 220))[3], 255);
  await options(s, panel, 'Pluma'); await s.setValue(/^Opacidad/, 0.5, { scope: s.doc.querySelector('.layer-menu') });
  near((await s.pixel(650, 220))[3], 128, 4, 'opacidad'); await s.key('Escape'); await s.key('ctrl+z'); eq((await s.pixel(650, 220))[3], 255, 'deshacer opacidad');
  const upper = names(s).at(-1), count = app.doc.size;
  await options(s, panel, upper); await s.click('Unir con la de abajo');
  await sleep(30); if (s.doc.querySelector('dialog[open]')) await s.click('Unir');
  eq(app.doc.layers.length, 2); eq(app.doc.size, count, 'unir no pierde elementos');
  await s.key('ctrl+z'); eq(app.doc.layers.length, 3);
  await options(s, panel, 'Lápiz'); await s.click('Eliminar', { scope: s.doc.querySelector('.layer-menu') }); eq(app.doc.size, 2); assert(!names(s).includes('Lápiz'));
  await s.click('Deshacer', { scope: s.doc.querySelector('.toasts') }); eq(app.doc.size, 3); assert(names(s).includes('Lápiz')); assert(await s.ink(450, 300, 400, 40) > 1500, 'vuelve a verse');
});

journey('capas: reordenar arrastrando cambia qué tapa a qué', ['ink', 'layers'], async (s) => {
  const { app } = s;
  brushOnly(s, 'fixed', { size: 30, color: '#ff0000' }); await s.draw(line(450, 300, 850, 300));
  brushOnly(s, 'marker', { size: 30, color: '#0000ff', opacity: 1 }); await s.draw(line(650, 220, 650, 380));
  const before = (await s.pixel(650, 300)).slice(0, 3), order = names(s), panel = await openPanel(s, 'Capas');
  const rows = [...panel.querySelectorAll('.layer-row')], [x, y] = s.middle(rows[1].querySelector('.layer-thumb')), to = s.rect(rows[0]).top - 4;
  const fire = (type, py, buttons) => (s.doc.elementFromPoint(x, py) ?? rows[1]).closest?.('.layer-row, .panel')?.dispatchEvent(new s.win.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons, clientX: x, clientY: py }));
  const from = rows[1].querySelector('.layer-thumb');
  for (const [type, py, b] of [['pointerdown', y, 1], ['pointermove', y - 10, 1], ['pointermove', (y + to) / 2, 1], ['pointermove', to, 1], ['pointerup', to, 0]]) {
    from.dispatchEvent(new s.win.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: b, clientX: x, clientY: py })); await sleep(10);
  }
  eq(names(s), [...order].reverse(), 'orden:');
  const after = (await s.pixel(650, 300)).slice(0, 3); assert(before.join() !== after.join(), 'el cruce no cambia de color');
  eq(app.doc.settings.autoLayers, false, 'pasa a orden manual'); await s.key('ctrl+z'); eq(names(s), order); eq(app.doc.settings.autoLayers, true);
});

// ── 5 · Precisión ────────────────────────────────────────────────────────────────────────────────

journey('precisión: cuadrícula visible y ajuste a sus cruces', ['ink', 'grid'], async (s) => {
  const { app } = s, clean = await s.ink(...AREA, '.cv-paper'), panel = await openPanel(s, 'Precisión');
  const look = () => { const c = app.stage.querySelector('.cv-paper'), d = c.getContext('2d').getImageData(500, 200, 200, 200).data, set = new Set(); for (let i = 0; i < d.length; i += 4) set.add(`${d[i]},${d[i + 1]},${d[i + 2]}`); return set.size; };
  await app.scene.settled(); const plain = look();
  await s.check(/^Cuadrícula/, true, { scope: panel }); await app.scene.settled(); await sleep(40); assert(look() > plain, 'la cuadrícula no se ve'); assert(clean > 0);
  await s.check(/^Ajuste/, true, { scope: panel });
  await s.click('Opciones de Cuadrícula', { scope: panel }); await s.click('Cuadriculada', { scope: panel }).catch(async () => s.click(/cuadr|milim/i, { scope: panel.querySelector('.grid-types') }));
  brushOnly(s, 'fixed', { size: 4, smoothing: 0 });
  await s.draw(line(463, 247, 781, 255, 30));
  const p = s.items()[0].points, n = p.length, c = app.features.grid.settings();
  const ys = new Set(p.filter((_, i) => i % 6 === 1).map((v) => Math.round(v * 100) / 100)); eq(ys.size, 1, `el trazo no queda recto sobre la cuadrícula (${[...ys].slice(0, 5)}):`);
  const step = c.spacing / 1, off = (v, o) => { const r = (((v - o) % step) + step) % step, k = step / (c.divisions || 1), q = r % k; return Math.min(q, k - q); };
  near(off(p[1], c.y), 0, 0.05, `y=${p[1]} fuera de la cuadrícula ${JSON.stringify(c)}`); near(off(p[n - 6], c.x), 0, 0.05, 'el final no cae en una línea');
});

journey('precisión: la guía de línea endereza el trazo cercano', ['ink', 'guides'], async (s) => {
  const { app } = s; app.features.guides.show('line'); await sleep(60);
  const g = app.features.guides.active(); assert(g, 'no hay guía activa');
  brushOnly(s, 'fixed', { size: 4, smoothing: 0 });
  // Busca dónde está la guía pintada y traza a su lado con pulso tembloroso.
  const wobble = s.guideTrace?.(g) ?? line(480, 400, 800, 400, 30).map(([x, y], i) => [x, y + (i % 2 ? 5 : -5)]);
  await s.draw(wobble); eq(app.doc.size, 1);
  const p = s.items()[0].points, n = p.length, [ax, ay, bx, by] = [p[0], p[1], p[n - 6], p[n - 5]], l = Math.hypot(bx - ax, by - ay);
  let worst = 0; for (let i = 0; i < n; i += 6) worst = Math.max(worst, Math.abs((bx - ax) * (p[i + 1] - ay) - (by - ay) * (p[i] - ax)) / l);
  assert(worst < 0.6, `el trazo se aparta ${worst.toFixed(1)} de la recta; guía ${JSON.stringify(g).slice(0, 200)}`);
  app.features.guides.hide(); eq(app.features.guides.active(), null);
});

for (const [shape, pts, test_] of [
  ['recta', () => line(480, 300, 800, 380, 30).map(([x, y], i) => [x, y + Math.sin(i) * 3]), (o) => { const [a, b, c, d] = [o[0], o.at(-1), o[Math.floor(o.length / 2)], 0]; return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]) + d < 1; }],
  ['círculo', () => ring(640, 380, 110, 40).map(([x, y], i) => [x + Math.sin(i * 2) * 3, y + Math.cos(i * 3) * 3]), (o) => { const cx = (Math.min(...o.map((p) => p[0])) + Math.max(...o.map((p) => p[0]))) / 2, cy = (Math.min(...o.map((p) => p[1])) + Math.max(...o.map((p) => p[1]))) / 2, r = o.map(([x, y]) => Math.hypot(x - cx, y - cy)); return Math.max(...r) - Math.min(...r) < 2; }],
]) {
  journey(`precisión: quedarse quieto al final convierte el trazo en ${shape}`, ['ink', 'guides'], async (s) => {
    brushOnly(s, 'fixed', { size: 4 });
    await s.draw(pts(), { step: 6, rest: 800 }); eq(s.app.doc.size, 1);
    const o = s.app.kinds.outline(s.items()[0]); assert(test_(o), `no es una ${shape} limpia`);
    await s.key('ctrl+z'); eq(s.app.doc.size, 0, 'se deshace de una vez');
  });
}

// ── 6 · Medidas ──────────────────────────────────────────────────────────────────────────────────

journey('medidas: activar, cambiar la unidad y fijar una etiqueta', ['ink', 'selection', 'grid', 'measure'], async (s) => {
  const { app } = s, panel = await openPanel(s, 'Precisión');
  await s.check(/^Medidas/, true, { scope: panel }); eq(app.doc.settings.units?.on, true);
  await s.click('Opciones de Medidas', { scope: panel });
  await s.setValue('Unidad', 'cm', { scope: panel }); eq(app.features.measure.format(96).replace(/\s/g, ' '), '2,54 cm');
  near(app.features.measure.parse('2,54 cm'), 96, 0.01);
  await s.setValue('Unidad', 'in', { scope: panel }); assert(/^1\b/.test(app.features.measure.format(96)), app.features.measure.format(96));
  await s.setValue('Unidad', 'mm', { scope: panel });
  brushOnly(s, 'fixed', { size: 6, smoothing: 0 });
  await s.draw(line(470, 300, 662, 300, 20)); await s.longPress(560, 300); eq(app.selection.size, 1);
  const tag = await until(() => (app.features.measure.tags ?? app.features.measure).list?.().find((t) => /length|w/.test(t.measure)), 'hay cotas en la selección', 800).catch(() => null);
  if (tag) {
    assert(/50[,.]8/.test(tag.text), `la cota dice ${tag.text}`);
    await s.tap(tag.x, tag.y, { type: 'mouse' }); const label = s.items().find((i) => i.type === 'label'); assert(label, 'tocar la cota no la fija');
    assert(await s.ink(...AREA) > 0);
  }
  await s.key('m'); eq(app.doc.settings.units.on, false, 'la tecla M');
});

// ── 7 · Objetos ──────────────────────────────────────────────────────────────────────────────────

journey('objetos: buscar, insertar, mover y deshacer en un paso', ['ink', 'objects', 'selection'], async (s) => {
  const { app } = s, panel = await openPanel(s, 'Objetos');
  await s.click('Buscar objetos', { scope: panel }); await s.type('silla'); eq(app.tools.active?.id, 'brush', 'escribir no cambia de herramienta');
  await s.click(/^Insertar /, { scope: panel });
  await until(() => !s.visible(panel), 'Objetos se cierra al insertar');
  eq(app.tools.active.id, 'edit');
  eq(s.doc.querySelector('.bar-end [aria-label="Editar"]').getAttribute('aria-pressed'), 'true');
  const n = app.doc.size; assert(n > 0, 'no se inserta nada'); eq(app.selection.size, n); eq(new Set(s.items().map((i) => i.group)).size, 1); assert(await s.ink(0, 60, 1280, 740) > 50, 'no se ve');
  const b0 = app.kinds.boundsOf(s.items()), [cx, cy] = app.view.toScreen(...center(b0));
  const ox = cx - b0.w * 0.25, oy = cy - b0.h * 0.25;              // el centro es del pivote
  await s.draw(line(ox, oy, ox - 50, oy + 30), { type: 'mouse' }); near(app.kinds.boundsOf(s.items()).w, b0.w, 0.5, `arrastrar desde dentro cambia el ancho (caja ${Math.round(b0.w)}×${Math.round(b0.h)})`);
  near(app.kinds.boundsOf(s.items()).x - b0.x, -50, 2, 'mover el objeto');
  app.stage.focus(); await s.key('ctrl+z'); near(app.kinds.boundsOf(s.items()).x, b0.x, 0.01, 'deshacer el movimiento');
  await s.key('ctrl+z'); eq(app.doc.size, 0, 'deshacer la inserción de una vez:');
});

journey('barra derecha: cambiar de panel cierra el anterior y permite volver al pincel', ['objects', 'grid', 'layers', 'images', 'wheel', 'selection', 'text'], async (s) => {
  const scope = s.doc.querySelector('.bar-end');
  const click = (name) => s.click(name, { scope, pointerType: 'pen' });
  const opened = () => [...s.app.ui.panels.values()].filter((p) => p.open).map((p) => p.el.getAttribute('aria-label'));
  await click('Capas'); eq(opened(), ['Capas']);
  await click('Precisión'); eq(opened(), ['Precisión']);
  await click(/^Objetos/); eq(opened(), ['Objetos']);
  await click(/^Objetos/); eq(opened(), []);
  await click('Capas'); await click('Importar'); eq(opened(), []);
  await click('Precisión'); assert(!s.doc.querySelector('.popover')); eq(opened(), ['Precisión']);
  await click('Texto'); eq(opened(), []); eq(s.app.tools.active.id, 'text');
  await click('Texto'); eq(s.app.tools.active.id, 'brush');
  await s.key('o'); eq(opened(), ['Objetos']);
  await s.key('shift+l'); eq(opened(), ['Capas']);
}, { width: 1000, height: 800 });

journey('diagrama: anclar, exportar, reabrir en hoja punteada y mover con historial', ['ink', 'objects', 'selection', 'grid', 'gallery', 'export'], async (s) => {
  const { app } = s, { objects, gallery, grid } = app.features;
  await s.key('alt+g');
  assert(grid.settings().on && grid.settings().type === 'dot', 'hoja punteada');
  const put = (slug, x) => objects.insert(slug, app.view.toWorld(x, 400));
  const left = put('formas/rectangulo', 420), right = put('formas/circulo', 900);
  const arrow = put('flechas/flecha', 650);
  const ends = () => objects.endpoints(arrow.map(app.doc.get));
  const at = (ids, port) => objects.anchors().find((p) => p.port === port && ids.includes(p.id));
  const attach = async (end, target) => {
    const from = app.view.toScreen(...ends()[end]), to = app.view.toScreen(target.x, target.y);
    await s.draw(line(...from, ...to), { type: 'mouse' });
    near(ends()[end][0], target.x, 0.01);
  };
  await attach(0, at(left, 1)); await attach(1, at(right, 3));
  const before = s.items(), id = app.doc.meta.id;
  const file = await app.features.export.render({ format: 'masmelo' });
  await gallery.importFile(file);
  await s.arrived();
  assert(id !== app.doc.meta.id); sameItems(s.items(), before);
  assert(grid.settings().on && grid.settings().type === 'dot');
  const [a, b] = ends();
  app.selection.set(right);
  app.features.selection.transform([1, 0, 0, 1, 0, 60]);
  near(ends()[1][1], b[1] + 60); near(ends()[0][1], a[1]);
  app.doc.undo(); near(ends()[1][1], b[1]); sameItems(s.items(), before);
  app.doc.redo(); near(ends()[1][1], b[1] + 60);
});

journey('objetos: guardar la selección en un paquete propio', ['ink', 'objects', 'selection'], async (s) => {
  await picked(s); const bar = s.doc.querySelector('.sel-bar'); await until(() => !bar.hidden, 'aparece la barra');
  const direct = s.find('Guardar como objeto', bar);
  if (direct) await s.click(direct); else { await s.click('Más acciones', { scope: bar }); await s.click('Guardar como objeto'); }
  await until(() => s.doc.querySelector('dialog[open], .popover') || s.app.features.objects.export().packs.length, 'pregunta dónde guardarlo');
});

// ── 8 · Texto ────────────────────────────────────────────────────────────────────────────────────

for (const width of [400, 1000, 1280]) {
  journey(`edición directa a ${width}: escribir, mover al primer gesto y corregir desde la derecha`, ['ink', 'wheel', 'selection', 'text'], async (s) => {
    const { app } = s, scope = s.doc.querySelector('.topbar .bar-end');
    const button = (name) => s.click(name, { scope, pointerType: 'pen' });
    const x = width / 2 - 80, y = 420;
    await button('Texto'); eq(app.tools.active.id, 'text');
    await s.draw(line(x, y, x + 160, y), { type: 'pen' });
    await s.type('Nota');
    await button('Editar'); eq(app.tools.active.id, 'edit');
    const [before] = s.items();
    eq(before.text, 'Nota'); near(before.width * app.view.zoom, 160, 1);
    await s.draw(line(x + 15, y + 12, x + 45, y + 92), { type: 'pen' });
    const [after] = s.items();
    near((after.m[5] - before.m[5]) * app.view.zoom, 80, 1);
    await s.tap(x + 60, y + 92, { type: 'pen' });
    eq(app.features.text.editing, before.id);
    await s.type(' final'); await s.key('Escape');
    eq(s.items().map((it) => it.text), ['Nota final']);
    await button('Editar'); eq(app.tools.active.id, 'brush');
    eq(app.selection.size, 0);
  }, { width, height: 800 });
}

journey('texto: crear, escribir sin disparar atajos, editar con doble toque y deshacer', ['text', 'selection', 'ink'], async (s) => {
  const { app } = s;
  await s.key('t'); eq(app.tools.active.id, 'text');
  await s.tap(520, 300, { type: 'mouse' }); eq(s.doc.activeElement.tagName, 'TEXTAREA', 'foco:');
  const prefs = JSON.stringify(app.doc.settings), open0 = [...s.doc.querySelectorAll('.panel')].map((p) => p.hidden).join();
  await s.type('hola grupo MTV o 1 2\nlínea');
  eq(app.tools.active.id, 'text', 'los atajos no actúan'); eq(JSON.stringify(app.doc.settings), prefs); eq([...s.doc.querySelectorAll('.panel')].map((p) => p.hidden).join(), open0);
  await s.key('Escape'); eq(app.doc.size, 1); const it = s.items()[0]; eq([it.type, it.text], ['text', 'hola grupo MTV o 1 2\nlínea']);
  assert(await s.ink(500, 270, 420, 120) > 80, 'el texto no se ve');
  await s.key('v'); await s.tap(545, 300, { type: 'mouse' }); await sleep(60); await s.tap(545, 300, { type: 'mouse' });
  await until(() => s.doc.activeElement.tagName === 'TEXTAREA', 'doble toque abre el texto', 800);
  await s.type(' más'); await s.tap(480, 640, { type: 'mouse' }); eq(s.items().map((i) => i.text), ['hola grupo MTV o 1 2\nlínea más']);
  app.stage.focus(); await s.key('ctrl+z'); eq(s.items()[0].text, it.text); await s.key('ctrl+z'); eq(app.doc.size, 0);
});

// ── 9 · Importar y exportar ──────────────────────────────────────────────────────────────────────

async function sample(s) {
  await s.drop([await png(160, 100)], 700, 560); await until(() => s.items().some((i) => i.type === 'image'), 'entra la imagen', 4000);
  s.app.selection.clear();
  brushOnly(s, 'pen', { size: 6 }); await s.draw(line(470, 200, 820, 260));
  brushOnly(s, 'marker', { size: 24 }); await s.draw(line(470, 320, 820, 320));
  s.app.style.select(6); s.app.style.set({ size: 30 }); await s.draw(line(640, 280, 640, 360));
  brushOnly(s, 'fixed', { size: 4 });
}

journey('importar: un PNG soltado en el lienzo queda en «Imágenes», debajo, y se ve', ['images', 'ink'], async (s) => {
  const { app } = s; brushOnly(s, 'fixed', { size: 10 }); await s.draw(line(450, 250, 850, 250));
  await s.drop([await png(160, 100, '#20a040')], 650, 420); const it = await until(() => s.items().find((i) => i.type === 'image'), 'entra la imagen', 4000);
  eq([it.w, it.h], [160, 100]); near(app.view.toScreen(...center(app.kinds.bounds(it)))[0], 650, 1);
  const p = await until(async () => { const q = await s.pixel(650, 420); return q[3] > 200 && q; }, 'se ve la imagen'); near(p[1], 160, 6, 'color');
  eq(names(s)[0], 'Imágenes'); eq(app.selection.ids, [it.id]); app.stage.focus(); await s.key('ctrl+z'); eq(app.doc.size, 1);
});

for (const [format, ext, check] of [
  ['PNG', 'png', async (b) => { eq(await head(b, 4), '89504e47'); const m = await createImageBitmap(b); assert(m.width > 100, 'tamaño'); }],
  ['JPG', 'jpg', async (b) => { eq(await head(b, 3), 'ffd8ff'); await createImageBitmap(b); }],
  ['SVG', 'svg', async (b) => { const d = new DOMParser().parseFromString(await textOf(b), 'image/svg+xml'); eq(d.querySelector('parsererror')?.textContent ?? null, null); assert(d.querySelectorAll('path').length >= 2 && d.querySelector('image'), 'faltan trazos o la imagen'); }],
  ['PDF', 'pdf', async (b) => { const t = await textOf(b, 'latin1'); assert(t.startsWith('%PDF-') && /%%EOF\s*$/.test(t), 'cabecera o final'); }],
  ['PSD', 'psd', async (b) => { eq(await head(b, 6), '384250530001'); }],
  ['DXF', 'dxf', async (b) => { const t = await textOf(b); assert(/SECTION/.test(t) && /EOF\s*$/.test(t) && /POLYLINE|LINE|SPLINE/.test(t), 'estructura'); }],
]) {
  journey(`exportar: ${format} desde el diálogo`, ['export', 'images', 'eraser', 'ink'], async (s) => {
    await sample(s); s.app.stage.focus();
    await s.click('Exportar', { scope: s.doc.querySelector('.topbar') }); const dialog = await until(() => s.doc.querySelector('dialog[open]'), 'se abre el diálogo');
    await s.click(format, { scope: dialog }); await s.click('Todo el dibujo', { scope: dialog });
    const file = await s.downloaded(() => s.click('Descargar', { scope: dialog }));
    assert(file.name.endsWith(`.${ext}`), file.name); assert(file.blob.size > 200, `solo ${file.blob.size} bytes`); await check(file.blob);
    await until(() => !s.doc.querySelector('dialog[open]'), 'el diálogo se cierra');
  });
}

journey('exportar: copia .masmelo y volver a abrirla con los mismos elementos', ['export', 'images', 'eraser', 'ink', 'gallery'], async (s) => {
  const { app } = s; await sample(s); app.stage.focus();
  const before = s.items(), layers = app.doc.layers.map(({ name, auto, opacity }) => ({ name, auto, opacity })), id = app.doc.meta.id;
  await s.click('Exportar', { scope: s.doc.querySelector('.topbar') }); const dialog = await until(() => s.doc.querySelector('dialog[open]'), 'se abre el diálogo');
  await s.click(/masmelo/i, { scope: dialog }); const { name, blob } = await s.downloaded(() => s.click('Descargar', { scope: dialog }));
  assert(name.endsWith('.masmelo'), name); await until(() => !s.doc.querySelector('dialog[open]'), 'se cierra');
  await s.drop([new File([blob], name, { type: blob.type })], 650, 420);
  await until(() => app.doc.meta.id !== id, 'se abre como dibujo nuevo', 4000);
  sameItems(s.items(), before); eq(app.doc.layers.map(({ name: n, auto, opacity }) => ({ name: n, auto, opacity })), layers);
  const img = s.items().find((i) => i.type === 'image'); assert(await app.assets.blob(img.asset), 'la imagen no está guardada');
});

// ── 11 · Ajustes ─────────────────────────────────────────────────────────────────────────────────

journey('ajustes: todas las pestañas se abren y tienen contenido', ['settings'], async (s) => {
  await s.click('Ajustes', { scope: s.doc.querySelector('.topbar') }); const card = await until(() => s.doc.querySelector('.settings-card'), 'se abre');
  const tabs = [...card.querySelectorAll('[role="tab"]')].map(s.nameOf); eq(tabs, ['Lienzo', 'Interacción', 'Lápiz', 'Atajos', 'Aplicación', 'Ayuda']);
  for (const t of tabs) {
    await s.click(t, { scope: card }); await sleep(20); const body = card.querySelector('[role="tabpanel"]');
    assert(body.textContent.trim().length > 40, `${t} está vacía`); assert(!/no se pudo mostrar/.test(body.textContent), `${t} tiene una sección rota`);
    assert(body.scrollWidth <= body.clientWidth + 1, `${t} se desborda a lo ancho: ${body.scrollWidth} > ${body.clientWidth}`);
  }
  await s.key('Escape'); assert(!s.doc.querySelector('.settings-card'), 'Esc no cierra Ajustes después de pulsar una pestaña');
});

journey('ajustes: cambiar una tecla funciona y sobrevive a la recarga', ['settings', 'ink'], async (s) => {
  await s.click('Ajustes', { scope: s.doc.querySelector('.topbar') }); const card = await until(() => s.doc.querySelector('.settings-card'), 'se abre');
  await s.click('Atajos', { scope: card }); await s.click('Buscar atajos', { scope: card }); await s.type('deshacer');
  await s.click(/^Atajo de Deshacer:/, { scope: card }); await s.key('j'); await sleep(20); await s.click('Cerrar', { scope: card });
  const use = async (q) => { brushOnly(q, 'fixed', { size: 6 }); await q.draw(line(450, 300, 800, 300)); eq(q.app.doc.size, 1); await q.key('ctrl+z'); eq(q.app.doc.size, 1, 'la tecla antigua ya no vale'); await q.key('j'); eq(q.app.doc.size, 0, 'la nueva tecla'); };
  await use(s); const again = await s.reload(); await use(again);
  eq(again.errors.filter((e) => !LOADING.test(e)), [], 'consola tras recargar:');
});

journey('ajustes: papel y mesa de trabajo cambian el lienzo', ['settings'], async (s) => {
  await s.click('Ajustes', { scope: s.doc.querySelector('.topbar') }); const card = await until(() => s.doc.querySelector('.settings-card'), 'se abre');
  await s.click('Lienzo', { scope: card }); const bg = s.app.doc.settings.background, cards = [...card.querySelectorAll('.paper-card')].filter((c) => c.getAttribute('aria-pressed') !== 'true');
  for (const c of cards.slice(0, 3)) { await s.click(s.nameOf(c), { scope: card }); if (s.app.doc.settings.background !== bg) break; } assert(s.app.doc.settings.background !== bg || s.app.doc.settings.paper !== 'plain', 'el papel no cambia');
  await s.click('A4', { scope: card }); assert(s.app.doc.settings.artboard?.w > 100, 'no hay mesa'); await s.click('Infinito', { scope: card }); eq(s.app.doc.settings.artboard, null);
});

// ── 12 · Gestos ──────────────────────────────────────────────────────────────────────────────────

journey('gestos: toques con dos y tres dedos, pellizco y giro', ['ink'], async (s) => {
  const { app } = s; brushOnly(s, 'fixed', { size: 6 }); await s.draw(line(450, 220, 800, 220)); await sleep(430);
  await s.fingers([[[600, 400]], [[700, 420]]]); eq(app.doc.size, 0, 'dos dedos deshacen'); await sleep(40);
  await s.fingers([[[600, 400]], [[700, 420]], [[650, 480]]]); eq(app.doc.size, 1, 'tres dedos rehacen'); await sleep(40);
  const k = 16, t = (i) => i / k, at = app.view.toWorld(650, 400);
  await s.fingers([Array.from({ length: k + 1 }, (_, i) => [600 - 100 * t(i), 400]), Array.from({ length: k + 1 }, (_, i) => [700 + 100 * t(i), 400])]);
  assert(app.view.zoom > 2.2 && app.view.zoom < 3.2, `zoom ${app.view.zoom}`); near(app.view.rot, 0, 0.001); const q = app.view.toScreen(...at); near(q[0], 650, 6); near(q[1], 400, 6);
  const arc = (phase) => Array.from({ length: k + 1 }, (_, i) => [650 + 120 * Math.cos(phase + t(i) * 0.8), 400 + 120 * Math.sin(phase + t(i) * 0.8)]);
  await s.fingers([arc(Math.PI), arc(0)]); assert(app.view.rot > 0.4 && app.view.rot < 0.85, `giro ${app.view.rot}`);
  eq(app.doc.size, 1, 'los gestos no dibujan'); await s.key('ctrl+0'); await until(() => app.view.zoom === 1 && app.view.rot === 0, 'Ctrl+0 vuelve al 100 %');
});

journey('gestos: la palma y el segundo dedo no dejan trazos; rueda y espacio mueven la vista', ['ink'], async (s) => {
  const { app } = s; brushOnly(s, 'fixed', { size: 6 });
  await s.fingers([line(500, 300, 560, 340, 8), line(700, 300, 760, 340, 8)]); eq(app.doc.size, 0); near(app.view.toScreen(0, 0)[0], 690, 14, `dos dedos desplazan ${JSON.stringify(app.view.get())}`);
  const reset = async () => { await s.key('ctrl+0'); await until(() => app.view.zoom === 1, 'Ctrl+0 vuelve al 100 %'); };
  await reset(); await s.wheel(650, 400, -300); await until(() => app.view.zoom > 1.2, 'la rueda amplía'); await sleep(250); await reset(); await sleep(60);
  const x = app.view.toScreen(0, 0)[0]; app.stage.focus();
  app.stage.dispatchEvent(new s.win.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })); await s.draw(line(500, 300, 600, 300), { type: 'mouse' });
  app.stage.dispatchEvent(new s.win.KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true })); near(app.view.toScreen(0, 0)[0] - x, 100, 1, 'espacio y arrastrar'); eq(app.doc.size, 0);
});

// ── 1 · La rueda ─────────────────────────────────────────────────────────────────────────────────

const wheelOf = (s) => until(() => s.doc.querySelector('.wheel, .wheel-dock'), 'está la rueda');
journey('rueda: elegir ranura, cambiar de pincel, grosor y color con sus piezas, y dibujar', ['ink', 'eraser', 'wheel', 'color'], async (s) => {
  const { app } = s, wheel = await wheelOf(s); await sleep(200);
  await s.click(/^Ranura 4:/, { scope: wheel }); eq(app.style.index, 3);
  await s.click(/^Ranura 4:/, { scope: wheel }); const menu = await until(() => s.doc.querySelector('.popover'), 'tocarla otra vez abre los pinceles');
  const missing = app.brushes.list().filter((b) => !s.find(b.name, menu)).map((b) => b.name); eq(missing, [], 'pinceles que no salen en el menú:');
  await s.click('Pluma fuente', { scope: menu }); eq([app.style.get().brush, app.tools.active.id], ['fountain', 'brush']); assert(!s.doc.querySelector('.popover'), 'el menú no se cierra');
  await s.click(/^(Grosor|Tamaño)/, { scope: wheel });
  const card = await until(() => s.doc.querySelector('.popover'), 'se abre el grosor'), size = app.style.get().size;
  await s.setValue(/^(Grosor|Tamaño)/, 0.7, { scope: card.querySelector('.slider') }); assert(app.style.get().size > size, 'el grosor no sube'); await s.key('Escape');
  await s.click(/^Color #/, { scope: wheel }); await until(() => s.doc.querySelector('.cw'), 'se abre el color'); await sleep(260); await s.key('Escape'); await until(() => !s.doc.querySelector('.cw'), 'Esc cierra el color');
  await s.draw(line(560, 420, 880, 480)); const it = s.items()[0]; eq([it.brush, it.size, it.color], ['fountain', app.style.get().size, app.style.get().color]);
  await s.click('Deshacer', { scope: wheel }); eq(app.doc.size, 0); await s.click('Rehacer', { scope: wheel }); eq(app.doc.size, 1);
  await s.key('1'); eq(app.style.index, 0, 'tecla 1'); await s.key('e'); eq(app.style.get().tool, 'slice', 'tecla E'); await s.key('e'); eq(app.style.index, 0);
});

journey('rueda: arrastrar una pieza de valor lo cambia sin dibujar y la forma elegida se recuerda', ['ink', 'wheel'], async (s) => {
  const { app } = s, wheel = await wheelOf(s), size = app.style.get().size;
  await s.dragUI(await until(() => s.find(/^(Grosor|Tamaño)/, wheel), 'la pieza de grosor'), 90, 0); assert(app.style.get().size > size, 'arrastrar no cambia el grosor'); eq(app.doc.size, 0);
  const now = app.style.get(); app.features.wheel.setMode('toolbar'); await sleep(60); assert(s.doc.querySelector('.wheel-dock'), 'no cambia a barra');
  const again = await s.reload(); await until(() => again.doc.querySelector('.wheel-dock'), 'la barra tras recargar'); eq(again.app.style.get(), now, 'el estilo tras recargar');
});

// ── 10 · Galería y guardado ──────────────────────────────────────────────────────────────────────

const bare = (list) => [...list].map(({ id, type, brush, z }) => `${id} ${type} ${brush} ${z}`).sort();
const gallery = async (s) => { await s.click('Galería', { scope: s.doc.querySelector('.topbar') }); const g = await until(() => { const d = s.doc.querySelector('.gs'); return d && !d.hidden && s.visible(d) && d; }, 'se abre la galería'); await s.arrived(); return g; };
const closed = async (s) => { await until(() => { const d = s.doc.querySelector('.gs'); return !d || d.hidden; }, 'la galería se cierra'); await s.arrived(); };

journey('guardado: dibujar, recargar en el acto y seguir donde estaba, imágenes incluidas', ['ink', 'gallery', 'images', 'text'], async (s) => {
  const { app } = s; brushOnly(s, 'pen', { size: 6 }); await s.draw(line(470, 200, 820, 260));
  await s.drop([await png(160, 100, '#20a040')], 650, 480); await until(() => app.doc.size === 2 && app.selection.size === 1, 'entra la imagen y queda elegida', 4000); app.selection.clear(); await sleep(60);
  app.stage.focus(); await s.key('t'); await s.tap(520, 340, { type: 'mouse' }); await s.type('Ñandú'); await s.key('Escape');
  brushOnly(s, 'marker', { size: 20 }); await s.draw(line(470, 620, 820, 620));
  const was = s.items(), layers = names(s), id = app.doc.meta.id;
  const again = await s.reload();                              // sin esperar al guardado
  eq(again.app.doc.meta.id, id, 'abre el mismo dibujo'); sameItems(again.items(), was); eq(names(again), layers);
  await until(async () => { const p = await again.pixel(650, 480); return p[1] > 120 && p[3] > 200; }, 'la imagen se ve tras recargar', 3000);
  eq(again.app.doc.canUndo, false); eq(again.errors.filter((e) => !LOADING.test(e)), [], 'consola tras recargar:');
});

journey('galería: crear, cambiar nombre, alternar entre dibujos y que todo siga tras recargar', ['ink', 'gallery'], async (s) => {
  const { app } = s; brushOnly(s, 'fixed', { size: 6 }); await s.draw(line(470, 200, 820, 260)); await s.draw(line(470, 300, 820, 300));
  const first = app.doc.meta.id, a = bare(s.items());
  await s.click('Nombre del dibujo', { scope: s.doc.querySelector('.topbar') }); await s.type('Casa grande 2', { replace: true }); await s.key('Enter'); await until(() => app.doc.meta.name === 'Casa grande 2', 'cambia el nombre'); eq(app.tools.active.id, 'brush');
  let g = await gallery(s); await until(() => s.find(/^Casa grande 2,/, g), 'la tarjeta con su nombre');
  await s.click('Nuevo dibujo', { scope: g }); await closed(s); await until(() => app.doc.meta.id !== first && app.doc.size === 0, 'dibujo nuevo vacío');
  const second = app.doc.meta.id; await s.draw(line(600, 500, 900, 560)); const b = bare(s.items());
  g = await gallery(s); await s.click(/^Casa grande 2,/, { scope: g }); await closed(s); await until(() => app.doc.meta.id === first, 'vuelve al primero'); eq(bare(s.items()), a); eq(app.doc.canUndo, false, 'el historial no cruza dibujos');
  const again = await s.reload(); eq([again.app.doc.meta.id, again.app.doc.meta.name], [first, 'Casa grande 2']); eq(bare(again.items()), a);
  g = await gallery(again); const cards = [...g.querySelectorAll('.gs-tile[data-id]')].filter(again.visible); eq(cards.length, 2, 'dibujos en la galería:');
  await again.click(cards.find((c) => c.dataset.id === second).querySelector('.gs-open')); await closed(again); await until(() => again.app.doc.meta.id === second, 'abre el segundo'); eq(bare(again.items()), b);
  eq(again.errors.filter((e) => !LOADING.test(e)), [], 'consola tras recargar:');
});

journey('galería: con ella abierta, las teclas no tocan el dibujo', ['ink', 'gallery'], async (s) => {
  const { app } = s; brushOnly(s, 'fixed', { size: 6 }); await s.draw(line(470, 200, 820, 260));
  await gallery(s); await s.key('ctrl+z'); eq(app.doc.size, 1, 'Ctrl+Z con la galería abierta'); s.win.history.forward(); await closed(s); await s.key('ctrl+z'); eq(app.doc.size, 0);
});

const tiles = (s) => [...s.doc.querySelectorAll('.gs-tile[data-id]')].filter(s.visible);
const atGallery = (s) => !!s.doc.querySelector('#app.at-gallery .gs:not([hidden])');
const goBack = async (s) => { assert(s.win.history.state?.masmelo > 0, 'no hay adónde volver'); s.win.history.back(); await sleep(60); await s.arrived(); };
const stored = async (s) => (await s.app.features.gallery.lib.list()).map((d) => d.name);

journey('entrada: se abre en la galería, sin enseñar el lienzo ni crear nada', ['gallery', 'ink'], async (s) => {
  assert(atGallery(s), 'no empieza en la galería'); eq(s.win.location.hash, ''); eq(await stored(s), [], 'dibujos creados al abrir:');
  for (const q of ['.stage', '.topbar', '.ui-layer']) assert(!s.visible(s.doc.querySelector(q)), `se ve ${q}`);
  await s.click('Nuevo dibujo', { scope: s.doc.querySelector('.gs-message') }); await s.arrived(); assert(!atGallery(s)); assert(/^#d=/.test(s.win.location.hash), s.win.location.hash);
  for (const q of ['.stage', '.topbar']) assert(s.visible(s.doc.querySelector(q)), `no se ve ${q}`);
  await gallery(s); eq(s.win.location.hash, ''); eq(await stored(s), [], 'un dibujo sin tocar se descarta:');
  const again = await s.reload(); assert(atGallery(again)); eq(await stored(again), []);
}, { start: 'gallery' });

journey('entrada: la dirección dice dónde estás; recargar sigue ahí y un dibujo que no existe lleva a la galería', ['gallery', 'ink'], async (s) => {
  brushOnly(s, 'fixed', { size: 6 }); await s.draw(line(470, 200, 820, 260)); const id = s.app.doc.meta.id, hash = `#d=${id}`; eq(s.win.location.hash, hash);
  const again = await s.reload(); eq([again.win.location.hash, again.app.doc.meta.id, again.app.doc.size], [hash, id, 1]); assert(!atGallery(again));
  again.win.location.hash = '#d=noexiste'; await until(() => atGallery(again) && again.doc.querySelector('.toast.error'), 'avisa y va a la galería', 5000); await again.arrived(); eq(again.win.location.hash, ''); eq(tiles(again).length, 1);
  again.win.location.hash = hash; await sleep(60); await again.arrived(); eq([again.app.doc.meta.id, again.app.doc.size], [id, 1]);
  eq(again.errors.filter((e) => !LOADING.test(e)), [], 'consola:');
});

journey('entrada: Atrás va del dibujo a la galería y de la carpeta a la de arriba', ['gallery', 'ink'], async (s) => {
  const { lib } = s.app.features.gallery, a = await lib.createFolder({ name: 'Casa' }), b = await lib.createFolder({ name: 'Cocina', parent: a }); await sleep(60);
  const title = () => s.doc.querySelector('.gs-title h1').textContent;
  await s.click(/^Carpeta Casa/, { scope: s.doc.querySelector('.gs-body') }); await s.click(/^Carpeta Cocina/, { scope: s.doc.querySelector('.gs-body') }); eq(title(), 'Cocina'); eq(s.win.location.hash, `#f=${b}`);
  await s.click('Nuevo dibujo', { scope: s.doc.querySelector('.gs-head') }); await s.arrived(); brushOnly(s, 'fixed', { size: 6 }); await s.draw(line(470, 200, 820, 260)); eq(s.app.doc.meta.project, b, 'se crea en la carpeta:');
  await goBack(s); assert(atGallery(s)); eq(title(), 'Cocina'); eq(tiles(s).length, 1); assert(tiles(s)[0].querySelector('img').src, 'sin miniatura al volver');
  await goBack(s); eq(title(), 'Casa'); await goBack(s); eq(title(), 'Mis dibujos'); eq(s.win.location.hash, '');
}, { start: 'gallery' });

journey('entrada: el lápiz abre una tarjeta aunque tiemble', ['gallery', 'ink'], async (s) => {
  brushOnly(s, 'fixed', { size: 6 }); await s.draw(line(470, 200, 820, 260)); const id = s.app.doc.meta.id; await gallery(s);
  const on = tiles(s)[0].querySelector('.gs-open'), [x, y] = s.middle(on), fire = (type, dx, dy) => on.dispatchEvent(new s.win.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 4, pointerType: 'pen', isPrimary: true, button: type === 'pointermove' ? -1 : 0, clientX: x + dx, clientY: y + dy }));
  fire('pointerdown', 0, 0); fire('pointermove', 7, 5); await sleep(60); fire('pointermove', 9, 8); fire('pointerup', 9, 8); await closed(s); eq([s.app.doc.meta.id, s.app.doc.size], [id, 1]);
});

// ── Barridos ─────────────────────────────────────────────────────────────────────────────────────

const floatingCard = (s) => [...s.doc.querySelectorAll('.popover, .cw, dialog[open]:not(.gs), .settings-card')].find((el) => !el.hidden && s.visible(el));
async function dismiss(s) { for (let i = 0; i < 4 && floatingCard(s); i++) { await s.key('Escape'); await sleep(60); } assert(!floatingCard(s), `Esc no cierra ${s.describe(floatingCard(s))}`); }

for (const [width, height] of [[1280, 800], [1000, 1600], [400, 800]]) {
  journey(`tarjetas a ${width}×${height}: todo lo que se abre cabe en la pantalla y Esc lo cierra`, ['wheel', 'settings', 'gallery', 'export'], async (s) => {
    const problems = [], open_ = async (what, scope, name) => {
      const el = s.find(name, scope); if (!el) { problems.push(`no está ${what}`); return; }
      try { await s.click(el); } catch (err) { problems.push(err.message); return; }
      await sleep(130);
      const card = floatingCard(s); if (!card) return;
      const r = s.rect(card); if (r.left < -1 || r.top < -1 || r.right > width + 1 || r.bottom > height + 1) problems.push(`${what}: se sale ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`);
      if (card.scrollWidth > card.clientWidth + 2) problems.push(`${what}: se desborda a lo ancho ${card.scrollWidth} > ${card.clientWidth}`);
      await dismiss(s).catch((err) => { problems.push(`${what}: ${err.message}`); s.app.ui.closePopover(); });
    };
    const bar = s.doc.querySelector('.topbar'), wheel = s.doc.querySelector('.wheel, .wheel-dock');
    for (const n of ['Importar', 'Exportar', 'Ajustes']) await open_(n, bar, n);
    for (const [what, n] of [['ranura 1', /^Ranura 1:/], ['grosor', /^(Grosor|Tamaño)/], ['opacidad', /^Opacidad/], ['suavizado', /^Suavizado/], ['color', /^Color #/]]) await open_(what, wheel, n);
    eq([...new Set(problems)], [], 'tarjetas:\n      ');
  }, { width, height });
}

journey('órdenes: todas las del teclado se ejecutan sin errores, con y sin selección', ['ink', 'selection'], async (s) => {
  const { app } = s, skip = /fullscreen|^(undo|redo)$|^gallery\.(show|new)$/, ran = [];
  for (const chosen of [false, true]) {
    for (const { id } of app.commands.list()) {
      if (skip.test(id)) continue;
      if (!app.doc.size || (chosen && !app.selection.size)) { if (!app.doc.size) app.doc.commit('prueba', (tx) => app.features.ink.place(tx, app.features.ink.make({ brush: 'fixed', size: 8, points: [[0, 0], [90, 20], [150, 80]].flatMap(([x, y], i) => [x, y, 0.5, 0, 0, i * 20]) }))); if (chosen) app.selection.set(s.items().map((i) => i.id)); }
      app.commands.run(id); ran.push(id); await sleep(4);
      const before = s.errors.length; if (before) throw new Error(`«${id}» deja errores`);
      for (let i = 0; i < 3 && floatingCard(s); i++) { await s.key('Escape'); await sleep(5); }
    }
  }
  await sleep(200); app.style.sync(); app.view.set({ cx: 0, cy: 0, zoom: 1, rot: 0 }); assert(ran.length > 60, `solo ${ran.length} órdenes`);
  if (app.features.gallery) for (const id of ['gallery.new', 'gallery.show']) { app.commands.run(id); await s.arrived(); }      // se van del dibujo: al final
}, { });

journey('dibujo grande: con 3000 trazos se dibuja, se deshace y se ve bien', ['ink'], async (s) => {
  const { app } = s, make = app.features.ink.make;
  app.doc.commit('muchos', (tx) => { for (let i = 0; i < 3000; i++) { const x = (i % 60) * 12 - 360, y = Math.floor(i / 60) * 6 + 20; app.features.ink.place(tx, make({ brush: 'fixed', color: '#335577', size: 2, opacity: 1, smoothing: 0, points: [x, y, 0.5, 0, 0, 0, x + 8, y + 2, 0.5, 0, 0, 9] })); } });
  await sleep(50); const base = await s.ink(...AREA); assert(base > 500, 'no se ven');
  brushOnly(s, 'fixed', { size: 10 }); await s.draw(line(460, 200, 860, 200)); assert((await s.pixel(660, 200))[3] > 200, 'el trazo nuevo no se ve');
  await s.key('ctrl+z'); eq((await s.pixel(660, 200))[3], 0); near(await s.ink(...AREA), base, base * 0.01); eq(app.doc.size, 3000);
});
