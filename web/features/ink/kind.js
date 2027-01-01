// El tipo de elemento 'stroke': lo que el núcleo y los demás módulos necesitan de un trazo.

import { STRIDE, IDENTITY, applyMatrix, matrixScale, boundsOfPoints, inflate, mapPoints, segmentDistance, pointInPolygon, distance } from '../../core/geom.js';
import { specFor, lawOf, isMask } from './brushes.js';
import { COVER } from './textures.js';
import { Tracer, decimals } from './tracer.js';
import { Path } from './path.js';
import { SvgPath } from './outline.js';

/** Datos de trazo desde los vértices ya suavizados: con smoothing 0 dan la misma línea. */
export function centerline(renderer, item) {
  if (!item.smoothing) return item.points;
  const { V, m } = renderer.geometry(item), { toRaw = (p) => p } = specFor(item), out = [];
  for (let i = 0; i < V.x.length; i++) {
    const [x, y] = m ? applyMatrix(m, V.x[i], V.y[i]) : [V.x[i], V.y[i]];
    out.push(x, y, toRaw(V.p[i]), V.t[i], V.a[i], V.ms[i]);
  }
  return out;
}

const widths = new WeakMap();
/** Semigrosor en el punto crudo i. */
export function halfWidth(item, i) {
  const spec = specFor(item);
  if (spec.wire) return (item.size * (item.unit ?? 1)) / 2;
  const raw = !item.smoothing || item.points.length === STRIDE, law = lawOf(item), key = `${item.brush}${law}${raw}`;
  let list = widths.get(item.points)?.[key];
  if (!list) {
    const t = new Tracer(spec, { size: 2, smoothing: 0, unit: item.unit ?? 1, law, raw });
    t.push(item.points); t.finish(); list = t.samples.r;
    widths.set(item.points, { ...widths.get(item.points), [key]: list });
  }
  return ((list[Math.min(i, list.length - 1)] ?? 1) * item.size) / 2;
}

function subdivide(points, fn, tol) {
  const out = [];
  const put = (p) => { const [x, y] = fn(p[0], p[1]); out.push(x, y, p[2], p[3], p[4], p[5]); };
  const walk = (a, b, depth) => {
    if (depth > 7 || distance(a[0], a[1], b[0], b[1]) < 2 * tol) return;
    const mid = a.map((v, i) => (v + b[i]) / 2);
    const bend = (p, t) => { const [x, y] = fn(p[0], p[1]), [x0, y0] = fn(a[0], a[1]), [x1, y1] = fn(b[0], b[1]); return distance(x, y, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); };
    const quarter = a.map((v, i) => v + (b[i] - v) * 0.25), last = a.map((v, i) => v + (b[i] - v) * 0.75);
    if (Math.max(bend(mid, 0.5), bend(quarter, 0.25), bend(last, 0.75)) < tol) return;
    walk(a, mid, depth + 1); put(mid); walk(mid, b, depth + 1);
  };
  let prev = null;
  for (let i = 0; i < points.length; i += STRIDE) {
    const p = points.slice(i, i + STRIDE);
    if (prev) walk(prev, p, 0);
    put(p); prev = p;
  }
  return out;
}

