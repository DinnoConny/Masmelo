// Dibujo → vectores. SVG y PDF comparten el recorrido: el marcado que da cada tipo con kinds.svg;
// lo que no se puede expresar en vectores va como imagen del elemento.

import { multiply, applyMatrix, scaling, translation, matrixScale, inflate } from '../../core/geom.js';
import { contentRect, maskTree, pixelSize } from './plan.js';
import { parsePath, transformPath, ellipsePath, rectPath, polyPath } from './path.js';
import { newCanvas, release, toBlob, createRenderer, packPixels } from './raster.js';
import { jpegInfo } from './png.js';

const BLENDS = ['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
const MAX_DEPTH = 40;                       // máscaras encadenadas; con más, la capa va como imagen
const ASSET = 'masmelo-asset:';
const n = (v) => String(Math.round(v * 1000) / 1000);
export const escapeXml = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const maskRules = (app) => ({ isMask: (it) => app.kinds.composite(it) === 'destination-out', bounds: app.kinds.bounds });
/** Elementos de una capa que tocan el encuadre, de abajo arriba. */
export const itemsIn = (app, frame, layer) => app.doc.list(layer.id).filter((it) => (!frame.only || frame.only.has(it.id)) && app.kinds.intersects(it, frame.rect));

const overlap = (a, b) => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};

