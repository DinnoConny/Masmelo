// Operaciones puras sobre la lista de capas (de abajo arriba) y sus elementos.
import { remapConnector } from '../../core/doc.js';

/** Lleva la capa id a la posición index, contada sin ella. */
export function moveLayer(layers, id, index) {
  const layer = layers.find((l) => l.id === id);
  if (!layer) return layers;
  const rest = layers.filter((l) => l.id !== id);
  rest.splice(Math.max(0, Math.min(rest.length, index)), 0, layer);
  return rest.every((l, i) => l === layers[i]) ? layers : rest;
}

/** Inserta una capa justo encima de otra; si no existe, arriba del todo. */
export function insertAbove(layers, id, layer) {
  const i = layers.findIndex((l) => l.id === id);
  const out = [...layers];
  out.splice(i < 0 ? out.length : i + 1, 0, layer);
  return out;
}

/** «Capa 4»: el siguiente número libre. */
export function nextName(layers, base = 'Capa') {
  let n = layers.length + 1;
  const used = new Set(layers.map((l) => l.name));
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}
export const copyName = (layers, name) => {
  const used = new Set(layers.map((l) => l.name));
  const base = `${name.replace(/ copia( \d+)?$/, '')} copia`;
  let out = base;
  for (let n = 2; used.has(out); n++) out = `${base} ${n}`;
  return out;
};

/** Copia los elementos a otra capa con ids y grupos nuevos, sin cambiar su orden. */
export function cloneItems(items, layerId, newId) {
  const groups = new Map();
  const group = (g) => { if (g == null) return null; if (!groups.has(g)) groups.set(g, newId()); return groups.get(g); };
  const ids = new Map(items.map((it) => [it.id, newId()]));
  return items.map((it) => remapConnector({ ...it, id: ids.get(it.id), layer: layerId, group: group(it.group) }, ids));
}

/**
 * Une upper sobre lower. La capa resultante lleva la opacidad mayor y los elementos de la
 * otra se multiplican por la diferencia. isMask(item): borra lo que tiene debajo.
 */
export function mergeDown(upper, lower, upperItems, lowerItems, isMask = () => false) {
  const opacity = Math.max(upper.opacity, lower.opacity);
  const scale = (it, k) => (k === 1 || isMask(it) || typeof it.opacity !== 'number' ? it : { ...it, opacity: it.opacity * k });
  const factor = (l) => (opacity > 0 ? l.opacity / opacity : 1);
  const ku = factor(upper), kl = factor(lower);
  const z0 = lowerItems.length ? lowerItems[lowerItems.length - 1].z + 1 : 1;
  const puts = upperItems.map((it, i) => ({ ...scale(it, ku), layer: lower.id, z: z0 + i }));
  for (const it of lowerItems) { const s = scale(it, kl); if (s !== it) puts.push(s); }
  return {
    puts,
    layer: { ...lower, opacity, visible: upper.visible || lower.visible },
    masks: lowerItems.length > 0 && upperItems.some(isMask),
    reveals: upper.visible !== lower.visible && upperItems.length > 0 && lowerItems.length > 0,
    lossy: [[upperItems, ku], [lowerItems, kl]].some(([list, k]) => k !== 1 && list.some((it) => !isMask(it) && typeof it.opacity !== 'number')),
  };
}

/** Elementos llevados a una capa, encima de lo que hay y conservando su orden visual. */
export function moveItems(items, layers, layerId, topZ) {
  const rank = new Map(layers.map((l, i) => [l.id, i]));
  return items.filter((it) => it.layer !== layerId)
    .sort((a, b) => rank.get(a.layer) - rank.get(b.layer) || a.z - b.z || (a.id < b.id ? -1 : 1))
    .map((it, i) => ({ ...it, layer: layerId, z: topZ + i }));
}

/** Posición de inserción (de arriba abajo) según la altura del puntero y los centros de las filas. */
export const dropIndex = (y, middles) => { let i = 0; while (i < middles.length && y > middles[i]) i++; return i; };
