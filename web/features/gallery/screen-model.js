// Cálculos puros de la pantalla de la galería: árbol de carpetas, búsqueda, orden, grupos y fechas.

export const HOME_NAME = 'Mis dibujos';
export const ALL = { type: 'all' }, TRASH = { type: 'trash' };
export const inFolder = (id) => ({ type: 'folder', id });

export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
export const byName = (a, b) => collator.compare(a.name ?? '', b.name ?? '');

/** Árbol [{ folder, children }]. Una carpeta huérfana o en un ciclo sube a la raíz: nunca desaparece. */
export function folderTree(folders) {
  const nodes = new Map(folders.map((f) => [f.id, { folder: f, children: [] }])), roots = [];
  for (const f of folders) {
    let p = nodes.get(f.parent), q = p;
    const seen = new Set([f.id]);
    while (q && !seen.has(q.folder.id)) { seen.add(q.folder.id); q = nodes.get(q.folder.parent); }
    if (q) p = null;
    (p ? p.children : roots).push(nodes.get(f.id));
  }
  const order = (list) => { list.sort((a, b) => byName(a.folder, b.folder)); for (const n of list) order(n.children); return list; };
  return order(roots);
}
/** Carpetas en orden de árbol con su profundidad. */
export function flatten(tree, depth = 0) {
  return tree.flatMap((n) => [{ ...n, depth }, ...flatten(n.children, depth + 1)]);
}
/** De la raíz a la carpeta. */
export function pathOf(folders, id) {
  const map = new Map(folders.map((f) => [f.id, f])), out = [];
  for (let f = map.get(id); f && !out.includes(f); f = map.get(f.parent)) out.unshift(f);
  return out;
}
/** La carpeta y todo lo que cuelga de ella. */
export function withDescendants(folders, id) {
  const out = new Set([id]);
  for (let size = 0; size !== out.size;) { size = out.size; for (const f of folders) if (out.has(f.parent)) out.add(f.id); }
  return out;
}
export const canNest = (folders, id, parent) => parent == null || !withDescendants(folders, id).has(parent);

const KEYS = { updated: 'updatedAt', created: 'createdAt' };
export function sortItems(items, { by = 'updated', dir = 'desc' } = {}) {
  const k = KEYS[by], sign = dir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => (k ? sign * ((a[k] ?? 0) - (b[k] ?? 0)) : sign * byName(a, b)) || byName(a, b) || (a.id < b.id ? -1 : 1));
}

/** Dibujos y carpetas que tocan en un lugar, con búsqueda por palabras sin tildes. */
export function visible({ items, folders, place, query }) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const match = (...texts) => { const t = fold(texts.join(' ')); return words.every((w) => t.includes(w)); };
  const known = new Set(folders.map((f) => f.id));
  if (place.type === 'trash') return { items: items.filter((i) => i.trashed && match(i.name)), folders: [] };
  const alive = items.filter((i) => !i.trashed);
  if (words.length) {
    const scope = place.type === 'folder' ? withDescendants(folders, place.id) : null;
    return {
      items: alive.filter((i) => (!scope || scope.has(i.folder)) && match(i.name)),
      folders: folders.filter((f) => (!scope || (scope.has(f.id) && f.id !== place.id)) && match(f.name, f.description ?? '')).sort(byName),
    };
  }
  if (place.type === 'folder') return { items: alive.filter((i) => i.folder === place.id), folders: folders.filter((f) => f.parent === place.id).sort(byName) };
  return { items: alive, folders: folders.filter((f) => f.parent == null || !known.has(f.parent)).sort(byName) };
}