/** Marcado SVG de un elemento ya analizado, o null si el tipo no lo da o no es XML válido. black: silueta negra, para máscaras. */
export function fragment(app, item, black = false) {
  let markup = '';
  try { markup = app.kinds.svg(black ? { ...item, color: '#000000' } : item, { assets: (id) => ASSET + id, exporting: true, background: black ? '#000000' : app.doc.settings.background }); } catch (err) { console.warn('[exportar] sin vectores', item.type, err); }
  if (!markup) return null;
  const root = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${markup}</svg>`, 'image/svg+xml').documentElement;
  return root.nodeName === 'svg' && !root.querySelector('parsererror') ? { markup, root } : null;
}

/** Imagen de un solo elemento: { ctx, rect } o null. black: silueta negra, para máscaras. */
function rasterItem(app, item, frame, scale, black = false) {
  const r = overlap(inflate(app.kinds.bounds(item), 1), frame.rect);
  if (!r) return null;
  const s = Math.min(scale, 4096 / Math.max(r.w, r.h));
  const ctx = newCanvas(Math.ceil(r.w * s), Math.ceil(r.h * s), { willReadFrequently: true });
  ctx.setTransform(s, 0, 0, s, -r.x * s, -r.y * s);
  app.kinds.draw(ctx, item, { zoom: s, asset: app.assets.bitmap, live: false, exporting: true, background: app.doc.settings.background, dpr: 1, rect: r });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const seen = new Uint32Array(ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data.buffer);
  if (!seen.some(Boolean)) { release(ctx); return null; }
  if (black) { ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); }
  return { ctx, rect: { ...r, w: ctx.canvas.width / s, h: ctx.canvas.height / s } };
}

/** Imagen de una zona con las opciones del renderizador: capa entera, fondo con cuadrícula… */
async function rasterArea(app, rect, scale, opts, task) {
  const s = Math.min(scale, Math.sqrt(24e6 / (rect.w * rect.h)), 8192 / Math.max(rect.w, rect.h));
  const frame = { rect, m: translation(-rect.x, -rect.y), w: rect.w, h: rect.h, only: opts.only }, size = pixelSize(frame, s);
  const ctx = await createRenderer(app, { frame, scale: s, background: false, grid: false, ...opts }).canvas(size.width, size.height, { step: () => task.step() });
  return { ctx, rect };
}
const gridLayerless = { layers: [], grid: true };

/** ¿Hace falta pintar la capa como imagen? Mezclas sin equivalente o demasiadas máscaras encadenadas. */
function planLayer(app, items) {
  const rules = maskRules(app), tree = maskTree(items, rules);
  const odd = items.some((it) => { const c = app.kinds.composite(it); return c !== 'source-over' && c !== 'destination-out' && !BLENDS.includes(c); });
  return { ...tree, flat: odd || tree.depth > MAX_DEPTH };
}

// ---------------------------------------------------------------- SVG

const dataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result); r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

export async function buildSvg(app, { frame, scale, layers, background, grid, title, task }) {
  const color = app.doc.settings.background, out = [], ids = new Set(), urls = new Map();
  let maskCount = 0;
  const image = async ({ ctx, rect: r }) => {
    const url = await dataUrl(await toBlob(ctx.canvas, 'image/png'));
    release(ctx);
    return `<image x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}" preserveAspectRatio="none" href="${url}"/>`;
  };
  const markupOf = async (item, black) => {
    const f = fragment(app, item, black);
    if (!f) { const r = rasterItem(app, item, frame, scale, black); return r ? image(r) : ''; }
    let { markup } = f;
    for (const id of new Set([...markup.matchAll(new RegExp(`${ASSET}([\\w-]+)`, 'g'))].map((m) => m[1]))) {
      if (!urls.has(id)) { const b = await app.assets.blob(id); urls.set(id, b ? await dataUrl(b) : 'data:,'); }
      markup = markup.replaceAll(ASSET + id, urls.get(id));
    }
    return markup;
  };
  const nodes = async (list) => {
    const parts = [];
    for (const node of list) {
      await task.step();
      if (node.masks) {
        const id = `mascara-${++maskCount}`, r = inflate(frame.rect, 2);
        const shapes = [];
        for (const m of node.masks) shapes.push(await markupOf(m, true));
        parts.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}"><rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}" fill="#fff"/>${shapes.join('')}</mask><g mask="url(#${id})">${await nodes(node.group)}</g>`);
      } else {
        const blend = app.kinds.composite(node), m = await markupOf(node);
        parts.push(blend === 'source-over' ? m : `<g style="mix-blend-mode:${blend}">${m}</g>`);
      }
    }
    return parts.join('\n');
  };

  const { rect } = frame;
  if (background && color !== 'transparent') out.push(`<rect x="${n(rect.x)}" y="${n(rect.y)}" width="${n(rect.w)}" height="${n(rect.h)}" fill="${escapeXml(color)}"/>`);
  if (grid) out.push(`<g id="cuadricula">${await image(await rasterArea(app, rect, scale, gridLayerless, task))}</g>`);
  for (const [i, layer] of layers.entries()) {
    await task.step(i / layers.length);
    const items = itemsIn(app, frame, layer);
    if (!items.length) continue;
    const plan = planLayer(app, items);
    let id = layer.name.trim().replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^(?=[\p{N}-]|$)/u, 'capa_');
    while (ids.has(id)) id += '_';
    ids.add(id);
    const body = plan.flat ? await image(await rasterArea(app, rect, scale, { layers: [{ ...layer, opacity: 1 }], only: frame.only }, task)) : await nodes(plan.nodes);
    out.push(`<g id="${escapeXml(id)}" inkscape:groupmode="layer" inkscape:label="${escapeXml(layer.name)}"${layer.opacity < 1 ? ` opacity="${n(layer.opacity)}"` : ''} style="isolation:isolate${layer.hidden ? ';display:none' : ''}">\n${body}\n</g>`);
  }
  const mm = (v) => n((v * frame.phys * 25.4) / 96);
  const box = frame.rotated ? `0 0 ${n(frame.w)} ${n(frame.h)}` : `${n(rect.x)} ${n(rect.y)} ${n(frame.w)} ${n(frame.h)}`;
  const inner = frame.rotated ? `<g transform="matrix(${frame.m.join(' ')})">\n${out.join('\n')}\n</g>` : out.join('\n');
  return new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${mm(frame.w)}mm" height="${mm(frame.h)}mm" viewBox="${box}">\n<title>${escapeXml(title)}</title>\n${inner}\n</svg>\n`], { type: 'image/svg+xml' });
}

// ---------------------------------------------------------------- DXF

