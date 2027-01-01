// Cálculos de colocación y recorte. Puros.
import { multiply, rotation, scaling, translation, matrixScale, applyMatrix } from '../../core/geom.js';
import { clamp } from '../../core/util.js';

/** Escala para que w × h ocupe como mucho `share` de la zona visible. Nunca amplía. */
export const fitScale = (w, h, viewW, viewH, share = 0.8) => Math.min(1, (viewW * share) / w, (viewH * share) / h);

/** Matriz que centra la caja local 0,0,w,h en (x, y) con una escala y un giro. */
export const placement = (w, h, x, y, scale = 1, rot = 0) =>
  multiply(translation(x, y), multiply(rotation(rot), multiply(scaling(scale), translation(-w / 2, -h / 2))));

/** Reparte varias cajas en una cuadrícula centrada en 0,0. Devuelve los centros. */
export function arrange(sizes, gap = 24) {
  const cols = Math.ceil(Math.sqrt(sizes.length));
  const colW = [], rowH = [];
  sizes.forEach(({ w, h }, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    colW[c] = Math.max(colW[c] ?? 0, w); rowH[r] = Math.max(rowH[r] ?? 0, h);
  });
  const centers = (list) => {
    const total = list.reduce((a, b) => a + b, 0) + gap * (list.length - 1);
    let at = -total / 2;
    return list.map((v) => { const c = at + v / 2; at += v + gap; return c; });
  };
  const xs = centers(colW), ys = centers(rowH);
  return sizes.map((_, i) => [xs[i % cols], ys[Math.floor(i / cols)]]);
}

/** Matriz de una imagen nueva w × h que sustituye a item: mismo centro y giro, dentro de la misma caja. */
export function replaceMatrix(item, w, h) {
  const k = Math.min(item.w / w, item.h / h);
  return multiply(item.m, [k, 0, 0, k, (item.w - w * k) / 2, (item.h - h * k) / 2]);
}

/** Cambios del elemento al recortarlo con r, en unidades locales. Lo que queda no se mueve. */
export function cropPatch(item, r) {
  const patch = { w: r.w, h: r.h, m: multiply(item.m, translation(r.x, r.y)) };
  if (item.page) patch.page = { ...item.page, w: (item.page.w * r.w) / item.w, h: (item.page.h * r.h) / item.h };
  return patch;
}

/** ¿Está el punto del mundo en la caja transformada? inv es la inversa de item.m. */
export function insideBox(item, inv, x, y, tol) {
  const [lx, ly] = applyMatrix(inv, x, y), t = tol / (matrixScale(item.m) || 1);
  return lx >= -t && ly >= -t && lx <= item.w + t && ly <= item.h + t;
}

/**
 * Arrastra un tirador del recorte. handle: 'move' o letras n, s, e, w.
 * bounds { w, h }; aspect: ancho / alto, o null. Con proporción fija solo valen las esquinas.
 */
export function dragCrop(r, handle, dx, dy, bounds, aspect = null, min = 8) {
  if (handle === 'move') return { ...r, x: clamp(r.x + dx, 0, bounds.w - r.w), y: clamp(r.y + dy, 0, bounds.h - r.h) };
  const west = handle.includes('w'), north = handle.includes('n');
  const minW = Math.min(min, bounds.w), minH = Math.min(min, bounds.h);
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (west) x0 = clamp(x0 + dx, 0, Math.max(0, x1 - minW));
  if (handle.includes('e')) x1 = clamp(x1 + dx, Math.min(bounds.w, x0 + minW), bounds.w);
  if (north) y0 = clamp(y0 + dy, 0, Math.max(0, y1 - minH));
  if (handle.includes('s')) y1 = clamp(y1 + dy, Math.min(bounds.h, y0 + minH), bounds.h);
  if (!aspect) return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const ax = west ? x1 : x0, ay = north ? y1 : y0;         // esquina quieta
  const w = Math.min(Math.max(x1 - x0, (y1 - y0) * aspect), west ? ax : bounds.w - ax, (north ? ay : bounds.h - ay) * aspect);
  return { x: west ? ax - w : ax, y: north ? ay - w / aspect : ay, w, h: w / aspect };
}

/** Mayor recorte centrado en r con la proporción pedida y dentro de r. */
export function aspectCrop(r, aspect) {
  const w = Math.min(r.w, r.h * aspect), h = w / aspect;
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
}
