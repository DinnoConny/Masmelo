// Tipo de elemento 'image': { asset, w, h, m, opacity, alpha, page? }.
// page = { doc, name, n, w, h }: página de un PDF, con su tamaño en puntos.
import { multiply, invert, applyMatrix, transformRect, matrixScale } from '../../core/geom.js';
import { insideBox } from './math.js';

const inverses = new WeakMap();
const inverseOf = (it) => { let m = inverses.get(it); if (!m) inverses.set(it, m = invert(it.m)); return m; };
const box = (it) => ({ x: 0, y: 0, w: it.w, h: it.h });
const at = (it, pairs) => pairs.map(([u, v]) => applyMatrix(it.m, u * it.w, v * it.h));

// Mitades sucesivas de cada imagen: alejado se ve limpio y se pinta mucho más rápido.
const levels = new WeakMap();
function levelFor(bitmap, scale) {
  if (!(scale < 0.5)) return bitmap;
  let list = levels.get(bitmap);
  if (!list) levels.set(bitmap, list = [bitmap]);
  const want = Math.min(6, Math.floor(Math.log2(1 / scale)));
  while (list.length <= want) {
    const prev = list[list.length - 1];
    if (Math.max(prev.width, prev.height) <= 64) break;
    const c = document.createElement('canvas');
    c.width = Math.max(1, prev.width >> 1); c.height = Math.max(1, prev.height >> 1);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(prev, 0, 0, c.width, c.height);
    list.push(c);
  }
  return list[Math.min(want, list.length - 1)];
}

function placeholder(ctx, { w, h }) {
  const s = Math.min(w, h), line = s * 0.012;
  ctx.fillStyle = 'rgba(128,126,122,.16)'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(128,126,122,.5)'; ctx.lineWidth = line;
  ctx.strokeRect(line / 2, line / 2, w - line, h - line);
  const r = s * 0.1;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 1.5 * r, h / 2 + r); ctx.lineTo(w / 2 - 0.4 * r, h / 2 - 0.5 * r); ctx.lineTo(w / 2 + 0.3 * r, h / 2 + 0.3 * r);
  ctx.lineTo(w / 2 + 0.7 * r, h / 2 - 0.1 * r); ctx.lineTo(w / 2 + 1.5 * r, h / 2 + r); ctx.closePath(); ctx.stroke();
}

export const imageKind = {
  draw(ctx, it, env) {
    ctx.transform(...it.m);
    ctx.globalAlpha *= it.opacity ?? 1;
    const bitmap = env.asset(it.asset);
    if (!bitmap) { if (!env.exporting) placeholder(ctx, it); return; }
    if (it.alpha === false) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, it.w, it.h); }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const scale = (env.zoom * matrixScale(it.m) * it.w) / bitmap.width;
    ctx.drawImage(levelFor(bitmap, scale), 0, 0, it.w, it.h);
  },
  bounds: (it) => transformRect(it.m, box(it)),
  transform: (it, m) => ({ ...it, m: multiply(m, it.m) }),
  hit: (it, x, y, tol) => insideBox(it, inverseOf(it), x, y, tol),
  keyPoints: (it) => at(it, [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5], [0.5, 0.5]]),
  outline: (it) => at(it, [[0, 0], [1, 0], [1, 1], [0, 1]]),
  warp: () => null,
  svg(it, ctx) {
    const url = ctx?.assets?.(it.asset);
    if (!url) return '';
    const size = `width="${it.w}" height="${it.h}"`;
    const white = it.alpha === false ? `<rect ${size} fill="#ffffff"/>` : '';
    return `<g transform="matrix(${it.m.join(' ')})" opacity="${it.opacity ?? 1}">${white}<image ${size} preserveAspectRatio="none" href="${url}"/></g>`;
  },
};