/** Textos y líneas de un marcado SVG como entidades DXF. */
export function textEntities(root) {
  const out = [], ANCHORS = { middle: 1, end: 2 };
  const visit = (el, m) => {
    const own = el.localName === 'svg' ? null : matrixOf(el), at = own ? multiply(m, own) : m;
    if (el.localName === 'path') {
      const c = parseColor(prop(el, 'stroke') || 'none') ?? parseColor(prop(el, 'fill') || '#000');
      let line = null;
      for (const [k, x, y] of transformPath(parsePath(el.getAttribute('d')), at)) {
        if (k === 'M') out.push(line = { points: [[x, y]], closed: false, rgb: c });
        else if (k === 'L') line.points.push([x, y]);
        else if (k === 'Z') line.closed = true;
      }
    } else if (el.localName === 'text') {
      const size = numberOf(el, 'font-size', 16), down = prop(el, 'dominant-baseline') === 'central' ? size * 0.35 : 0;
      const spans = [...el.children].filter((c) => c.localName === 'tspan');
      for (const s of spans.length ? spans : [el]) {
        if (!s.textContent.trim()) continue;
        const [x, y] = applyMatrix(at, numberOf(s, 'x'), numberOf(s, 'y') + down);
        out.push({ text: s.textContent, x, y, height: size * matrixScale(at) * 0.72, angle: (-Math.atan2(at[1], at[0]) * 180) / Math.PI, align: ANCHORS[prop(el, 'text-anchor')] ?? 0, rgb: parseColor(prop(el, 'fill') || '#000') });
      }
    } else for (const c of el.children) visit(c, at);
  };
  visit(root, [1, 0, 0, 1, 0, 0]);
  return out;
}

// ---------------------------------------------------------------- PDF

let probe = null;
/** Color CSS → [r, g, b, a], null si es 'none'. Lanza si es un degradado o una trama. */
export function parseColor(css) {
  const s = css.trim();
  if (s === 'none' || s === 'transparent') return null;
  if (s === 'currentColor') return [0, 0, 0, 1];
  probe ??= document.createElement('canvas').getContext('2d');
  const read = (base) => { probe.fillStyle = base; probe.fillStyle = s; return probe.fillStyle; };
  const a = read('#010203');
  if (a !== read('#040506')) throw new Error(`Color sin equivalente: ${s}`);
  if (a[0] === '#') return [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)).concat(1);
  const v = a.match(/[\d.]+/g).map(Number);
  return [v[0], v[1], v[2], v[3] ?? 1];
}

const BASE = { fill: '#000', stroke: 'none', 'stroke-width': '1', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-miterlimit': '4', 'stroke-dasharray': 'none', 'stroke-dashoffset': '0', 'fill-rule': 'nonzero', 'fill-opacity': '1', 'stroke-opacity': '1' };
const prop = (el, name) => el.style?.getPropertyValue(name) || el.getAttribute(name) || '';
const numberOf = (el, name, fallback = 0) => { const v = parseFloat(el.getAttribute(name)); return Number.isFinite(v) ? v : fallback; };
function matrixOf(el) {
  const list = el.transform?.baseVal;
  if (!list?.numberOfItems) { if (el.getAttribute('transform')?.trim()) throw new Error('Transformación no válida'); return null; }
  let m = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < list.numberOfItems; i++) { const t = list.getItem(i).matrix; m = multiply(m, [t.a, t.b, t.c, t.d, t.e, t.f]); }
  return m;
}
function shapeOf(el) {
  const v = (k, d) => numberOf(el, k, d);
  switch (el.localName) {
    case 'path': return parsePath(el.getAttribute('d') ?? '');
    case 'rect': if (v('rx') || v('ry')) throw new Error('Rectángulo redondeado'); return rectPath(v('x'), v('y'), v('width'), v('height'));
    case 'circle': return ellipsePath(v('cx'), v('cy'), v('r'), v('r'));
    case 'ellipse': return ellipsePath(v('cx'), v('cy'), v('rx'), v('ry'));
    case 'line': return polyPath([[v('x1'), v('y1')], [v('x2'), v('y2')]]);
    case 'polyline': case 'polygon': {
      const p = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
      return polyPath(Array.from({ length: p.length >> 1 }, (_, i) => [p[2 * i], p[2 * i + 1]]), el.localName === 'polygon');
    }
    default: throw new Error(`<${el.localName}> sin equivalente`);
  }
}

