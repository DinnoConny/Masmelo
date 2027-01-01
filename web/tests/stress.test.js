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

for (const n of [400, 5000, 12000]) for (const [brush, layer] of [['pen', 'arriba'], ['pen', 'abajo'], ['pen', 'mixta'], ['watercolor', 'arriba']]) {
  const label = [n, brush, layer].join(' ');
  let app;
  test('preparar ' + label, async () => { app = await setup(n, layer, brush); });
  for (const x of [100, 500]) test(label + ' x=' + x, async () => {
    console.error(label + ' x=' + x + ' ' + await write(app, x));
    if (x === 500) app.destroy();
  });
}