export function createKind(renderer) {
  const pairs = (item) => renderer.vertices(item);
  return {
    draw: renderer.draw,
    /** Como draw, por pasos: un trazo muy largo no bloquea. */
    steps: renderer.steps,
    /** ¿Conviene repintar por trozos la zona donde aparece? */
    long: (item) => item.points.length > STRIDE * (['soft', 'water'].includes(specFor(item).mode) ? 100 : 400),
    composite: (item) => specFor(item).composite ?? 'source-over',
    bounds(item) {
      const spec = specFor(item), known = renderer.cached(item);
      if (known?.live || (item.smoothing ?? 0) > 0.45) { const b = renderer.bounds(item); if (b) return spec.wire ? inflate(b, item.size * (item.unit ?? 1)) : b; }
      let p = 0, t = 0;                                     // null y NaN no pasan la comparación
      const pts = item.points, unit = item.unit ?? 1;
      for (let i = 2; i < pts.length; i += STRIDE) { if (pts[i] > p) p = pts[i]; if (pts[i + 1] > t) t = pts[i + 1]; }
      const curved = item.smoothing && lawOf(item) > 1;        // entre puntos lejanos la curva se sale del polígono
      const box = (curved ? Path.box(pts, unit) : boundsOfPoints(pts)) ?? { x: 0, y: 0, w: 0, h: 0 };
      if (spec.mode === 'area' && item.points.length > 2 * STRIDE) return inflate(box, unit);
      // El suavizado puede asomar un pelo por fuera del recorrido.
      return inflate(box, (spec.reach(p, t) * item.size * (spec.wire ? unit * 1.5 : 1)) / 2 + (item.smoothing ? unit : 0));
    },
    transform(item, m, { size = true } = {}) {
      const k = matrixScale(m), points = mapPoints(item.points, (x, y) => applyMatrix(m, x, y));
      const turned = Math.abs(m[1]) > 1e-9 || Math.abs(m[2]) > 1e-9 || m[0] < 0 || m[3] < 0;
      if (turned) for (let i = 4; i < points.length; i += STRIDE) {
        const c = Math.cos(points[i]), s = Math.sin(points[i]);
        points[i] = Math.atan2(m[1] * c + m[3] * s, m[0] * c + m[2] * s);
      }
      const spec = specFor(item), grow = size && !spec.wire;
      const out = { ...item, points, unit: (item.unit ?? 1) * (k || 1), size: grow ? item.size * k : item.size };
      const similar = Math.abs(m[0] - m[3]) < 1e-9 && Math.abs(m[1] + m[2]) < 1e-9 && k > 0;
      if (similar && (grow || Math.abs(k - 1) < 1e-9) && !(turned && (item.brush === 'fountain' || spec.mode === 'nib'))) renderer.derive(item, out, m);
      return out;
    },
    hit(item, x, y, tol) {
      const V = pairs(item), spec = specFor(item), wire = spec.wire ? 0 : 1;
      if (V.length === 1) return distance(x, y, V[0][0], V[0][1]) <= V[0][2] * wire + tol;
      if (spec.mode === 'area' && pointInPolygon(x, y, V)) return true;
      for (let i = 1; i < V.length; i++) {
        const a = V[i - 1], b = V[i], { d, t } = segmentDistance(x, y, a[0], a[1], b[0], b[1]);
        if (d <= (spec.mode === 'area' ? 0 : (a[2] + (b[2] - a[2]) * t) * wire) + tol) return true;
      }
      return false;
    },
    keyPoints(item) {
      const V = pairs(item), n = V.length, out = [V[0], V[n - 1]].map(([x, y]) => [x, y]);
      for (let i = 1; i < n - 1 && out.length < 26; i++) {
        const ax = V[i][0] - V[i - 1][0], ay = V[i][1] - V[i - 1][1], bx = V[i + 1][0] - V[i][0], by = V[i + 1][1] - V[i][1];
        if (ax * bx + ay * by < 0.8 * Math.hypot(ax, ay) * Math.hypot(bx, by)) out.push([V[i][0], V[i][1]]);
      }
      const b = boundsOfPoints(V.flatMap(([x, y]) => [x, y]), 2);
      out.push([b.x + b.w / 2, b.y + b.h / 2]);
      return out;
    },
    outline: (item) => pairs(item).map(([x, y]) => [x, y]),
    warp: (item, fn) => ({ ...item, points: subdivide(item.points, fn, 0.3 * (item.unit ?? 1)) }),
    svg(item, ctx) {
      const spec = specFor(item), g = renderer.geometry(item), mask = isMask(item.brush);
      const data = (inset) => renderer.write(item, new SvgPath(decimals(g.unit)), inset).toString();
      const color = mask ? (/^#/.test(ctx?.background ?? '') ? ctx.background : '#ffffff') : item.color;
      const alpha = (k = 1) => { const a = +(item.opacity * k).toFixed(3); return a < 1 ? ` opacity="${a}"` : ''; };
      const m = g.m && g.m.some((v, i) => Math.abs(v - IDENTITY[i]) > 1e-9) ? ` transform="matrix(${g.m.map((v) => +v.toFixed(6)).join(' ')})"` : '';
      const line = (width, extra = '') => `<path d="${data()}" fill="none" stroke="${color}" stroke-width="${+width.toFixed(4)}" stroke-linecap="round" stroke-linejoin="round"${extra}${m}/>`;
      if (spec.mode === 'line') return line(spec.wire ? g.size * g.unit : g.size, alpha());
      if (spec.mode === 'soft') {
        const id = `suave-${item.id ?? 'x'}`, b = renderer.boxOf({ ...g, m: null }), r = g.size / 2, n = (v) => +v.toFixed(3);
        return `<filter id="${id}" filterUnits="userSpaceOnUse" x="${n(b.x - r)}" y="${n(b.y - r)}" width="${n(b.w + 2 * r)}" height="${n(b.h + 2 * r)}"><feGaussianBlur stdDeviation="${n(r * 0.3)}"/></filter>${line(r * 1.1, `${alpha(0.95)} filter="url(#${id})"`)}`;
      }
      const fill = (d, k, extra = '') => `<path d="${d}" fill="${color}"${alpha(k)}${extra}${m}/>`;
      if (spec.mode === 'water') return fill(data(), 0.62, ' style="mix-blend-mode:multiply"');
      if (spec.mode === 'pencil') { const lv = g.chunks.reduce((s, c) => s + c.level, 0) / (g.chunks.length || 1); return fill(data(), COVER[spec.grain][Math.round(lv)]); }
      return fill(data());
    },
  };
}