/**
 * Elementos SVG → figuras para el pintor de PDF:
 *   { segs, style } · { asset, m, opacity } · { children, opacity, blend }
 * Lanza un error si algo no tiene equivalente; entonces el elemento va como imagen.
 */
export function compile(el, m = [1, 0, 0, 1, 0, 0], inherited = BASE) {
  if (['title', 'desc', 'metadata'].includes(el.localName)) return [];
  for (const k of ['clip-path', 'mask', 'filter', 'marker-start', 'marker-mid', 'marker-end']) if (prop(el, k) && prop(el, k) !== 'none') throw new Error(`${k} sin equivalente`);
  if (prop(el, 'display') === 'none' || prop(el, 'visibility') === 'hidden') return [];
  const own = el.localName === 'svg' ? null : matrixOf(el), at = own ? multiply(m, own) : m;
  const css = { ...inherited };
  for (const k in BASE) { const v = prop(el, k); if (v && v !== 'inherit') css[k] = v; }
  const opacity = prop(el, 'opacity') === '' ? 1 : parseFloat(prop(el, 'opacity')), blend = prop(el, 'mix-blend-mode') || 'normal';
  const wrap = (children) => {
    if (!children.length || (opacity === 1 && blend === 'normal')) return children;
    if (children.length === 1 && blend === 'normal') {       // un solo hijo: no hace falta un grupo
      const [c] = children;
      if (!c.style) return [{ ...c, opacity: c.opacity * opacity }];
      return [{ ...c, style: { ...c.style, ...(c.style.fill ? { fillOpacity: c.style.fillOpacity * opacity } : { strokeOpacity: c.style.strokeOpacity * opacity }) } }];
    }
    return [{ children, opacity, blend }];
  };
  if (['g', 'svg', 'a'].includes(el.localName)) return wrap([...el.children].flatMap((c) => compile(c, at, css)));
  if (el.localName === 'image') {
    const href = el.getAttribute('href') ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
    if (!href.startsWith(ASSET)) throw new Error('Imagen incrustada');
    const w = numberOf(el, 'width'), h = numberOf(el, 'height');
    if (!w || !h) throw new Error('Imagen sin tamaño');
    const item = { asset: href.slice(ASSET.length), m: multiply(at, [w, 0, 0, h, numberOf(el, 'x'), numberOf(el, 'y')]), opacity: blend === 'normal' ? opacity : 1 };
    return blend === 'normal' ? [item] : wrap([item]);
  }
  const segs = transformPath(shapeOf(el), at), k = matrixScale(at);
  const fill = parseColor(css.fill), stroke = parseColor(css.stroke), width = parseFloat(css['stroke-width']) * k;
  const shape = (c, key, extra) => ({ segs, style: { [key]: c.slice(0, 3), [`${key}Opacity`]: c[3] * parseFloat(css[`${key}-opacity`]), ...extra } });
  const out = [];
  if (fill) out.push(shape(fill, 'fill', { evenodd: css['fill-rule'] === 'evenodd' }));
  if (stroke && width > 0) {
    out.push(shape(stroke, 'stroke', {
      width, cap: { round: 1, square: 2 }[css['stroke-linecap']] ?? 0, join: { round: 1, bevel: 2 }[css['stroke-linejoin']] ?? 0, miter: Math.max(1, parseFloat(css['stroke-miterlimit'])),
      dash: css['stroke-dasharray'] === 'none' ? [] : css['stroke-dasharray'].split(/[\s,]+/).filter(Boolean).map((v) => parseFloat(v) * k), dashOffset: parseFloat(css['stroke-dashoffset']) * k,
    }));
  }
  return wrap(out);
}

const pdfBlend = (b) => (b === 'normal' || b === 'source-over' ? 'Normal' : b.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(''));

