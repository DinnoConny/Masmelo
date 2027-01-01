// Miniatura del dibujo abierto.

import { assetIds } from './merge.js';

const SIDE = 720, RATIO = 4 / 3;

/** Encuadre: la mesa de trabajo o lo dibujado, entero y con la proporción de las tarjetas. */
export function frame(bounds, artboard) {
  let r = artboard;
  if (!r) {
    if (!bounds) return { x: -200, y: -150, w: 400, h: 300 };      // se borró todo: una hoja en blanco
    const m = Math.max(bounds.w, bounds.h, 40) * 0.06;
    r = { x: bounds.x - m, y: bounds.y - m, w: bounds.w + 2 * m, h: bounds.h + 2 * m };
  }
  const w = Math.max(r.w, r.h * RATIO), h = Math.max(r.h, r.w / RATIO);
  return { x: r.x - (w - r.w) / 2, y: r.y - (h - r.h) / 2, w, h };
}

/** → { id, blob } o null si no se puede. */
export async function capture(app) {
  const { doc, scene, kinds, assets } = app, id = doc.meta.id;
  const images = assetIds([...doc.all()].filter((it) => it.type !== 'stroke'));
  if (images.length) await Promise.race([assets.ready(images).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  if (doc.meta.id !== id) return null;
  const rect = frame(kinds.boundsOf(doc.layers.filter((l) => l.visible).flatMap((l) => doc.list(l.id))), doc.settings.artboard);
  if (!(rect.w > 0 && rect.h > 0)) return null;
  const scale = SIDE / Math.max(rect.w, rect.h), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rect.w * scale)); canvas.height = Math.max(1, Math.round(rect.h * scale));
  scene.renderTo(canvas.getContext('2d'), { rect, scale });
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.86));
  return blob && { id, blob };
}
