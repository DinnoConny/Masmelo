// Tipo 'label': etiqueta de medida fija.
//
// Ligada: { targets: [ids], measure: 'w'|'h'|'length'|'area', edge: 0|1, along, out, angle (giro de la caja) }. El sitio y el
//         texto se deducen del elemento al dibujar; nunca se guardan.
// Libre:  { targets: null, a: [x, y], b: [x, y] }. Cota de la regla.
// Comunes: size (alto del texto en el mundo), arrows, color (null = contraste con el fondo), opacity.

import { applyMatrix, matrixScale, distance, segmentDistance, boundsOfPairs, inflate } from '../../core/geom.js';
import { hexToRgb } from '../../core/util.js';
import { frameOf, edgeOf, placeOn, valueOf } from './geometry.js';

export const FONT = '600 {}px "Segoe UI Variable Text", "Segoe UI", system-ui, Roboto, sans-serif';
const ruler = document.createElement('canvas').getContext('2d');
ruler.font = FONT.replace('{}', 100);
const widths = new Map();
/** Ancho del texto para un alto de letra dado. */
export function textWidth(text, size) {
  let w = widths.get(text);
  if (w == null) { w = ruler.measureText(text).width / 100; if (widths.size > 500) widths.clear(); widths.set(text, w); }
  return w * size;
}

const darkPaper = (bg) => { if (!bg?.startsWith('#')) return false; const [r, g, b] = hexToRgb(bg); return 0.299 * r + 0.587 * g + 0.114 * b < 128; };

/** Giro del texto para leerlo de pie en pantalla: sigue la línea sin quedar nunca boca abajo. */
export function uprightAngle(lineAngle, viewRot) {
  let s = lineAngle + viewRot;
  s = Math.atan2(Math.sin(s), Math.cos(s));
  if (s > Math.PI / 2 - 1e-6) s -= Math.PI; else if (s <= -Math.PI / 2 - 1e-6) s += Math.PI;
  return s - viewRot;
}

/** Geometría de dibujo en el mundo: { text, x, y, ang, tw, lines: [[p, q]], heads: [[p, q, r]] }. */
export function layout({ a, b, at, ext, text, size, dim }, viewRot = 0) {
  const tw = textWidth(text, size);
  if (!dim) return { text, x: at[0], y: at[1], ang: -viewRot, tw, lines: [], heads: [] };
  const len = distance(...a, ...b) || 1e-9, t = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n = [-t[1], t[0]];
  const on = (d, o = 0) => [a[0] + t[0] * d + n[0] * o, a[1] + t[1] * d + n[1] * o];
  const ang = uprightAngle(Math.atan2(t[1], t[0]), viewRot), head = size * 0.62, gap = tw + size * 0.7;
  const fits = len > gap + head * 3, lines = [], heads = [];
  // Si el texto no cabe en la línea va encima; si tampoco caben las flechas, se dibujan por fuera.
  const inside = len > head * 2.6;
  if (fits) lines.push([on(inside ? head * 0.8 : 0), on((len - gap) / 2)], [on((len + gap) / 2), on(len - (inside ? head * 0.8 : 0))]);
  else if (inside) lines.push([on(head * 0.8), on(len - head * 0.8)]);
  else lines.push([on(-head * 2), on(-head * 0.8)], [on(0), on(len)], [on(len + head * 0.8), on(len + head * 2)]);
  const s = inside ? 1 : -1, w = head * 0.3;
  heads.push([on(0), on(head * s, w), on(head * s, -w)], [on(len), on(len - head * s, w), on(len - head * s, -w)]);
  for (const [p, q] of ext ?? []) {
    const d = distance(...p, ...q);
    if (d < size * 0.4) continue;
    const u = [(q[0] - p[0]) / d, (q[1] - p[1]) / d], k = size * 0.3;
    lines.push([[p[0] + u[0] * k, p[1] + u[1] * k], [q[0] + u[0] * k, q[1] + u[1] * k]]);
  }
  const mid = on(len / 2), up = [Math.sin(ang), -Math.cos(ang)], lift = fits ? 0 : size * 0.95;
  return { text, x: mid[0] + up[0] * lift, y: mid[1] + up[1] * lift, ang, tw, lines, heads };
}

/** Pinta una etiqueta ya resuelta en coordenadas del mundo. */
export function paintLabel(ctx, r, { viewRot, color, halo }) {
  const g = layout(r, viewRot), { size } = r;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const path = new Path2D();
  for (const [p, q] of g.lines) { path.moveTo(...p); path.lineTo(...q); }
  const tips = new Path2D();
  for (const [p, q, s] of g.heads) { tips.moveTo(...p); tips.lineTo(...q); tips.lineTo(...s); tips.closePath(); }
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = size * 0.085;
  ctx.stroke(path); ctx.fill(tips);
  ctx.translate(g.x, g.y); ctx.rotate(g.ang);
  ctx.font = FONT.replace('{}', 100); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.scale(size / 100, size / 100);                     // letra de 100 px escalada: sin saltos con zoom extremo
  if (halo) { ctx.strokeStyle = halo; ctx.lineWidth = 26; ctx.strokeText(g.text, 0, 5); }
  ctx.fillText(g.text, 0, 5);
}