/** Añade al PDF una página vectorial con el encuadre. cache: Map compartido entre páginas para no repetir imágenes. */
export async function addVectorPage(app, pdf, { frame, scale, layers, background, grid, task, cache = new Map() }) {
  const pt = frame.phys * 0.75, page = multiply(scaling(pt), frame.m);
  const place = (r) => multiply(page, [r.w, 0, 0, r.h, r.x, r.y]);

  const embed = async (ctx, opaque = false) => {
    const { width, height } = ctx.canvas;
    const { rgb, alpha } = await packPixels(width, [{ pixels: ctx.getImageData(0, 0, width, height).data, rows: height }], { opaque });
    release(ctx);
    return pdf.image({ width, height, data: rgb, smask: alpha && pdf.image({ width, height, data: alpha, colors: 1 }) });
  };
  const embedAsset = async (id) => {
    if (cache.has(id)) return cache.get(id);
    const blob = await app.assets.blob(id), bytes = blob && new Uint8Array(await blob.arrayBuffer()), info = bytes && jpegInfo(bytes);
    let ref = null;
    if (info && info.orientation === 1 && [1, 3].includes(info.components)) ref = pdf.jpeg({ ...info, data: bytes });
    else if (blob) {
      const bmp = app.assets.bitmap(id), k = Math.min(1, 8192 / Math.max(bmp.width, bmp.height));
      const ctx = newCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)), { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, ctx.canvas.width, ctx.canvas.height);
      ref = await embed(ctx);
    }
    cache.set(id, ref);
    return ref;
  };
  const shapes = async (painter, list) => {
    for (const s of list) {
      if (s.children) await painter.group({ opacity: s.opacity, blend: pdfBlend(s.blend) }, (p) => shapes(p, s.children));
      else if (s.asset) { const ref = await embedAsset(s.asset); if (ref) painter.image(ref, s.m, s.opacity); }
      else if (s.segs.length) painter.path(s.segs, s.style);
    }
  };
  const drawItem = async (painter, item, black = false) => {
    const f = fragment(app, item, black);
    if (f) {
      let list = null;
      try { list = compile(f.root, page); } catch { /* sin equivalente: va como imagen */ }
      if (list) return shapes(painter, list);
    }
    const r = rasterItem(app, item, frame, scale, black);
    if (r) painter.image(await embed(r.ctx), place(r.rect));
  };
  const drawNodes = async (painter, list) => {
    for (const node of list) {
      await task.step();
      if (node.masks) {
        const mask = await painter.maskOf(async (p) => {
          p.path(rectPath(0, 0, frame.w * pt, frame.h * pt), { fill: [255, 255, 255] });
          for (const m of node.masks) await drawItem(p, m, true);
        });
        await painter.group({ mask }, (p) => drawNodes(p, node.group));
      } else {
        const blend = app.kinds.composite(node);
        if (blend === 'source-over') await drawItem(painter, node);
        else await painter.group({ blend: pdfBlend(blend) }, (p) => drawItem(p, node));
      }
    }
  };

  await pdf.page(frame.w * pt, frame.h * pt, async (painter) => {
    const color = app.doc.settings.background;
    if (background && color !== 'transparent') painter.path(rectPath(0, 0, frame.w * pt, frame.h * pt), { fill: parseColor(color).slice(0, 3) });
    if (grid) { const r = await rasterArea(app, frame.rect, scale, gridLayerless, task); painter.image(await embed(r.ctx), place(r.rect)); }
    for (const [i, layer] of layers.entries()) {
      await task.step(i / layers.length);
      const items = itemsIn(app, frame, layer);
      if (!items.length) continue;
      const plan = planLayer(app, items);
      if (plan.flat) {
        const box = overlap(contentRect(items, maskRules(app), 1) ?? frame.rect, frame.rect);
        if (!box) continue;
        const r = await rasterArea(app, box, scale, { layers: [{ ...layer, opacity: 1 }], only: frame.only }, task);
        painter.image(await embed(r.ctx), place(r.rect), layer.opacity);
        continue;
      }
      const isolated = layer.opacity < 1 || items.some((it) => app.kinds.composite(it) !== 'source-over');
      if (isolated) await painter.group({ opacity: layer.opacity }, (p) => drawNodes(p, plan.nodes));
      else await drawNodes(painter, plan.nodes);
    }
  });
}
