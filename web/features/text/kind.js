// Tipo de elemento 'text': { text, m, size, font, color, opacity, align, bold, italic, width, leading?, frame? }.

import { multiply, invert, applyMatrix, matrixScale, transformRect, corners, containsPoint, inflate, union } from '../../core/geom.js';
import { round } from '../../core/util.js';
import { layout, stackOf, escapeXml, anchorX } from './layout.js';
import { frameOf } from './frame.js';

const UNIT = 100;       // se mide y se pinta a 100 px y se escala: el resultado no depende del zoom
const ctx = document.createElement('canvas').getContext('2d');
const LIMIT = 4000;
const widths = new Map();
const layouts = new WeakMap();

export const fontOf = ({ font, bold, italic }, px = UNIT) => `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${px}px ${stackOf(font)}`;

function prepare(target, item) {
  target.font = fontOf(item);
  target.textBaseline = 'alphabetic'; target.textAlign = 'left';
  if ('textRendering' in target) target.textRendering = 'geometricPrecision';
}
function measurer(item) {
  const font = fontOf(item);
  return (text) => {
    const key = `${font}|${text}`;
    let m = widths.get(key);
    if (!m) {
      prepare(ctx, item);
      const t = ctx.measureText(text);
      m = { width: t.width / UNIT, left: t.actualBoundingBoxLeft / UNIT, right: t.actualBoundingBoxRight / UNIT, ascent: t.fontBoundingBoxAscent / UNIT, descent: t.fontBoundingBoxDescent / UNIT };
      if (widths.size > LIMIT) widths.clear();
      widths.set(key, m);
    }
    return m;
  };
}
export function layoutOf(item) {
  let l = layouts.get(item);
  if (!l) { const measure = measurer(item); l = layout(item, measure, measure('Hg')); layouts.set(item, l); }
  return l;
}
/** Aplica un cambio sin que se mueva el lado al que está alineado el texto. */
export function reshape(item, patch) {
  const next = { ...item, ...patch };
  const dx = anchorX(next.align, layoutOf(item).w) - anchorX(next.align, layoutOf(next).w);
  return dx ? { ...next, m: multiply(next.m, [1, 0, 0, 1, dx, 0]) } : next;
}

const box = (item) => { const l = layoutOf(item); return frameOf(item, l)?.box ?? { x: 0, y: 0, w: l.w, h: l.h }; };

export const textKind = {
  draw(target, item) {
    const l = layoutOf(item), k = item.size / UNIT;
    target.transform(...item.m);
    target.globalAlpha *= item.opacity ?? 1;
    const frame = frameOf(item, l);
    if (frame) {
      const { box: b, radius, fill, thickness } = frame;
      target.save();
      target.beginPath(); target.roundRect(b.x, b.y, b.w, b.h, radius);
      if (fill) { target.fillStyle = fill; target.fill(); target.globalAlpha *= 0.18; }
      target.strokeStyle = item.color; target.lineWidth = thickness; target.stroke();
      target.restore();
    }
    target.fillStyle = item.color;
    prepare(target, item);
    target.scale(k, k);
    for (const line of l.lines) if (line.text) target.fillText(line.text, line.x / k, line.y / k);
  },
  bounds(item) {
    const l = layoutOf(item), frame = frameOf(item, l);
    return transformRect(item.m, frame ? union(l.ink, inflate(frame.box, frame.thickness / 2)) : l.ink);
  },
  transform: (item, m) => ({ ...item, m: multiply(m, item.m) }),
  hit(item, x, y, tol) {
    const [lx, ly] = applyMatrix(invert(item.m), x, y);
    return containsPoint(inflate(box(item), tol / (matrixScale(item.m) || 1)), lx, ly);
  },
  keyPoints(item) { const b = box(item); return [...corners(b), [b.x + b.w / 2, b.y + b.h / 2]].map(([x, y]) => applyMatrix(item.m, x, y)); },
  outline: (item) => corners(box(item)).map(([x, y]) => applyMatrix(item.m, x, y)),
  svg(item) {
    const l = layoutOf(item), n = (v) => round(v, 4);
    const anchor = { center: 'middle', right: 'end' }[item.align] ?? 'start', x = n(anchorX(item.align, l.w));
    const rows = l.lines.filter((r) => r.text.trim()).map((r) => `<tspan x="${x}" y="${n(r.y)}">${escapeXml(r.text)}</tspan>`).join('');
    const matrix = `matrix(${item.m.map((v) => round(v, 6)).join(' ')})`;
    const frame = frameOf(item, l);
    const rect = frame ? `<rect transform="${matrix}" x="${n(frame.box.x)}" y="${n(frame.box.y)}" width="${n(frame.box.w)}" height="${n(frame.box.h)}" rx="${n(frame.radius)}" fill="${frame.fill ?? 'none'}" stroke="${escapeXml(item.color)}" stroke-width="${n(frame.thickness)}" stroke-opacity="${frame.fill ? 0.18 : 1}" opacity="${n(item.opacity ?? 1)}"/>` : '';
    const text = `<text transform="${matrix}" font-family="${escapeXml(stackOf(item.font))}" font-size="${n(item.size)}"`
      + `${item.bold ? ' font-weight="700"' : ''}${item.italic ? ' font-style="italic"' : ''} text-anchor="${anchor}" fill="${escapeXml(item.color)}"`
      + `${(item.opacity ?? 1) < 1 ? ` fill-opacity="${n(item.opacity)}"` : ''} xml:space="preserve">${rows}</text>`;
    return frame ? `<g>${rect}${text}</g>` : text;
  },
};
