// Prueba local optativa: python tools/dev.py test ../../tests/stress --firefox
import { test, assert, eq, mount, wait } from './harness.js';

const frame = () => new Promise(requestAnimationFrame);
const stats = (a) => {
  const sorted = [...a].sort((x, y) => x - y);
  return [0.5, 0.95, 1].map((q) => Math.round(sorted[Math.ceil(q * a.length) - 1])).join('/');
};
Object.defineProperty(window, 'devicePixelRatio', { value: 2 });

async function setup(n, layer, brush) {
  const app = await mount(['ink', 'grid', 'layers', 'guides', 'selection', 'wheel']);
  app.root.style.width = '1200px'; app.root.style.height = '750px'; app.scene.resize();
  const layers = ['abajo', 'arriba'].map((id) => ({ ...app.doc.layers[0], id, name: id }));
  let seed = 7;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const items = Array.from({ length: n }, (_, i) => {
    const points = [];
    let x = (rand() - 0.5) * 240, y = (rand() - 0.5) * 140, a = rand() * 6;
    for (let k = 0; k < 24; k++) {
      points.push(x, y, 0.5, 0, 0, k * 8);
      a += rand() - 0.5; x += Math.cos(a) * 6; y += Math.sin(a) * 6;
    }
    return { ...app.features.ink.make({ brush: 'pen', color: '#135497', size: 1, opacity: 0.4, smoothing: 0.2, points }), id: 'old' + i, z: i + 1, layer: layer === 'mixta' && i % 2 ? 'abajo' : 'arriba' };
  });
  app.doc.load({ layers, items, settings: { autoLayers: false } });
  app.doc.setActiveLayer(layer === 'mixta' ? 'abajo' : layer); app.view.set({ cx: 0, cy: 0, zoom: 1, rot: 0 });
  app.tools.activate('brush'); app.style.set({ brush, size: 4, color: '#ff2200' });
  await app.scene.settled(); await wait(300);
  return app;
}

async function write(app, x) {
  const r = app.stage.getBoundingClientRect(), gaps = [], ups = [], kind = app.kinds.get('stroke'), steps = kind.steps;
  const initial = app.doc.size;
  let paints = 0, boards = 0;
  kind.steps = function* (ctx, it, env) { if (it.id.startsWith('old')) paints++; yield* steps(ctx, it, env); };
  function fire(type, i, j) {
    app.stage.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerType: 'pen', pointerId: 5, button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : 1, pressure: 0.5,
      clientX: r.left + x + i * 10, clientY: r.top + 350 + Math.sin(i / 3) * 40 + j * 4,
    }));
  }
  let last = await frame();
  for (let j = 0; j < 12; j++) {
    fire('pointerdown', 0, j);
    for (let i = 1; i <= 20; i++) {
      fire('pointermove', i, j);
      if (!(i % 4)) { const now = await frame(); gaps.push(now - last); last = now; }
    }
    const start = performance.now(); fire('pointerup', 20, j); ups.push(performance.now() - start);
    boards = Math.max(boards, app.root.querySelectorAll('.cv-ink').length);
  }
  const start = performance.now();
  await app.scene.settled(); kind.steps = steps;
  eq(app.doc.size, initial + 12, 'trazos guardados');
  assert(boards <= 3, 'demasiados lienzos grandes: ' + boards);
  return 'cuadro ' + stats(gaps) + ' soltar ' + stats(ups) + ' repintados ' + paints + ' lienzos ' + boards + ' espera ' + Math.round(performance.now() - start);
}

