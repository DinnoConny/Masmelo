// Ayudas comunes de las pruebas de guardado. Cada base de datos hace de dispositivo distinto.
import { mount, wait } from '../../tests/harness.js';

export const box = (x, y = 10, extra = {}) => ({ type: 'stroke', x, y, w: 40, h: 30, color: '#a0524a', ...extra });
const kind = {
  draw(c, i) { c.fillStyle = i.color; c.fillRect(i.x, i.y, i.w, i.h); },
  bounds: (i) => ({ x: i.x, y: i.y, w: i.w, h: i.h }), transform: (i) => i, hit: () => false,
};
let n = 0;
export const newDb = () => `masmelo-test-${Date.now()}-${n++}`;
/** Abre la aplicación como una pestaña nueva del dispositivo db. */
export async function device(db = newDb(), features = ['gallery']) {
  sessionStorage.clear();
  globalThis.MASMELO_DB = db;
  const app = await mount(features);
  delete globalThis.MASMELO_DB;
  app.kinds.register('stroke', kind);
  const g = app.features.gallery;
  await g.home.idle();
  const d = {
    db, app, g, lib: g.lib, doc: app.doc,
    put: (item) => { let out; app.doc.commit('prueba', (tx) => { out = tx.put(item); }); return out; },
    del: (id) => app.doc.commit('prueba', (tx) => tx.del(id)),
    xs: () => [...app.doc.all()].map((i) => i.x).sort((a, b) => a - b),
    close: async () => { if (!alive.delete(d)) return; await g.stop(); app.destroy(); },
  };
  alive.add(d);
  return d;
}
const alive = new Set();
/** Cierra lo que una prueba fallida dejó abierto. */
export const closeAll = () => Promise.all([...alive].map((d) => d.close()));
export async function until(fn, what = 'no llegó a pasar', ms = 6000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (await fn()) return;
  throw new Error(what);
}
export const picture = (color) => new Promise((ok) => { const c = document.createElement('canvas'); c.width = c.height = 12; const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 12, 12); c.toBlob(ok, 'image/png'); });
