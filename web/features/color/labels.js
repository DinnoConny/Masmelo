// Los rótulos se imprimen una vez, a resolución de pantalla. Al girar la carta
// solo se trasladan los visibles, sin girar ni interpolar los glifos.
import { centreOf } from './chart.js';
import { labelInk } from './convert.js';

export function makeLabels(cells, unit, dpr) {
  const size = Math.max(11, Math.min(14, Math.round(unit * 0.115)));
  const atlas = document.createElement('canvas'), w = Math.ceil(unit * 0.34 * dpr), h = Math.ceil(size * 1.5 * dpr);
  atlas.width = 20 * w; atlas.height = Math.ceil(cells.length / 20) * h;
  const ctx = atlas.getContext('2d');
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `600 ${size * dpr}px "Segoe UI", system-ui, sans-serif`;
  const items = cells.map((c, i) => {
    const { r, a } = centreOf(c), x = (i % 20) * w, y = Math.floor(i / 20) * h;
    // El rectángulo del texto cabe en el círculo inscrito incluso a 45°.
    const diameter = Math.min(c.r1 - c.r0, 2 * r * Math.sin((c.a1 - c.a0) / 2)) * unit - 3;
    const limit = Math.sqrt(diameter ** 2 - size ** 2);
    ctx.fillStyle = labelInk(c.hex);
    ctx.fillText(c.code, x + w / 2, y + h / 2, limit * dpr);
    return { x, y, dx: r * Math.cos(a), dy: r * Math.sin(a) };
  });
  return { atlas, items, w, h };
}

/** Recorta al área visible para no duplicar la memoria del lienzo de color. */
export function placeLabels(canvas, labels, centre, radius, unit, dpr) {
  const left = Math.floor(Math.max(-radius, -centre.x)), top = Math.floor(Math.max(-radius, -centre.y));
  const width = Math.ceil(Math.min(radius, innerWidth - centre.x) - left), height = Math.ceil(Math.min(radius, innerHeight - centre.y) - top);
  Object.assign(canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  canvas.width = Math.ceil(width * dpr); canvas.height = Math.ceil(height * dpr);
  const ctx = canvas.getContext('2d'), { atlas, items, w, h } = labels;
  return (turn) => {
    const cos = Math.cos(turn) * unit, sin = Math.sin(turn) * unit;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const { x, y, dx, dy } of items) {
      const px = Math.round((dx * cos - dy * sin - left) * dpr - w / 2), py = Math.round((dy * cos + dx * sin - top) * dpr - h / 2);
      if (px < -w || py < -h || px > canvas.width || py > canvas.height) continue;
      ctx.drawImage(atlas, x, y, w, h, px, py, w, h);
    }
  };
}