// Con &solo=punta se mide el envío de la punta al canvas, sin incluir la presentación física.
async function measureTip(app, repaint) {
  const kind = app.kinds.get('stroke'), steps = kind.steps;
  let count = 0;
  kind.steps = function* (ctx, it, env) { if (it.id.startsWith('old')) count++; yield* steps(ctx, it, env); };
  const r = app.stage.getBoundingClientRect(), tip = app.stage.querySelector('.cv-ink-tip').getContext('2d');
  const fill = tip.fill, delays = [], gaps = [];
  let sent = 0, painted = 0;
  tip.fill = function (...args) { fill.apply(this, args); painted = performance.now(); };
  function fire(type, i) {
    app.stage.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerType: 'pen', pointerId: 2, button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : 1, pressure: 0.55,
      clientX: r.left + 600 + 125 * Math.sin(i / 17), clientY: r.top + 375 + 50 * Math.sin(i / 3),
    }));
  }
  try {
    let last = await frame();
    fire('pointerdown', 0);
    for (let k = 0; k < 90; k++) {
      painted = 0;
      if (repaint && k % 30 === 0) app.scene.repaint({ x: -140, y: -80, w: 280, h: 160 });
      for (let i = 1; i <= 4; i++) { sent = performance.now(); fire('pointermove', k * 4 + i); }
      const now = await frame();
      gaps.push(now - last); last = now;
      if (painted >= sent && painted) delays.push(painted - sent);
    }
    const before = count;
    fire('pointerup', 360);
    const end = performance.now();
    await app.scene.settled();
    const settle = Math.round(performance.now() - end);
    console.error('punta ' + (repaint ? 'con repintado' : 'normal') + ' muestras ' + delays.length + ' evento ' + stats(delays) + ' intervalos ' + stats(gaps) + ' espera ' + settle);
    assert(delays.length >= 85, 'faltan cuadros de la punta');
    console.error('trazos anteriores repintados durante la escritura ' + before + ', al soltar ' + (count - before));
  } finally { tip.fill = fill; kind.steps = steps; }
}

// Muestras espaciadas independientemente del refresco. Cada orden incluye
// todos los movimientos acumulados desde la actualización anterior.
async function spacedTip(app) {
  const r = app.stage.getBoundingClientRect(), tip = app.stage.querySelector('.cv-ink-tip').getContext('2d');
  const fill = tip.fill, pending = [], delays = [], intervals = [];
  let paints = 0;
  tip.fill = function (...args) {
    fill.apply(this, args);
    if (!pending.length) return;
    const now = performance.now();
    for (const t of pending.splice(0)) delays.push(now - t);
    paints++;
  };
  const fire = (type, i) => app.stage.dispatchEvent(new PointerEvent(type, {
    bubbles: true, pointerType: 'pen', pointerId: 3, button: type === 'pointermove' ? -1 : 0,
    buttons: type === 'pointerup' ? 0 : 1, pressure: 0.55,
    clientX: r.left + 600 + 120 * Math.sin(i / 17), clientY: r.top + 375 + 45 * Math.sin(i / 4),
  }));
  try {
    fire('pointerdown', 0);
    let last = performance.now();
    for (let i = 1; i <= 180; i++) {
      await wait(5);
      const now = performance.now();
      intervals.push(now - last); last = now;
      pending.push(now); fire('pointermove', i);
    }
    await frame();
    fire('pointerup', 180);
    await app.scene.settled();
    eq(delays.length, 180);
    console.error('punta espaciada evento ' + stats(delays) + ' intervalos ' + stats(intervals) + ' pinturas ' + paints);
  } finally { tip.fill = fill; }
}

if (new URLSearchParams(location.search).get('solo') === 'punta') {
  let app;
  test('preparar escritura rápida', async () => { app = await setup(5000, 'arriba', 'pen'); });
  for (const repaint of [false, true]) test('punta con repintado ' + repaint, async () => {
    await measureTip(app, repaint);
  });
  test('punta con eventos espaciados', async () => { try { await spacedTip(app); } finally { app.destroy(); } });
} else for (const n of [400, 5000, 12000]) for (const [brush, layer] of [['pen', 'arriba'], ['pen', 'abajo'], ['pen', 'mixta'], ['watercolor', 'arriba']]) {
  const label = [n, brush, layer].join(' ');
  let app;
  test('preparar ' + label, async () => { app = await setup(n, layer, brush); });
  for (const x of [100, 500]) test(label + ' x=' + x, async () => {
    console.error(label + ' x=' + x + ' ' + await write(app, x));
    if (x === 500) app.destroy();
  });
}
