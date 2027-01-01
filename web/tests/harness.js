// Arnés de pruebas en el navegador. Cada módulo exporta pruebas registrándolas con test().
import { createApp } from '../core/app.js';
import { loadFeatures } from '../main.js';

const cases = [];
export const test = (name, fn) => cases.push({ name, fn });
export const assert = (ok, msg = 'se esperaba verdadero') => { if (!ok) throw new Error(msg); };
export const eq = (a, b, msg = '') => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${msg} ${x} ≠ ${y}`); };
export const near = (a, b, tol = 0.01, msg = '') => { if (!(Math.abs(a - b) <= tol)) throw new Error(`${msg} ${a} no está a ${tol} de ${b}`); };
export const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

let n = 0;
/** App limpia de 800×600 con solo los módulos pedidos. */
export async function mount(features = []) {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;overflow:hidden';
  document.body.append(root);
  const key = `masmelo:test:${Date.now()}:${n++}`;
  const app = await createApp(root, { features: await loadFeatures(features), prefsKey: key });
  app.view.set({ cx: 400, cy: 300, zoom: 1, rot: 0 });   // mundo = pantalla
  app.destroy = () => { root.remove(); localStorage.removeItem(key); };
  return app;
}
/** Contacto sintético por puntos de pantalla [[x, y, presión?], …]. Devuelve tras soltar. */
export async function drag(app, pts, { type = 'pen', id = 1, up = true, pause = 0, step = 0, ...mods } = {}) {
  const r = app.stage.getBoundingClientRect();
  const fire = (name, [x, y, pressure = 0.5], buttons) => app.stage.dispatchEvent(new PointerEvent(name, {
    bubbles: true, cancelable: true, pointerId: id, pointerType: type, isPrimary: true, button: name === 'pointermove' ? -1 : 0, buttons, pressure,
    clientX: r.left + x, clientY: r.top + y, ...mods,
  }));
  fire('pointerdown', pts[0], 1);
  for (const p of pts.slice(1)) { if (step) await wait(step); fire('pointermove', p, 1); }
  if (pause) await wait(pause);
  if (up) fire('pointerup', pts[pts.length - 1], 0);
}
/** Color [r, g, b, a] del dibujo ya pintado en un punto de pantalla (canvas base). */
export async function pixel(app, x, y, canvas = '.cv-base') {
  await app.scene.settled();
  const c = app.stage.querySelector(canvas);
  return [...c.getContext('2d').getImageData(Math.round(x * app.scene.dpr), Math.round(y * app.scene.dpr), 1, 1).data];
}
export async function run() {
  const out = [];
  for (const { name, fn } of cases) {
    try { await Promise.race([fn(), wait(8000).then(() => { throw new Error('tiempo agotado'); })]); out.push(`ok   ${name}`); }
    catch (err) { out.push(`FALLA ${name}\n      ${err.stack ?? err}`); }
  }
  return out;
}
