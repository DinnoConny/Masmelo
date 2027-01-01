// Pintado de la cuadrícula en píxeles de dispositivo, para que salga nítida con cualquier zoom.
import { applyMatrix, invert, transformRect } from '../../core/geom.js';
import { hexToRgb } from '../../core/util.js';
import { gridLines, gridNodes } from './lattice.js';

/** Tinta automática: oscura sobre fondos claros y clara sobre oscuros. */
export function inkFor(background) {
  if (!/^#[0-9a-f]{3,8}$/i.test(background ?? '')) return '#3a3836';
  const [r, g, b] = hexToRgb(background);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.5 ? '#3a3836' : '#ffffff';
}

export function paintGrid(ctx, env, cfg, artboard) {
  const t = ctx.getTransform(), m = [t.a, t.b, t.c, t.d, t.e, t.f], { width: w, height: h } = ctx.canvas;
  const k = env.exporting ? Math.max(1, env.zoom) : env.dpr ?? 1, scale = env.zoom / k;
  const region = transformRect(invert(m), { x: 0, y: 0, w, h });
  ctx.save();
  if (cfg.confine && artboard) { ctx.beginPath(); ctx.rect(artboard.x, artboard.y, artboard.w, artboard.h); ctx.clip(); }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.strokeStyle = ctx.fillStyle = cfg.color ?? inkFor(env.background);
  const width = cfg.weight * k;
  if (cfg.type === 'dot') {
    for (const { strength, pts } of gridNodes(cfg, region, scale)) {
      if (!pts.length) continue;
      const r = width * (strength < 0.46 ? 0.95 : 1.35);
      ctx.globalAlpha = Math.min(1, cfg.opacity * strength * 2.6);
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        const [x, y] = applyMatrix(m, pts[i], pts[i + 1]);
        if (r < 1.3) { const s = Math.max(1, Math.round(r * 1.8)); ctx.rect(Math.round(x - s / 2), Math.round(y - s / 2), s, s); }
        else { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 7); }
      }
      ctx.fill();
    }
  } else {
    const lw = Math.max(1, width), thin = Math.min(1, width), odd = Math.round(lw) % 2 ? 0.5 : 0;
    ctx.lineWidth = lw;
    for (const { strength, segs } of gridLines(cfg, region, scale)) {
      if (!segs.length) continue;
      ctx.globalAlpha = cfg.opacity * strength * thin;
      ctx.beginPath();
      for (let i = 0; i < segs.length; i += 4) {
        let [x0, y0] = applyMatrix(m, segs[i], segs[i + 1]), [x1, y1] = applyMatrix(m, segs[i + 2], segs[i + 3]);
        if (Math.abs(x0 - x1) < 0.01) x0 = x1 = Math.round(x0 - odd) + odd;          // alineadas al píxel
        else if (Math.abs(y0 - y1) < 0.01) y0 = y1 = Math.round(y0 - odd) + odd;
        ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}
