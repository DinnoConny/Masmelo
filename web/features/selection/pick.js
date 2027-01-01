// Qué elementos toca un lazo y cómo cambia la selección. Funciones puras.

import { pointInPolygon, boundsOfPairs, intersects, containsRect } from '../../core/geom.js';

const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
export function segmentsCross(a, b, c, d) {
  const d1 = cross(c[0], c[1], d[0], d[1], a[0], a[1]), d2 = cross(c[0], c[1], d[0], d[1], b[0], b[1]);
  const d3 = cross(a[0], a[1], b[0], b[1], c[0], c[1]), d4 = cross(a[0], a[1], b[0], b[1], d[0], d[1]);
  return d1 > 0 !== d2 > 0 && d3 > 0 !== d4 > 0;
}

/** ¿El lazo poly toma este contorno? partial: basta con tocarlo; si no, debe quedar entero dentro. */
export function lassoTakes(poly, outline, { closed = false, partial = true, polyBox = boundsOfPairs(poly) } = {}) {
  const box = boundsOfPairs(outline);
  if (!box || !polyBox) return false;
  if (!partial) return containsRect(polyBox, box) && outline.every(([x, y]) => pointInPolygon(x, y, poly)) && !crosses(poly, outline, closed);
  if (!intersects(polyBox, box)) return false;
  if (outline.some(([x, y]) => pointInPolygon(x, y, poly))) return true;
  if (crosses(poly, outline, closed)) return true;
  return closed && pointInPolygon(poly[0][0], poly[0][1], outline);
}
function crosses(poly, outline, closed) {
  const n = outline.length - (closed ? 0 : 1);
  for (let i = 0; i < n; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length], seg = boundsOfPairs([a, b]);
    for (let j = 0, k = poly.length - 1; j < poly.length; k = j++) {
      const p = poly[k], q = poly[j];
      if (Math.max(p[0], q[0]) < seg.x || Math.min(p[0], q[0]) > seg.x + seg.w || Math.max(p[1], q[1]) < seg.y || Math.min(p[1], q[1]) > seg.y + seg.h) continue;
      if (segmentsCross(a, b, p, q)) return true;
    }
  }
  return false;
}

/** Añade los grupos completos. items: todos los elementos elegibles por grupo. */
export function expandGroups(ids, items) {
  const out = new Set(ids), groups = new Set();
  const list = [...items];
  // Desagrupar el diagrama no separa las puntas del cuerpo de una flecha.
  const key = (it) => it.group || it.connector?.id;
  for (const it of list) if (key(it) && out.has(it.id)) groups.add(key(it));
  if (groups.size) for (const it of list) if (groups.has(key(it))) out.add(it.id);
  return [...out];
}

/** Lo nuevo se suma; si todo lo tomado ya estaba elegido, se resta. */
export function combine(current, taken) {
  const now = new Set(current);
  if (taken.length && taken.every((id) => now.has(id))) for (const id of taken) now.delete(id);
  else for (const id of taken) now.add(id);
  return [...now];
}
