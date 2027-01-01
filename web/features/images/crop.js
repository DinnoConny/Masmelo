// Editor de recorte: ventana con la imagen y un marco que se arrastra.
import { h, drag } from '../../core/ui.js';
import { dragCrop, aspectCrop } from './math.js';
import { canvasOf } from './decode.js';

const HANDLES = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

/** Pide un recorte. Devuelve { x, y, w, h } en píxeles del bitmap, o null si no cambia nada. */
export async function askCrop(ui, bitmap) {
  const full = { x: 0, y: 0, w: bitmap.width, h: bitmap.height };
  const k = Math.min(1, Math.min(innerWidth - 80, 820) / full.w, Math.max(160, innerHeight - 300) / full.h);
  const shown = { w: full.w * k, h: full.h * k };
  let crop = { ...full }, aspect = null;

  const dpr = Math.min(devicePixelRatio || 1, 2), ctx = canvasOf(shown.w * dpr, shown.h * dpr);
  ctx.drawImage(bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height);
  const frame = h('div.crop-frame', {}, HANDLES.map((id) => h(`i.crop-handle.${id}`, { dataset: { id } })));
  const size = h('span.muted.crop-size');
  const paint = () => {
    Object.assign(frame.style, { left: `${crop.x * k}px`, top: `${crop.y * k}px`, width: `${crop.w * k}px`, height: `${crop.h * k}px` });
    frame.classList.toggle('fixed', !!aspect);
    size.textContent = `${Math.round(crop.w)} × ${Math.round(crop.h)} px`;
  };
  drag(frame, {
    start: (e) => ({ from: crop, handle: e.target.dataset.id ?? 'move' }),
    move: (s, dx, dy) => { crop = dragCrop(s.from, s.handle, dx / k, dy / k, full, aspect, 24 / k); paint(); },
  });
  const ratios = [['free', 'Libre', null], ['image', 'Original', full.w / full.h], ['1', '1:1', 1], ['43', '4:3', 4 / 3], ['169', '16:9', 16 / 9]];
  const choose = (id) => { aspect = ratios.find((r) => r[0] === id)[2]; crop = aspect ? aspectCrop(full, aspect) : crop; paint(); };
  paint();
  const result = await ui.dialog({
    title: 'Recortar imagen', width: Math.max(360, shown.w + 40),
    content: h('div.crop', {},
      h('div.crop-stage', { style: { width: `${shown.w}px`, height: `${shown.h}px` } }, ctx.canvas, frame),
      h('div.crop-tools', {}, ui.segmented('Proporción', ratios.map(([id, text]) => [id, text]), 'free', choose), size)),
    actions: [{ label: 'Cancelar', value: null }, { label: 'Recortar', primary: true, value: () => crop }],
  });
  if (!result) return null;
  const x = Math.round(result.x), y = Math.round(result.y);
  const r = { x, y, w: Math.max(1, Math.min(full.w - x, Math.round(result.w))), h: Math.max(1, Math.min(full.h - y, Math.round(result.h))) };
  return r.w === full.w && r.h === full.h ? null : r;
}
