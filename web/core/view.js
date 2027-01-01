// Cámara del lienzo infinito: centro, zoom y giro. Mundo ↔ pantalla (px CSS).

import { clamp } from './util.js';
import { invert, applyMatrix, transformRect } from './geom.js';

export const MIN_ZOOM = 0.005, MAX_ZOOM = 200;

export function createView(events) {
  let cx = 0, cy = 0, zoom = 1, rot = 0, w = 1, h = 1;
  let m = null, inv = null, region = null;

  const matrix = () => {
    if (!m) {
      const c = Math.cos(rot) * zoom, s = Math.sin(rot) * zoom;
      m = [c, s, -s, c, w / 2 - c * cx + s * cy, h / 2 - s * cx - c * cy];
      inv = invert(m);
    }
    return m;
  };
  const inverse = () => { matrix(); return inv; };
  const changed = () => { m = null; events.emit('view:change'); };

  const toScreen = (x, y) => applyMatrix(matrix(), x, y);
  const toWorld = (sx, sy) => applyMatrix(inverse(), sx, sy);

  /** Lleva el punto del mundo (wx, wy) al punto de pantalla (sx, sy) con el zoom y giro dados. */
  function pin(wx, wy, sx, sy, nz = zoom, nr = rot) {
    zoom = clamp(nz, MIN_ZOOM, MAX_ZOOM); rot = nr;
    const c = Math.cos(rot) * zoom, s = Math.sin(rot) * zoom;
    const dx = sx - w / 2, dy = sy - h / 2, k = zoom * zoom;
    cx = wx - (c * dx + s * dy) / k;
    cy = wy - (-s * dx + c * dy) / k;
    changed();
  }
  return {
    get zoom() { return zoom; }, get rot() { return rot; }, get w() { return w; }, get h() { return h; },
    get center() { return [cx, cy]; },
    get matrix() { return matrix(); }, get inverse() { return inverse(); },
    toScreen, toWorld, pin,
    resize(nw, nh) { w = nw; h = nh; changed(); },
    panBy(dx, dy) { const [wx, wy] = toWorld(0, 0); pin(wx, wy, dx, dy); },
    zoomAt(sx, sy, factor) { const [wx, wy] = toWorld(sx, sy); pin(wx, wy, sx, sy, zoom * factor); },
    rotateAt(sx, sy, ang) { const [wx, wy] = toWorld(sx, sy); pin(wx, wy, sx, sy, zoom, rot + ang); },
    set(v) { cx = v.cx ?? cx; cy = v.cy ?? cy; zoom = clamp(v.zoom ?? zoom, MIN_ZOOM, MAX_ZOOM); rot = v.rot ?? rot; changed(); },
    get: () => ({ cx, cy, zoom, rot }),
    /** Cámara que encaja un rect del mundo en pantalla. */
    fitting(r, margin = 60) {
      const z = Math.min((w - 2 * margin) / Math.max(r.w, 1e-6), (h - 2 * margin) / Math.max(r.h, 1e-6));
      return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, rot: 0, zoom: clamp(z, MIN_ZOOM, MAX_ZOOM) };
    },
    fit(r, margin) { if (r && w && h) this.set(this.fitting(r, margin)); },
    /** Zona del mundo que se ve; mientras se pinta un fondo, la zona que se pinta (ver during). */
    visible: () => region ?? transformRect(inverse(), { x: 0, y: 0, w, h }),
    /** Ejecuta fn como si lo visible fuera r: los fondos se pintan también fuera de la pantalla. */
    during(r, fn) { const was = region; region = r; try { fn(); } finally { region = was; } },
  };
}
