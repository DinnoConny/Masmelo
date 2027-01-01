// Orden, alineación y reparto. Funciones puras.

/**
 * Nuevo orden de una capa. list: elementos de abajo arriba; picked: Set de ids;
 * dir: 'front' | 'back' | 'forward' | 'backward'; touches(a, b): si se solapan (para subir o bajar un paso visible).
 * Devuelve Map id → z solo con lo que cambia.
 */
export function reorder(list, picked, dir, touches = () => true) {
  const mine = list.filter((it) => picked.has(it.id));
  if (!mine.length || mine.length === list.length) return new Map();
  const up = dir === 'front' || dir === 'forward';
  const rest = list.filter((it) => !picked.has(it.id));
  let slot;                                     // cuántos de rest quedan debajo
  if (dir === 'front') slot = rest.length;
  else if (dir === 'back') slot = 0;
  else {
    const edge = list.indexOf(up ? mine[mine.length - 1] : mine[0]);
    const beyond = up ? list.slice(edge + 1) : list.slice(0, edge).reverse();
    const next = beyond.find((it) => mine.some((m) => touches(m, it))) ?? beyond[0];
    // Sin nada más allá, un grupo repartido se junta en su extremo.
    slot = next ? rest.indexOf(next) + (up ? 1 : 0) : up ? rest.length : 0;
  }
  const order = [...rest.slice(0, slot), ...mine, ...rest.slice(slot)];
  if (order.every((it, i) => it === list[i])) return new Map();
  const lo = rest[slot - 1]?.z, hi = rest[slot]?.z, n = mine.length;
  if (lo == null) return new Map(mine.map((it, i) => [it.id, hi - n + i]));
  if (hi == null) return new Map(mine.map((it, i) => [it.id, lo + 1 + i]));
  const step = (hi - lo) / (n + 1);
  if (step < 1e-7) return new Map(order.map((it, i) => [it.id, i + 1]));   // sin decimales de sobra: renumera
  return new Map(mine.map((it, i) => [it.id, lo + step * (i + 1)]));
}

/** Une los elementos de un mismo grupo. Devuelve [{ items, rect }]. */
export function units(items, boundsOf) {
  const map = new Map();
  for (const it of items) { const k = it.group ?? it.id; if (!map.has(k)) map.set(k, []); map.get(k).push(it); }
  return [...map.values()].map((list) => ({ items: list, rect: boundsOf(list) }));
}
/** Desplazamientos [dx, dy] para alinear rects dentro de ref. mode: left, center, right, top, middle, bottom. */
export function alignDeltas(rects, ref, mode) {
  return rects.map((r) => ({
    left: [ref.x - r.x, 0], center: [ref.x + ref.w / 2 - r.x - r.w / 2, 0], right: [ref.x + ref.w - r.x - r.w, 0],
    top: [0, ref.y - r.y], middle: [0, ref.y + ref.h / 2 - r.y - r.h / 2], bottom: [0, ref.y + ref.h - r.y - r.h],
  })[mode]);
}
/** Desplazamientos para que los huecos queden iguales. axis: 'x' | 'y'. Los extremos no se mueven. */
export function distributeDeltas(rects, axis) {
  const size = axis === 'x' ? 'w' : 'h', out = rects.map(() => [0, 0]);
  if (rects.length < 3) return out;
  const order = rects.map((r, i) => i).sort((a, b) => rects[a][axis] + rects[a][size] / 2 - rects[b][axis] - rects[b][size] / 2);
  const first = rects[order[0]], last = rects[order[order.length - 1]];
  const total = rects.reduce((s, r) => s + r[size], 0);
  const gap = (last[axis] + last[size] - first[axis] - total) / (rects.length - 1);
  let at = first[axis];
  for (const i of order) { const d = at - rects[i][axis]; out[i] = axis === 'x' ? [d, 0] : [0, d]; at += rects[i][size] + gap; }
  return out;
}
