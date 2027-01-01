// Dibujo → píxeles. Todo sale por franjas para no pasar de lo que aguanta un canvas.

import { multiply, invert, translation, scaling, transformRect } from '../../core/geom.js';
import { strips } from './plan.js';
import { createScanlines } from './png.js';
import { createDeflate } from './bytes.js';

const TILE = 8192, STRIP = 8e6;
/** Píxeles que se piden como mucho a un solo canvas. En tabletas la memoria es menor. */
export const canvasArea = () => (/Android|Mobile|iPad/.test(navigator.userAgent) || (navigator.deviceMemory ?? 8) <= 4 ? 48e6 : 128e6);

export function newCanvas(w, h, opts) {
  const ctx = document.createElement('canvas').getContext('2d', opts);
  ctx.canvas.width = w; ctx.canvas.height = h;
  if (ctx.canvas.width !== w || ctx.canvas.height !== h) throw new Error('El equipo no tiene memoria para una imagen tan grande. Baja la resolución.');
  return ctx;
}
export const release = (ctx) => { ctx.canvas.width = ctx.canvas.height = 0; };

export const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob((b) => {
  if (b?.type === type) resolve(b);
  else reject(new Error(b ? 'Este navegador no sabe guardar en ese formato.' : 'El equipo no tiene memoria para una imagen tan grande. Baja la resolución.'));
}, type, quality));

/** Control de un trabajo largo: cede el hilo, avisa del avance y se puede cancelar. */
export function createTask({ signal, onProgress } = {}) {
  let last = performance.now(), from = 0, to = 1;
  const task = {
    async step(f = 0) {
      onProgress?.(from + (to - from) * f);
      if (performance.now() - last > 24) { await new Promise((r) => setTimeout(r)); last = performance.now(); }
      signal?.throwIfAborted();
    },
    /** Reparte el avance: lo que haga fn cuenta entre a y b. */
    async span(a, b, fn) {
      const [f0, t0] = [from, to];
      from = f0 + (t0 - f0) * a; to = f0 + (t0 - f0) * b;
      try { return await fn(); } finally { from = f0; to = t0; }
    },
  };
  return task;
}

/**
 * Pintor de un encuadre. scale: píxeles por unidad del mundo; white: blanco debajo de todo.
 * draw(ctx, x, y) pinta en todo el canvas de ctx la parte de la imagen que empieza en el píxel (x, y).
 */
export function createRenderer(app, { frame, scale, background, grid, layers, white = false }) {
  const opts = { background, underlays: grid, layers, only: frame.only };
  function draw(ctx, x, y) {
    const { width: w, height: h } = ctx.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (white) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
    if (!frame.rotated) {
      app.scene.renderTo(ctx, { ...opts, rect: { x: frame.rect.x + x / scale, y: frame.rect.y + y / scale, w: w / scale, h: h / scale }, scale });
      return;
    }
    // renderTo no gira: se pinta derecho al doble de tamaño y se gira al copiar.
    const toPixels = multiply(translation(-x, -y), multiply(scaling(scale), frame.m));
    const r = transformRect(invert(toPixels), { x: 0, y: 0, w, h });
    const s = Math.min(scale * 2, Math.sqrt(64e6 / (r.w * r.h)), 16000 / Math.max(r.w, r.h));
    const tmp = newCanvas(Math.ceil(r.w * s), Math.ceil(r.h * s));
    app.scene.renderTo(tmp, { ...opts, rect: { ...r, w: tmp.canvas.width / s, h: tmp.canvas.height / s }, scale: s });
    ctx.setTransform(...multiply(toPixels, multiply(translation(r.x, r.y), scaling(1 / s))));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(tmp.canvas, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    release(tmp);
  }

  /** Imagen completa en un canvas. */
  async function canvas(width, height, task) {
    const out = newCanvas(width, height);
    const list = strips(width, height, STRIP);
    for (const [i, { y, rows }] of list.entries()) {
      await task.step(i / list.length);
      if (list.length === 1) { draw(out, 0, 0); break; }
      const part = newCanvas(width, rows);
      draw(part, 0, y);
      out.drawImage(part.canvas, 0, y);
      release(part);
    }
    await task.step(1);
    return out;
  }

  /** Franjas de píxeles RGBA. Sirve para imágenes mayores que cualquier canvas. */
  async function* pixels(width, height, task) {
    for (const { y, rows } of strips(width, height, STRIP)) {
      await task.step(y / height);
      if (width <= TILE) {
        const ctx = newCanvas(width, rows, { willReadFrequently: true });
        draw(ctx, 0, y);
        yield { pixels: ctx.getImageData(0, 0, width, rows).data, rows };
        release(ctx);
        continue;
      }
      const out = new Uint8Array(width * rows * 4);
      for (let x = 0; x < width; x += TILE) {
        const w = Math.min(TILE, width - x), ctx = newCanvas(w, rows, { willReadFrequently: true });
        draw(ctx, x, y);
        const part = ctx.getImageData(0, 0, w, rows).data;
        for (let r = 0; r < rows; r++) out.set(part.subarray(r * w * 4, (r + 1) * w * 4), (r * width + x) * 4);
        release(ctx);
      }
      yield { pixels: out, rows };
    }
  }
  return { draw, canvas, pixels };
}

/** Franjas RGBA → { rgb, alpha } comprimidos con predictor PNG, para PDF. alpha es null si todo es opaco. */
export async function packPixels(width, source, { opaque = false } = {}) {
  const rgb = createDeflate(), alpha = opaque ? null : createDeflate();
  const scanRgb = createScanlines(width, [0, 1, 2]), scanAlpha = createScanlines(width, [3]);
  let clear = false;
  try {
    for await (const { pixels, rows } of source) {
      await rgb.write(scanRgb(pixels, rows));
      if (!alpha) continue;
      if (!clear) for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) { clear = true; break; }
      await alpha.write(scanAlpha(pixels, rows));
    }
    const joined = async (z) => new Uint8Array(await new Blob(await z.close()).arrayBuffer());
    const out = { rgb: await joined(rgb), alpha: alpha && await joined(alpha) };
    return { rgb: out.rgb, alpha: clear ? out.alpha : null };
  } catch (err) { rgb.abort(); alpha?.abort(); throw err; }
}
