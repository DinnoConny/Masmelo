// Qué se exporta y a qué tamaño. Puro: recibe datos, no toca el DOM.

import { union, intersects, inflate, rotation, multiply, translation } from '../../core/geom.js';

export const FORMATS = {
  png: { name: 'PNG', ext: 'png', mime: 'image/png', raster: true, note: 'Imagen sin pérdidas, con transparencia' },
  jpg: { name: 'JPG', ext: 'jpg', mime: 'image/jpeg', raster: true, quality: true, note: 'Imagen ligera, sin transparencia' },
  webp: { name: 'WebP', ext: 'webp', mime: 'image/webp', raster: true, quality: true, note: 'Imagen ligera, con transparencia' },
  pdf: { name: 'PDF', ext: 'pdf', mime: 'application/pdf', note: 'Para imprimir o enviar' },
  svg: { name: 'SVG', ext: 'svg', mime: 'image/svg+xml', vector: true, note: 'Vectores para Illustrator, Figma o Inkscape. Lápiz y acuarela salen sin textura.' },
  psd: { name: 'PSD', ext: 'psd', mime: 'image/vnd.adobe.photoshop', raster: true, note: 'Una capa de Photoshop por cada capa' },
  dxf: { name: 'DXF', ext: 'dxf', mime: 'image/vnd.dxf', vector: true, note: 'Líneas para CAD, en milímetros' },
  masmelo: { name: 'Masmelo', ext: 'masmelo', mime: 'application/x-masmelo', native: true, note: 'Dibujo completo y editable, para copias' },
};
export const PPI = [72, 150, 300, 600];
export const PERCENT = [100, 200, 400];

/**
 * Encuadre: { rect: caja del mundo que lo cubre, m: mundo → encuadre, w, h: tamaño en unidades del mundo,
 * phys: px CSS por unidad (tamaño físico), rotated, only?: Set de ids }.
 */
export const frameOf = (rect, extra = {}) => ({ rect, m: translation(-rect.x, -rect.y), w: rect.w, h: rect.h, phys: 1, rotated: false, ...extra });

/** Lo que se ve en pantalla. Con el lienzo girado, el encuadre gira igual. */
export function visibleFrame({ cx, cy, zoom, rot }, w, h, bounds) {
  const fw = w / zoom, fh = h / zoom;
  if (Math.abs(Math.sin(rot)) < 1e-6 && Math.cos(rot) > 0) return frameOf({ x: cx - fw / 2, y: cy - fh / 2, w: fw, h: fh }, { phys: zoom });
  const m = multiply(translation(fw / 2, fh / 2), multiply(rotation(rot), translation(-cx, -cy)));
  return { rect: bounds, m, w: fw, h: fh, phys: zoom, rotated: true };
}

/** Páginas en orden de lectura: filas de arriba abajo y, en cada fila, de izquierda a derecha. */
export function pageOrder(pages) {
  const rows = [];
  for (const p of [...pages].sort((a, b) => a.rect.y - b.rect.y)) {
    const mid = p.rect.y + p.rect.h / 2, row = rows.find((r) => mid < r.bottom);
    if (row) row.list.push(p); else rows.push({ bottom: p.rect.y + p.rect.h, list: [p] });
  }
  return rows.flatMap((r) => r.list.sort((a, b) => a.rect.x - b.rect.x));
}

/** Tamaño final en píxeles. scale: píxeles por unidad del mundo. */
export const pixelSize = (frame, scale) => ({ width: Math.max(1, Math.round(frame.w * scale)), height: Math.max(1, Math.round(frame.h * scale)) });

const SIDE = 16384;
/** Límites por formato. area: píxeles que el equipo aguanta en un solo canvas. */
export function limitsFor(format, { area, flat = false }) {
  if (format === 'png') return { side: 65000, area: 6e8 };
  if (format === 'pdf') return flat ? { side: 65000, area: 4e8 } : { side: Infinity, area: Infinity };
  if (format === 'webp') return { side: 16383, area };
  if (format === 'psd') return { side: SIDE, area: area / 2 };
  if (format === 'jpg') return { side: SIDE, area };
  return { side: Infinity, area: Infinity };
}
export const fits = ({ width, height }, { side, area }) => width <= side && height <= side && width * height <= area;

/** Franjas horizontales de como mucho `area` píxeles. */
export function strips(width, height, area) {
  const rows = Math.max(1, Math.min(height, Math.floor(area / width))), out = [];
  for (let y = 0; y < height; y += rows) out.push({ y, rows: Math.min(rows, height - y) });
  return out;
}

export const fileName = (name, ext) =>
  `${(name ?? '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/^\.+|[. ]+$/g, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1_') || 'Dibujo'}.${ext}`;

/**
 * Orden de pintado de una capa con sus máscaras: lista de elementos y de grupos { group, masks }.
 * Una máscara solo afecta a lo que ya había debajo de ella en la capa. Devuelve también la profundidad.
 */
export function maskTree(items, { isMask, bounds }) {
  let nodes = [], depth = 0;
  const content = [];
  for (const it of items) {
    const b = bounds(it);
    if (!isMask(it)) { nodes.push(it); content.push(b); continue; }
    if (!content.some((c) => intersects(c, b))) continue;
    const last = nodes[nodes.length - 1];
    if (nodes.length === 1 && last.masks) last.masks.push(it);
    else { nodes = [{ group: nodes, masks: [it] }]; depth++; }
  }
  return { nodes, depth };
}

/** Caja de lo dibujado, sin contar las máscaras, con un margen. */
export function contentRect(items, { isMask, bounds }, margin = 0) {
  let r = null;
  for (const it of items) if (!isMask(it)) r = union(r, bounds(it));
  return r && inflate(r, margin);
}
