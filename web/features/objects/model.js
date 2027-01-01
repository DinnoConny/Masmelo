// Cálculos puros de la biblioteca de objetos: paquetes, búsqueda, fusión y colocación.

import { newId, clamp } from '../../core/util.js';
import { STRIDE, multiply, boundsOfPoints, mapPoints, inflate } from '../../core/geom.js';
import { partsToItems } from './path.js';
import { remapConnector } from '../../core/doc.js';

export const FILE_TYPE = 'masmelo/objetos';
export const DEFAULT_SETTINGS = { type: true, size: true, color: true, fit: 'screen', scale: 1 };
export const settingsFor = (pack, saved) =>
  ({ ...DEFAULT_SETTINGS, ...(pack.builtin ? {} : { type: false, size: false, color: false }), ...(pack.settings ?? {}), ...(saved ?? {}) });

export const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const slug = (s) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const parseTags = (text) => [...new Set(String(text ?? '').split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean))].slice(0, 30);

/** Caja visible de un trazo sin depender del módulo ink. */
const strokeBox = (it) => inflate(boundsOfPoints(it.points) ?? { x: 0, y: 0, w: 0, h: 0 }, it.brush === 'fill' ? 0 : it.size / 2);
const join = (a, b) => {
  if (!a) return b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
export const itemsBox = (items) => items.reduce((r, it) => join(r, strokeBox(it)), null) ?? { x: 0, y: 0, w: 1, h: 1 };

/** Definición compacta → paquete. Los puntos de cada objeto se calculan la primera vez que se piden. */
export function definePack(def) {
  const unit = def.unit ?? 1;
  const objects = (def.objects ?? []).map((o) => {
    if (!Array.isArray(o)) return { tags: [], ...o, id: o.id ?? `${def.id}/${slug(o.name)}`, box: o.box ?? itemsBox(o.items) };
    const [name, tags, ...parts] = o;
    let items = null, box = null;
    return {
      id: `${def.id}/${slug(name)}`, name, tags: tags.split(' '),
      get items() { return (items ??= partsToItems(parts, { size: def.size ?? 2, unit })); },
      get box() { return (box ??= itemsBox(this.items)); },
    };
  });
  return { ...def, ref: def.ref ? def.ref * unit : null, builtin: true, objects };
}

/** Paquetes y objetos que contienen todas las palabras, los de mejor coincidencia primero. */
export function search(packs, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return { packs: [], objects: [] };
  const score = (name, rest) => {
    const n = fold(name), r = fold(rest);
    let s = 0;
    for (const w of words) {
      if (n === w) s += 8; else if (n.startsWith(w)) s += 5; else if (n.includes(` ${w}`)) s += 4; else if (n.includes(w)) s += 3;
      else if (` ${r}`.includes(` ${w}`)) s += 2; else if (r.includes(w)) s += 1; else return 0;
    }
    return s;
  };
  const rank = (list) => list.filter((e) => e.s).sort((a, b) => b.s - a.s).map((e) => e.v);
  return {
    packs: rank(packs.map((p) => ({ v: p, s: score(p.name, p.description) }))),
    objects: rank(packs.flatMap((pack) => pack.objects.map((object) => ({ v: { pack, object }, s: score(object.name, `${object.tags.join(' ')} ${pack.name}`) })))),
  };
}

/** Cifras suficientes para el tamaño del dibujo (un objeto minúsculo conserva su detalle). */
const compact = (points, span) => {
  const k = 10 ** clamp(4 - Math.floor(Math.log10(Math.max(span, 1e-9))), 0, 9);
  return points.map((v, i) => { const f = i % STRIDE; return f < 2 ? Math.round(v * k) / k : f === 5 ? Math.round(v) : Math.round(v * 1000) / 1000; });
};
const DOC_FIELDS = ['id', 'layer', 'z', 'locked', 'group'];
/** Elementos del dibujo (en orden) → objeto con origen en su centro. */
export function capture(items, { kinds, name = 'Objeto', tags = [], now = Date.now() }) {
  const b = kinds.boundsOf(items);
  const shift = [1, 0, 0, 1, -(b.x + b.w / 2), -(b.y + b.h / 2)], span = Math.max(b.w, b.h);
  const local = new Map(items.map((it, i) => [it.id, String(i)]));
  const clean = items.map((it) => {
    const moved = { ...remapConnector(kinds.transform(it, shift, { size: false }), local) };
    for (const f of DOC_FIELDS) delete moved[f];
    if (Array.isArray(moved.points)) moved.points = compact(moved.points, span);
    return moved;
  });
  return { id: newId(), name, tags, box: { x: -b.w / 2, y: -b.h / 2, w: b.w, h: b.h }, items: clean, updatedAt: now };
}

/** Escala de plano 1:n. 0 = la del dibujo (units.scale de Medidas) y, si el dibujo está a 1:1, 1:50. */
export const planScale = (scale, units) => {
  if (scale) return scale;
  const [a, b] = units?.scale ?? [1, 1];
  return a > 0 && b > 0 && a !== b ? b / a : 50;
};
/** Escala del mundo para insertar: cómoda en pantalla o a tamaño real. */
export function insertScale(object, pack, settings, view) {
  if (settings.fit === 'real') return 1 / (settings.scale || 1);
  const target = clamp(Math.min(view.w, view.h) * 0.24, 110, 240);
  return target / (pack.ref || Math.max(object.box.w, object.box.h, 1e-9)) / view.zoom;
}
/** Matriz que lleva el objeto a (x, y); a tamaño de pantalla queda derecho aunque la vista esté girada. */
export function placement(object, pack, settings, view, [x, y]) {
  const k = insertScale(object, pack, settings, view), a = settings.fit === 'real' ? 0 : -view.rot;
  const c = Math.cos(a) * k, s = Math.sin(a) * k, { box } = object;
  return multiply([c, s, -s, c, x, y], [1, 0, 0, 1, -(box.x + box.w / 2), -(box.y + box.h / 2)]);
}

const isClosed = (points) => {
  const n = points.length, b = boundsOfPoints(points);
  return n > STRIDE * 3 && Math.hypot(points[0] - points[n - STRIDE], points[1] - points[n - STRIDE + 1]) < Math.max(b.w, b.h) * 0.02;
};
/** Aplica a un trazo el tipo, grosor y color del pincel activo, según los ajustes del paquete.
 * span: lado mayor ya colocado; el grosor no baja de un hilo ni se come el dibujo.
 * weight: grosor del trazo respecto al más grueso del objeto; los detalles finos siguen siendo más finos. */
export function restyle(item, settings, brush, span = 0, weight = 1) {
  if (item.type !== 'stroke' || !brush || item.brush?.startsWith('mask')) return item;
  const out = { ...item }, solid = item.brush === 'fill';
  if (settings.color) { out.color = brush.color; if (!solid) out.opacity = brush.opacity; }
  // Un relleno no se convierte en línea, y una línea abierta no puede ser relleno.
  if (settings.type && !solid && (brush.brush !== 'fill' || isClosed(item.points))) out.brush = brush.brush;
  if (settings.size && !solid) out.size = (span && brush.brush !== 'wire' ? clamp(brush.size, span * 0.004, span * 0.12) : brush.size) * weight;
  return out;
}
/** Trazo con una matriz aplicada, sin el módulo ink. */
export const mapStroke = (it, m) => ({
  ...it, size: it.size * Math.hypot(m[0], m[1]), points: mapPoints(it.points, (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]),
});

// --- Biblioteca: { v: 1, packs: [paquete | { id, deleted: true, updatedAt }] } ---
const str = (v, max, fallback = '') => (typeof v === 'string' ? v.slice(0, max) : fallback);
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
const validItem = (it) => {
  if (!it || typeof it !== 'object' || typeof it.type !== 'string') return false;
  if (it.type === 'stroke') return Array.isArray(it.points) && it.points.length >= STRIDE && it.points.length % STRIDE === 0 && it.points.every(Number.isFinite) && Number.isFinite(it.size);
  return it.m === undefined || (Array.isArray(it.m) && it.m.length === 6 && it.m.every(Number.isFinite));
};
export function cleanObject(o) {
  const items = Array.isArray(o?.items) ? o.items.filter(validItem) : [];
  if (!items.length) return null;
  const b = o.box, ok = b && [b.x, b.y, b.w, b.h].every(Number.isFinite) && b.w >= 0 && b.h >= 0;
  const strokes = items.filter((i) => i.type === 'stroke');
  if (!ok && !strokes.length) return null;
  return { id: str(o.id, 80) || newId(), name: str(o.name, 120) || 'Objeto', tags: Array.isArray(o.tags) ? o.tags.filter((t) => typeof t === 'string').slice(0, 30) : [], box: ok ? { x: b.x, y: b.y, w: b.w, h: b.h } : itemsBox(strokes), items, updatedAt: num(o.updatedAt, 0) };
}
export function cleanPack(p) {
  if (!p || typeof p !== 'object') return null;
  const id = str(p.id, 80), updatedAt = num(p.updatedAt, 0);
  if (p.deleted) return id ? { id, deleted: true, updatedAt } : null;
  return { id: id || newId(), name: str(p.name, 120) || 'Paquete', description: str(p.description, 400), createdAt: num(p.createdAt, updatedAt), updatedAt, objects: (Array.isArray(p.objects) ? p.objects : []).map(cleanObject).filter(Boolean) };
}
export const packsOf = (json) => (Array.isArray(json?.packs) ? json.packs.map(cleanPack).filter(Boolean) : []);

/** Gana la versión más reciente de cada paquete; en empate, el borrado. */
export function mergePacks(...lists) {
  const map = new Map();
  for (const list of lists) for (const p of list) {
    const old = map.get(p.id);
    if (!old || p.updatedAt > old.updatedAt || (p.updatedAt === old.updatedAt && p.deleted && !old.deleted)) map.set(p.id, p);
  }
  return [...map.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}
export const fingerprint = (packs) => [...packs].sort((a, b) => (a.id < b.id ? -1 : 1)).map((p) => `${p.id}:${p.updatedAt}:${p.deleted ? 1 : 0}`).join('|');

/** Mueve un objeto delante de otro (beforeId null = al final). */
export function reorder(objects, id, beforeId) {
  const moving = objects.find((o) => o.id === id);
  if (!moving || id === beforeId) return objects;
  const rest = objects.filter((o) => o.id !== id), at = beforeId ? rest.findIndex((o) => o.id === beforeId) : -1;
  rest.splice(at < 0 ? rest.length : at, 0, moving);
  return rest;
}
export const assetsOf = (objects) => [...new Set(objects.flatMap((o) => o.items.map((i) => i.asset).filter(Boolean)))];
