// Une dibujo, encuadre y formato. render() no toca la interfaz.

import { intersects } from '../../core/geom.js';
import { hexToRgb } from '../../core/util.js';
import { FORMATS, frameOf, visibleFrame, pageOrder, pixelSize, limitsFor, fits, contentRect } from './plan.js';
import { createRenderer, createTask, canvasArea, newCanvas, release, toBlob, packPixels } from './raster.js';
import { encodePng, withPngDensity, withJpegDensity } from './png.js';
import { packChannels, writePsd } from './psd.js';
import { createPdf } from './pdf.js';
import { writeDxf } from './dxf.js';
import { buildSvg, addVectorPage, fragment, textEntities, itemsIn, maskRules } from './vector.js';
import { assetIds, packNative } from './native.js';

const MARGIN = 16;              // aire alrededor de «todo el dibujo», en unidades del mundo
const NATIVE_PNG = 16e6;        // hasta aquí el PNG lo hace el navegador; por encima, por franjas

export function createExporter(app) {
  const { doc, kinds, view } = app;
  const rules = maskRules(app);

  /** Capas que entran, siempre pintables; hidden recuerda las que estaban ocultas. */
  const layersFor = (visibleOnly) => doc.layers.filter((l) => l.visible || !visibleOnly).map((l) => ({ ...l, visible: true, hidden: !l.visible }));
  const itemsOf = (layers) => layers.flatMap((l) => doc.list(l.id));

  function pages(layers) {
    return pageOrder(itemsOf(layers).filter((it) => it.type === 'image' && it.page != null).map((it) => ({ rect: kinds.bounds(it), page: it.page })))
      // Si se conoce el tamaño en puntos de la página original, el PDF lo recupera.
      .map(({ rect, page }) => frameOf(rect, { phys: page.w > 0 && Math.abs(page.w / page.h - rect.w / rect.h) < 0.01 ? page.w / 0.75 / rect.w : 1 }));
  }
  /** La selección y las máscaras que la recortan. */
  function selectionFrame() {
    const items = app.selection.items(), rect = contentRect(items, rules, 2);
    if (!rect) return null;
    const only = new Set(items.map((it) => it.id));
    for (const layer of new Set(items.map((it) => it.layer))) {
      const low = Math.min(...items.filter((it) => it.layer === layer).map((it) => it.z));
      for (const it of doc.list(layer)) if (it.z > low && rules.isMask(it) && intersects(kinds.bounds(it), rect)) only.add(it.id);
    }
    return frameOf(rect, { only });
  }
  /** region: 'visible' | 'drawing' | 'artboard' | 'selection' | 'pages' | Rect. Lista de encuadres; vacía si no hay nada. */
  function frames(region, { visibleOnly = true } = {}) {
    const layers = layersFor(visibleOnly);
    let frame = null;
    if (typeof region === 'object') frame = frameOf(region);
    else if (region === 'pages') return pages(layers);
    else if (region === 'visible') frame = visibleFrame(view.get(), view.w, view.h, view.visible());
    else if (region === 'artboard') frame = doc.settings.artboard && frameOf((({ x, y, w, h }) => ({ x, y, w, h }))(doc.settings.artboard));
    else if (region === 'selection') frame = selectionFrame();
    else { const r = contentRect(itemsOf(layers), rules, MARGIN); frame = r && frameOf(r); }
    return frame && frame.w > 0 && frame.h > 0 ? [frame] : [];
  }
  const defaultRegion = () => (app.selection.size ? 'selection' : doc.settings.artboard ? 'artboard' : 'drawing');

  function resolve(o) {
    const format = o.format === 'jpeg' ? 'jpg' : o.format ?? 'png';
    if (!FORMATS[format]) throw new Error(`Formato desconocido: ${format}`);
    const region = o.region ?? defaultRegion();
    const factor = o.ppi ? o.ppi / 96 : o.scale ?? (region === 'visible' ? 1 : 150 / 96);
    return { vector: true, background: true, grid: false, visibleOnly: true, quality: 0.92, ...o, format, region, factor };
  }
  /** Tamaño y límites sin pintar nada: { frames, sizes, ok, limits }. */
  function measure(options) {
    const o = resolve(options), list = frames(o.region, o);
    const sizes = list.map((f) => pixelSize(f, f.phys * o.factor));
    const limits = limitsFor(o.format, { area: canvasArea(), flat: !o.vector });
    return { frames: list, sizes, limits, ok: sizes.every((s) => fits(s, limits)) };
  }

  async function renderPsd(o, frame, size, layers, scale, task) {
    const { width, height } = size, out = [];
    const grab = (renderer, x, y, w, h) => {
      const ctx = newCanvas(w, h, { willReadFrequently: true });
      renderer.draw(ctx, x, y);
      const data = ctx.getImageData(0, 0, w, h).data;
      release(ctx);
      return data;
    };
    const plain = { frame, scale, background: false, grid: false };
    const add = (name, renderer, box, extra = {}) => out.push({ name, opacity: 1, visible: true, ...box, ...extra, channels: packChannels(grab(renderer, box.x, box.y, box.w, box.h), box.w, box.h) });
    const whole = { x: 0, y: 0, w: width, h: height };
    const opaque = o.background && doc.settings.background !== 'transparent';
    if (opaque) add('Fondo', createRenderer(app, { ...plain, background: true, layers: [] }), whole);
    if (o.grid) add('Cuadrícula', createRenderer(app, { ...plain, grid: true, layers: [] }), whole);
    for (const [i, layer] of layers.entries()) {
      await task.step((i + 1) / (layers.length + 2));
      const r = contentRect(itemsIn(app, frame, layer), rules, 1);
      let box = { x: 0, y: 0, w: 1, h: 1 };
      if (r && frame.rotated) box = whole;
      else if (r) {
        const x = Math.max(0, Math.floor((r.x - frame.rect.x) * scale)), y = Math.max(0, Math.floor((r.y - frame.rect.y) * scale));
        box = { x, y, w: Math.min(width, Math.ceil((r.x + r.w - frame.rect.x) * scale)) - x, h: Math.min(height, Math.ceil((r.y + r.h - frame.rect.y) * scale)) - y };
        if (box.w < 1 || box.h < 1) box = { x: 0, y: 0, w: 1, h: 1 };
      }
      add(layer.name, createRenderer(app, { ...plain, layers: [{ ...layer, opacity: 1 }] }), box, { opacity: layer.opacity, visible: !layer.hidden });
    }
    await task.step(0.9);
    const all = createRenderer(app, { ...plain, background: o.background, grid: o.grid, layers: layers.filter((l) => !l.hidden) });
    return writePsd({ width, height, ppi: 96 * o.factor, layers: out, composite: packChannels(grab(all, 0, 0, width, height), width, height, opaque ? [0, 1, 2] : [0, 1, 2, -1]), alpha: !opaque });
  }

  async function renderPdf(o, list, layers, task) {
    const pdf = createPdf({ title: doc.meta.name }), cache = new Map();
    const opaque = o.background && doc.settings.background !== 'transparent';
    for (const [i, frame] of list.entries()) {
      await task.span(i / list.length, (i + 1) / list.length, async () => {
        const scale = frame.phys * o.factor;
        if (o.vector) return addVectorPage(app, pdf, { ...o, frame, scale, layers, task, cache });
        const { width, height } = pixelSize(frame, scale), renderer = createRenderer(app, { ...o, frame, scale, layers });
        let id;
        if (opaque && fits({ width, height }, limitsFor('jpg', { area: canvasArea() }))) {
          const ctx = await renderer.canvas(width, height, task);
          id = pdf.jpeg({ width, height, data: new Uint8Array(await (await toBlob(ctx.canvas, 'image/jpeg', o.quality)).arrayBuffer()) });
          release(ctx);
        } else {
          const { rgb, alpha } = await packPixels(width, renderer.pixels(width, height, task), { opaque });
          id = pdf.image({ width, height, data: rgb, smask: alpha && pdf.image({ width, height, data: alpha, colors: 1 }) });
        }
        const w = frame.w * frame.phys * 0.75, h = frame.h * frame.phys * 0.75;
        await pdf.page(w, h, (p) => p.image(id, [w, 0, 0, h, 0, 0]));
      });
    }
    return pdf.finish();
  }

  function renderDxf(frame, layers) {
    const entitiesOf = (item) => {
      const rgb = hexToRgb(item.color ?? '#808080');
      if (item.type === 'text' || item.type === 'label') {
        const f = fragment(app, item);
        return f ? textEntities(f.root) : [];
      }
      const points = kinds.outline(item) ?? [], a = points[0], b = points[points.length - 1];
      const closed = item.type !== 'stroke' || item.brush === 'fill' || (points.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3);
      return points.length ? [{ points: thin(points), closed, rgb }] : [];
    };
    const body = layers.map((l) => ({ name: l.name, visible: !l.hidden, entities: itemsIn(app, frame, l).filter((it) => !rules.isMask(it)).flatMap(entitiesOf) }));
    return new Blob([writeDxf({ rect: frame.rect, layers: body })], { type: FORMATS.dxf.mime });
  }

  /**
   * Exporta sin interfaz → Promise<Blob>.
   * {
   *   format: 'png' | 'jpg' | 'webp' | 'pdf' | 'svg' | 'psd' | 'dxf' | 'masmelo',
   *   region: 'visible' | 'drawing' | 'artboard' | 'selection' | 'pages' (solo pdf) | { x, y, w, h },
   *   ppi | scale (1 = 96 ppp; en 'visible', 1 = píxel de pantalla),
   *   background, grid, visibleOnly, quality 0..1, vector (pdf: false = aplanado), signal, onProgress(0..1)
   * }
   */
  async function render(options = {}) {
    const o = resolve(options), task = createTask(o), layers = layersFor(o.visibleOnly);
    await task.step(0);
    if (o.format === 'masmelo') {
      const data = doc.toJSON(), assets = [];
      for (const id of assetIds(data.items, data.settings)) { await task.step(); const b = await app.assets.blob(id); if (b) assets.push([id, b]); }
      return packNative(data, assets);
    }
    const { frames: list, sizes, ok } = measure(o);
    if (!list.length) throw new Error('No hay nada que exportar en esa zona.');
    if (o.region === 'pages' && o.format !== 'pdf') throw new Error('Las páginas solo se pueden exportar en PDF.');
    if (!ok) throw new Error('La imagen es demasiado grande. Baja la resolución.');
    await app.assets.ready(assetIds(list.flatMap((f) => layers.flatMap((l) => itemsIn(app, f, l)))));
    await task.step(0);
    const [frame] = list, { width, height } = sizes[0], scale = frame.phys * o.factor, ppi = 96 * o.factor;
    if (o.format === 'pdf') return renderPdf(o, list, layers, task);
    if (o.format === 'svg') return buildSvg(app, { ...o, frame, scale, layers, title: doc.meta.name, task });
    if (o.format === 'dxf') return renderDxf(frame, layers);
    if (o.format === 'psd') return renderPsd(o, frame, sizes[0], layers, scale, task);

    const renderer = createRenderer(app, { ...o, frame, scale, layers, white: o.format === 'jpg' });
    if (o.format === 'png' && (width * height > Math.min(NATIVE_PNG, o.bandArea ?? Infinity) || width > 16384 || height > 16384)) {
      const alpha = !o.background || doc.settings.background === 'transparent';
      return encodePng({ width, height, alpha, ppi, strips: renderer.pixels(width, height, task) });
    }
    const ctx = await renderer.canvas(width, height, task);
    const blob = await toBlob(ctx.canvas, FORMATS[o.format].mime, o.format === 'png' ? undefined : o.quality);
    release(ctx);
    return o.format === 'png' ? withPngDensity(blob, ppi) : o.format === 'jpg' ? withJpegDensity(blob, ppi) : blob;
  }

  /** Vista previa en un canvas que quepa en w × h píxeles. Devuelve el canvas o null. */
  async function preview(options, w, h) {
    const o = resolve(options), [frame] = frames(o.region, o);
    if (!frame) return null;
    const layers = layersFor(o.visibleOnly), scale = Math.min(w / frame.w, h / frame.h);
    await app.assets.ready(assetIds(layers.flatMap((l) => itemsIn(app, frame, l))));
    const size = pixelSize(frame, scale), ctx = newCanvas(size.width, size.height);
    createRenderer(app, { ...o, frame, scale, layers, white: o.format === 'jpg' }).draw(ctx, 0, 0);
    return ctx.canvas;
  }
  return { frames, measure, render, preview, defaultRegion };
}

/** Quita puntos a menos de 0,05 unidades del anterior. */
function thin(points) {
  let last = points[0];
  return points.filter((p, i) => { if (!i || i === points.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.05) { last = p; return true; } return false; });
}