export function createLabelKind(app, { text }) {
  const { doc, kinds, view } = app;
  const colorOf = (item) => item.color ?? (darkPaper(doc.settings.background) ? '#f1f0ee' : '#22201f');
  const haloOf = () => (doc.settings.background?.startsWith('#') ? doc.settings.background : '#ffffff');

  /** Etiqueta con su sitio y su texto de ahora; null si sus elementos ya no están. */
  function resolve(item) {
    if (!item.targets) {
      const mid = [(item.a[0] + item.b[0]) / 2, (item.a[1] + item.b[1]) / 2];
      return { a: item.a, b: item.b, at: mid, ext: null, size: item.size, dim: true, text: text('length', distance(...item.a, ...item.b)) };
    }
    const frame = frameOf(item.targets.map(doc.get).filter(Boolean), kinds, item.angle);
    const value = frame && valueOf(frame, item.measure);
    if (!(value > 0)) return null;
    const edge = edgeOf(frame, item.measure, item.edge);
    return { ...placeOn(edge, item.along, item.out), edge, size: item.size, dim: edge.dim && item.arrows !== false, text: text(item.measure, value) };
  }
  // El giro de la vista cambia la orientación del texto: la caja cubre cualquier giro.
  function bounds(item) {
    const r = resolve(item);
    if (!r) return { x: 0, y: 0, w: 0, h: 0 };
    const reach = Math.hypot(textWidth(r.text, r.size) / 2, r.size) + r.size;
    const around = inflate({ x: r.at[0], y: r.at[1], w: 0, h: 0 }, reach);
    const pts = [[around.x, around.y], [around.x + around.w, around.y + around.h]];
    if (r.dim) pts.push(...boxCorners(inflate(boundsOfPairs([r.a, r.b, ...(r.ext ?? []).flat()]), r.size * 1.5)));
    return boundsOfPairs(pts);
  }
  const boxCorners = (b) => [[b.x, b.y], [b.x + b.w, b.y + b.h]];

  return {
    resolve,
    bounds,
    draw(ctx, item, env) {
      if (env.exporting && !doc.settings.units?.on) return;
      const r = resolve(item);
      if (!r || item.size * env.zoom < 1.5) return;
      const m = ctx.getTransform();
      ctx.globalAlpha *= item.opacity ?? 1;
      paintLabel(ctx, r, { viewRot: Math.atan2(m.b, m.a), color: colorOf(item), halo: haloOf() });
    },
    transform(item, m, { size = true } = {}) {
      const k = size ? matrixScale(m) : 1;
      if (!item.targets) return { ...item, a: applyMatrix(m, ...item.a), b: applyMatrix(m, ...item.b), size: item.size * k };
      // Ligada: si su elemento se mueve con ella ya la lleva; si se mueve sola, cambia el desplazamiento.
      if (item.targets.some((id) => app.selection.has(id))) return { ...item, size: item.size * k };
      const r = resolve(item);
      if (!r) return item;
      const [x, y] = applyMatrix(m, ...r.at), dx = x - r.at[0], dy = y - r.at[1], { t, n } = r.edge;
      return { ...item, size: item.size * k, along: item.along + dx * t[0] + dy * t[1], out: item.out + dx * n[0] + dy * n[1] };
    },
    hit(item, x, y, tol) {
      const r = resolve(item);
      if (!r) return false;
      const g = layout(r, view.rot), dx = x - g.x, dy = y - g.y, c = Math.cos(-g.ang), s = Math.sin(-g.ang);
      if (Math.abs(dx * c - dy * s) <= g.tw / 2 + r.size * 0.3 + tol && Math.abs(dx * s + dy * c) <= r.size * 0.7 + tol) return true;
      return g.lines.some(([p, q]) => segmentDistance(x, y, ...p, ...q).d <= tol + r.size * 0.1);
    },
    keyPoints(item) { const r = resolve(item); return !r ? [] : r.dim ? [r.a, r.at, r.b] : [r.at]; },
    svg(item) {
      const r = doc.settings.units?.on ? resolve(item) : null;
      if (!r) return '';
      const g = layout(r, 0), f = (v) => +v.toFixed(3), color = colorOf(item), { size } = r;
      const d = g.lines.map(([p, q]) => `M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}`).join('');
      const tips = g.heads.map((h) => `M${h.map((p) => `${f(p[0])} ${f(p[1])}`).join('L')}Z`).join('');
      const safe = g.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      return `<g${(item.opacity ?? 1) < 1 ? ` opacity="${f(item.opacity)}"` : ''}>`
        + (d ? `<path d="${d}" fill="none" stroke="${color}" stroke-width="${f(size * 0.085)}" stroke-linecap="round"/>` : '')
        + (tips ? `<path d="${tips}" fill="${color}"/>` : '')
        + `<text transform="translate(${f(g.x)} ${f(g.y)}) rotate(${f((g.ang * 180) / Math.PI)})" y="${f(size * 0.05)}" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, system-ui, Roboto, sans-serif" font-weight="600" font-size="${f(size)}" fill="${color}" stroke="${haloOf()}" stroke-width="${f(size * 0.26)}" stroke-linejoin="round" paint-order="stroke">${safe}</text></g>`;
    },
  };
}
