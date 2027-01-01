// Reglas puras de guardado y mezcla. Sin IndexedDB, red ni DOM.

export const META = ['name', 'folder', 'trashed', 'settings', 'layers'];

export const emptyPending = () => ({ puts: new Map(), dels: new Set(), meta: new Map() });
export const isEmptyPending = (p) => !p.puts.size && !p.dels.size && !p.meta.size;

/** Suma un cambio a lo que falta por escribir. De cada elemento solo importa el último estado. */
export function addPending(p, { puts = [], dels = [], meta = {} }) {
  for (const id of dels) { p.puts.delete(id); p.dels.add(id); }
  for (const it of puts) { p.dels.delete(it.id); p.puts.set(it.id, it); }
  for (const k in meta) p.meta.set(k, meta[k]);
  return p;
}
/** Devuelve a la cola un lote que no se pudo escribir. Lo que llegó después manda. */
export function restorePending(newer, older) {
  for (const [id, it] of older.puts) if (!newer.puts.has(id) && !newer.dels.has(id)) newer.puts.set(id, it);
  for (const id of older.dels) if (!newer.puts.has(id)) newer.dels.add(id);
  for (const [k, v] of older.meta) if (!newer.meta.has(k)) newer.meta.set(k, v);
  return newer;
}
export const packPending = (p) => ({ puts: [...p.puts.values()], dels: [...p.dels], meta: Object.fromEntries(p.meta) });

/** Capas de base más las que solo tiene other y siguen en uso: nadie pierde una capa con dibujo. */
export function joinLayers(base, other, used) {
  const have = new Set(base.map((l) => l.id)), extra = (other ?? []).filter((l) => !have.has(l.id) && used.has(l.id));
  return extra.length ? [...base, ...extra] : base;
}

/** Quita de un cambio remoto lo que aquí está pendiente de subir. */
export function withoutPending({ puts, dels, meta }, pending) {
  return {
    puts: puts.filter((it) => !pending.has(`i:${it.id}`)),
    dels: dels.filter((id) => !pending.has(`i:${id}`)),
    meta: Object.fromEntries(Object.entries(meta ?? {}).filter(([k]) => !pending.has(`m:${k}`))),
  };
}

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
export { same };

/** Espera antes de reintentar: 1, 2, 4… hasta 60 s, con algo de azar para no ir todos a la vez. */
export const backoff = (tries, random = Math.random()) => Math.min(60000, 1000 * 2 ** Math.min(tries, 6)) * (0.75 + random / 2);

/** Carpetas con cada madre antes que sus hijas. Una madre perdida o en círculo cuenta como raíz. */
export function parentsFirst(folders) {
  const byId = new Map(folders.map((f) => [f.id, f])), out = [], state = new Map();
  const visit = (f) => {
    if (state.has(f.id)) return;
    state.set(f.id, 1);
    if (byId.has(f.parent)) visit(byId.get(f.parent));
    out.push(f);
  };
  folders.forEach(visit);
  return out;
}

/** Ids de imagen que usa un dibujo: cualquier texto con forma de huella. */
export function assetIds(...values) {
  const ids = new Set();
  const visit = (v, key) => {
    if (typeof v === 'string') { if (/^(?:[0-9a-f]{32}|[0-9a-f]{64})$/.test(v)) ids.add(v); }
    else if (v && typeof v === 'object' && key !== 'points' && key !== 'm') for (const k in v) visit(v[k], k);
  };
  values.forEach((v) => visit(v, ''));
  return [...ids];
}
/** Cambia ids de imagen en un elemento o en los ajustes. */
export function remapAssets(value, map) {
  if (!map.size) return value;
  return JSON.parse(JSON.stringify(value), (k, v) => (typeof v === 'string' && map.has(v) ? map.get(v) : v));
}

/** «Sin título», «Sin título 2»… sin repetir. */
export function freeName(base, names) {
  const used = new Set(names);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}

/**
 * Qué se le cuenta al usuario. s: { saving, error, outbox, bad, server: 'unknown'|'none'|'ok'|'down' }
 * Nunca dice «en el servidor» si queda algo por subir.
 */
export function describe(s) {
  if (s.error) return { id: 'error', icon: 'save-error', label: 'Sin guardar', text: s.error };
  if (s.saving) return { id: 'saving', icon: 'save-busy', label: 'Guardando', text: 'Escribiendo los últimos cambios en este dispositivo.' };
  if (s.bad) return { id: 'error', icon: 'save-error', label: 'Sin subir', text: `Guardado en este dispositivo, pero el servidor rechazó ${s.bad === 1 ? 'un cambio' : `${s.bad} cambios`}. Exporta una copia del dibujo.` };
  if (s.server === 'none') return { id: 'local', icon: 'save-device', label: 'En este dispositivo', text: 'Guardado solo en este dispositivo. Aquí no hay servidor de Masmelo.' };
  if (s.server === 'down') return { id: 'offline', icon: 'save-offline', label: 'Sin conexión', text: s.outbox ? 'Guardado en este dispositivo. Se subirá al servidor cuando vuelva la conexión.' : 'Guardado en este dispositivo y en el servidor. Ahora mismo no hay conexión.' };
  if (s.outbox) return { id: 'saving', icon: 'save-busy', label: 'Subiendo', text: 'Guardado en este dispositivo. Subiendo al servidor.' };
  if (s.server === 'unknown') return { id: 'local', icon: 'save-device', label: 'En este dispositivo', text: 'Guardado en este dispositivo. Buscando el servidor.' };
  return { id: 'saved', icon: 'save-ok', label: 'En el servidor', text: 'Guardado en este dispositivo y en el servidor.' };
}