const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysAgo = (t, now) => Math.round((dayStart(now) - dayStart(t)) / 864e5);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function dateGroup(t, now = Date.now()) {
  const n = daysAgo(t, now), d = new Date(t);
  if (n <= 0) return 'Hoy';
  if (n === 1) return 'Ayer';
  if (n < 7) return 'Últimos 7 días';
  if (n < 30) return 'Últimos 30 días';
  return cap(d.toLocaleDateString('es', { month: 'long', year: 'numeric' }));
}
/** [{ key, title, items }]. items ya viene ordenado y cada grupo conserva ese orden. */
export function groupItems(items, { group = 'none', by = 'updated', dir = 'desc' } = {}, folders = [], now = Date.now()) {
  if (group === 'none' || !items.length) return items.length ? [{ key: 'all', title: '', items }] : [];
  const map = new Map();
  const add = (key, title, rank, it) => { if (!map.has(key)) map.set(key, { key, title, rank, items: [] }); const g = map.get(key); g.items.push(it); return g; };
  if (group === 'folder') {
    const titles = new Map(folders.map((f) => [f.id, pathOf(folders, f.id).map((p) => p.name).join(' / ')]));
    for (const it of items) { const k = titles.has(it.folder) ? it.folder : ''; add(k || 'root', k ? titles.get(k) : 'Sin carpeta', k ? titles.get(k) : null, it); }
    return [...map.values()].sort((a, b) => (a.rank == null) - (b.rank == null) || collator.compare(a.rank ?? '', b.rank ?? ''));
  }
  const k = KEYS[by] ?? 'updatedAt';
  for (const it of items) { const title = dateGroup(it[k], now), g = add(title, title, it[k], it); g.rank = Math.max(g.rank, it[k]); }
  const sign = by !== 'name' && dir === 'asc' ? 1 : -1;
  return [...map.values()].sort((a, b) => sign * (a.rank - b.rank));
}

export function formatDate(t, now = Date.now()) {
  if (!t) return '';
  const d = new Date(t), n = daysAgo(t, now), mins = (now - t) / 6e4;
  if (mins >= 0 && mins < 1) return 'Ahora mismo';
  if (mins >= 0 && mins < 60) return `Hace ${Math.floor(mins)} min`;
  const time = d.toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit' });
  if (n === 0) return `Hoy, ${time}`;
  if (n === 1) return `Ayer, ${time}`;
  return d.toLocaleDateString('es', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
}
export const formatFull = (t) => new Date(t).toLocaleString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  const mb = bytes / 1048576;
  return mb < 1 ? `${Math.round(bytes / 1024)} KB` : `${mb.toLocaleString('es', { maximumFractionDigits: 1 })} MB`;
}
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function nextName(items, base = 'Sin título') {
  const used = new Set(items.filter((i) => !i.trashed).map((i) => fold(i.name)));
  if (!used.has(fold(base))) return base;
  let n = 2;
  while (used.has(fold(`${base} ${n}`))) n++;
  return `${base} ${n}`;
}

/** Índice al que lleva una flecha. rects: [{ x, y, w, h }] en el orden de lectura. */
export function neighbour(rects, i, key) {
  const c = rects[i];
  if (!c) return rects.length ? 0 : -1;
  if (key === 'ArrowLeft') return Math.max(0, i - 1);
  if (key === 'ArrowRight') return Math.min(rects.length - 1, i + 1);
  if (key === 'Home') return 0;
  if (key === 'End') return rects.length - 1;
  const down = key === 'ArrowDown', mid = c.x + c.w / 2;
  let best = i, score = Infinity;
  rects.forEach((r, j) => {
    const gap = down ? r.y - (c.y + c.h) : c.y - (r.y + r.h);
    if (j === i || gap < -4) return;
    const s = Math.round(gap / 24) * 1e5 + Math.abs(r.x + r.w / 2 - mid);
    if (s < score) { score = s; best = j; }
  });
  return best;
}
/** Ids entre dos, ambos incluidos. */
export function rangeOf(order, a, b) {
  const i = order.indexOf(a), j = order.indexOf(b);
  return i < 0 || j < 0 ? [b] : order.slice(Math.min(i, j), Math.max(i, j) + 1);
}
