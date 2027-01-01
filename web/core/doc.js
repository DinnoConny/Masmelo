// Documento abierto: capas, elementos, transacciones e historial.
// Los elementos son INMUTABLES: para cambiar uno se hace put({ ...item, cambio }).
// Así los cachés (WeakMap por objeto) y el historial son baratos y correctos.

import { newId } from './util.js';
import { union } from './geom.js';

/** Un extremo solo sigue vinculado si su destino también forma parte de la copia. */
export function remapConnector(item, ids) {
  const c = item.connector;
  if (!c) return item;
  const bind = (end) => end && ids.has(end.id) ? { ...end, id: ids.get(end.id) } : null;
  const connector = { ...c, a: bind(c.a), b: bind(c.b) };
  if (c.id) connector.id = ids.get(c.id) ?? null;
  return { ...item, connector };
}

export const defaultSettings = () => ({
  background: '#fbfaf7',
  paper: 'plain',
  artboard: null,      // null = lienzo infinito; { x, y, w, h, preset }
  grid: null,          // lo define features/precision
  units: null,         // lo define features/measure
  autoLayers: true,    // ordenación automática por familia de herramienta
});

export const newLayer = (patch = {}) =>
  ({ id: newId(), name: 'Capa', visible: true, locked: false, opacity: 1, auto: null, ...patch });

// Capas automáticas de abajo arriba: las manchas debajo de las líneas. Una familia desconocida va encima.
const RANK = ['images', 'fill', 'watercolor', 'marker', 'airbrush', 'pencil', 'pen', 'text', 'measure'];
/** Posición de una capa automática nueva: sobre la más alta de rango menor o bajo la más baja de rango mayor. */
export function autoIndex(layers, family) {
  const rank = (f) => { const i = RANK.indexOf(f); return i < 0 ? RANK.length : i; }, mine = rank(family);
  const below = layers.findLastIndex((l) => l.auto && rank(l.auto) <= mine);
  if (below >= 0) return below + 1;
  const above = layers.findIndex((l) => l.auto && rank(l.auto) > mine);
  return above < 0 ? layers.length : above;
}

/**
 * Aplica sobre cur lo que cambió entre from y to, capa a capa y campo a campo. Así deshacer no
 * pisa lo que llegó después de otro dispositivo ni lo que no pasa por el historial (ver, bloquear).
 */
export function rebaseLayers(cur, from, to) {
  if (cur === from) return to;
  const index = (list) => new Map(list.map((l) => [l.id, l]));
  const C = index(cur), F = index(from), T = index(to);
  const merged = (l) => {
    const a = F.get(l.id), b = T.get(l.id);
    if (!a || !b || a === b) return l;
    const out = { ...l };
    for (const k in b) if (a[k] !== b[k]) out[k] = b[k];
    return out;
  };
  if (from.length === to.length && from.every((l, i) => l.id === to[i].id)) return cur.map(merged);
  const out = to.filter((l) => C.has(l.id) || !F.has(l.id)).map((l) => merged(C.get(l.id) ?? l));
  cur.forEach((l, i) => {                            // capas que no conoce este cambio: junto a su vecina
    if (F.has(l.id) || T.has(l.id)) return;
    let at = -1;
    for (let j = i - 1; j >= 0 && at < 0; j--) at = out.findIndex((o) => o.id === cur[j].id);
    out.splice(at + 1, 0, l);
  });
  return out.length ? out : cur;
}
export function rebaseMeta(cur, from, to) {
  const out = { ...cur };
  if (from.name !== to.name) out.name = to.name;
  if (from.settings !== to.settings) {
    out.settings = { ...cur.settings };
    for (const k in { ...from.settings, ...to.settings }) if (from.settings[k] !== to.settings[k]) out.settings[k] = to.settings[k];
  }
  if (from.layers !== to.layers) out.layers = rebaseLayers(cur.layers, from.layers, to.layers);
  return out;
}

export function createDoc({ kinds, events }) {
  let meta = null;            // { id, name, project, createdAt, updatedAt, settings, layers }
  let items = new Map();
  let activeLayer = null;
  let undoStack = [], redoStack = [];
  const sorted = new Map();   // layerId → elementos en orden de z
  const HISTORY = 400;

  const layerIds = () => new Set(meta.layers.map((l) => l.id));
  const byZ = (a, b) => a.z - b.z || (a.id < b.id ? -1 : 1);

  /** Elementos de una capa, de abajo arriba. No mutar el array devuelto. */
  function list(layerId) {
    let arr = sorted.get(layerId);
    if (!arr) {
      arr = [];
      for (const it of items.values()) if (it.layer === layerId) arr.push(it);
      arr.sort(byZ);
      sorted.set(layerId, arr);
    }
    return arr;
  }
  const topZ = (layerId) => { const l = list(layerId); return l.length ? l[l.length - 1].z + 1 : 1; };
  const bottomZ = (layerId) => { const l = list(layerId); return l.length ? l[0].z - 1 : 1; };

  const layer = (id) => meta.layers.find((l) => l.id === id) ?? null;
  const getActiveLayer = () => layer(activeLayer) ?? meta.layers[meta.layers.length - 1];
  function setActiveLayer(id) {
    if (!layer(id) || id === activeLayer) return;
    activeLayer = id;
    events.emit('layer:active', id);
  }

  const place = (arr, it) => {                       // posición de it en una lista ordenada
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (byZ(arr[mid], it) < 0) lo = mid + 1; else hi = mid; }
    return lo;
  };
  // Pone al día una lista ya ordenada. Solo crece en el sitio; cualquier otro cambio da un array nuevo.
  function relist(layerId, out, add) {
    let arr = sorted.get(layerId);
    if (!arr) return;
    add.sort(byZ);
    if (!out.length && (!arr.length || !add.length || byZ(arr[arr.length - 1], add[0]) < 0)) { for (const it of add) arr.push(it); return; }
    if (out.length + add.length < 64) {
      arr = arr.slice();
      for (const it of out) { const i = place(arr, it); if (arr[i] !== it) { sorted.delete(layerId); return; } arr.splice(i, 1); }
      for (const it of add) arr.splice(place(arr, it), 0, it);
    } else {
      const gone = new Set(out);
      arr = arr.filter((it) => !gone.has(it)).concat(add).sort(byZ);
    }
    sorted.set(layerId, arr);
  }

  // Escribe un cambio en el estado y devuelve su inverso.
  function write(change) {
    const inverse = { puts: [], dels: [], meta: null }, lists = new Map();
    let dirty = null;
    const note = (it, side) => {
      dirty = union(dirty, kinds.bounds(it));
      if (!lists.has(it.layer)) lists.set(it.layer, [[], []]);
      lists.get(it.layer)[side].push(it);
    };
    for (const id of change.dels) {
      const old = items.get(id);
      if (!old) continue;
      note(old, 0); items.delete(id); inverse.puts.push(old);
    }
    for (const it of change.puts) {
      const old = items.get(it.id);
      if (old) { note(old, 0); inverse.puts.push(old); } else inverse.dels.push(it.id);
      items.set(it.id, it); note(it, 1);
    }
    for (const [id, [out, add]] of lists) relist(id, out, add);
    if (change.meta) { inverse.meta = { from: change.meta, to: meta }; meta = change.meta; }
    return { inverse, dirty };
  }

  /** Deja el cambio sin elementos en capas que no existen. next: meta que va a quedar. */
  function settle(puts, dels, next) {
    const alive = new Set(next.layers.map((l) => l.id));
    if (next !== meta && meta.layers.some((l) => !alive.has(l.id))) {
      const moved = new Set(puts.map((it) => it.id)), gone = new Set(dels);
      for (const it of items.values()) if (!alive.has(it.layer) && !moved.has(it.id) && !gone.has(it.id)) dels.push(it.id);
    }
    const home = alive.has(activeLayer) ? activeLayer : next.layers[next.layers.length - 1].id;
    return { puts: puts.map((it) => (alive.has(it.layer) ? it : { ...it, layer: home })), dels };
  }

  const isEmpty = (c) => !c.puts.length && !c.dels.length && !c.meta;

  function publish(change, inverse, dirty, origin, label) {
    meta = { ...meta, updatedAt: Date.now() };
    if (!layer(activeLayer)) { activeLayer = meta.layers[meta.layers.length - 1].id; events.emit('layer:active', activeLayer); }
    events.emit('doc:change', { puts: change.puts, dels: change.dels, removed: inverse.puts, meta: !!change.meta, dirty, origin, label });
  }

  /**
   * Única forma de modificar el dibujo. fn recibe tx:
   *   tx.put(item)        crea o reemplaza (completa id, layer, z si faltan); devuelve el elemento
   *   tx.del(id)          elimina
   *   tx.layers(array)    sustituye la lista de capas (abajo → arriba)
   *   tx.settings(patch)  mezcla en settings
   *   tx.name(texto)      cambia el nombre
   *   tx.pending()        meta con lo ya cambiado en esta transacción
   * merge: clave para unir cambios seguidos (< 800 ms) en un solo paso de deshacer (deslizadores…).
   * undo: false = no se puede deshacer (estado de vista, no contenido).
   */
  function commit(label, fn, { merge = null, undo = true } = {}) {
    const puts = new Map(), dels = new Set();
    let nextMeta = null;
    const nextTop = new Map();
    const tx = {
      pending: () => nextMeta ?? meta,
      get: (id) => (dels.has(id) ? null : puts.get(id) ?? items.get(id) ?? null),
      put(item) {
        const it = { id: null, locked: false, group: null, ...item };
        it.id ??= newId();
        it.layer ??= getActiveLayer().id;
        const top = nextTop.get(it.layer) ?? topZ(it.layer);
        it.z ??= top;
        nextTop.set(it.layer, Math.max(top, it.z + 1));
        dels.delete(it.id); puts.set(it.id, it);
        return it;
      },
      del(id) { puts.delete(id); if (items.has(id)) dels.add(id); },
      layers(layers) { nextMeta = { ...(nextMeta ?? meta), layers: layers.length ? layers : [newLayer({ name: 'Capa 1' })] }; },
      settings(patch) { const b = nextMeta ?? meta; nextMeta = { ...b, settings: { ...b.settings, ...patch } }; },
      name(name) { nextMeta = { ...(nextMeta ?? meta), name }; },
    };
    fn(tx);
    // Los elementos dependientes se actualizan en el mismo paso de historial.
    events.emit('doc:beforecommit', { tx, puts, dels });
    const change = { ...settle([...puts.values()], [...dels], nextMeta ?? meta), meta: nextMeta };
    if (isEmpty(change)) return null;
    const { inverse, dirty } = write(change);
    if (undo) {
      const now = Date.now(), last = undoStack[undoStack.length - 1];
      if (merge && last && last.merge === merge && now - last.at < 800) {
        // Conserva el estado más antiguo de cada elemento.
        const seen = new Set([...last.inverse.puts.map((i) => i.id), ...last.inverse.dels]);
        last.inverse.puts.push(...inverse.puts.filter((i) => !seen.has(i.id)));
        last.inverse.dels.push(...inverse.dels.filter((i) => !seen.has(i)));
        if (inverse.meta) last.inverse.meta = { from: inverse.meta.from, to: (last.inverse.meta ?? inverse.meta).to };
        last.at = now;
      } else {
        undoStack.push({ label, inverse, merge, at: now });
        if (undoStack.length > HISTORY) undoStack.shift();
      }
      redoStack = [];
    }
    publish(change, inverse, dirty, 'local', label);
    events.emit('history:change');
    return change;
  }

  function step(from, to, origin) {
    while (from.length) {
      const { label, inverse: back } = from.pop();
      const next = back.meta && rebaseMeta(meta, back.meta.from, back.meta.to);
      const change = { ...settle([...back.puts], back.dels.filter((id) => items.has(id)), next ?? meta), meta: next };
      if (isEmpty(change)) continue;                 // otro dispositivo ya borró todo lo que tocaba
      const { inverse, dirty } = write(change);
      to.push({ label, inverse, merge: null, at: 0 });
      publish(change, inverse, dirty, origin, label);
      events.emit('history:change');
      return label || true;
    }
    events.emit('history:change');
    return false;
  }

  /** Cambios llegados de otro dispositivo: no entran en el historial. */
  function applyRemote({ puts = [], dels = [], meta: m = null }) {
    const next = m && Object.keys(m).length ? { ...meta, ...m } : null;
    if (next && !next.layers?.length) next.layers = meta.layers;
    const change = { puts, dels, meta: next };
    if (isEmpty(change)) return;
    // Lo que otro borró no vuelve al deshacer un cambio propio anterior.
    const gone = new Set(dels.filter((id) => items.has(id)));
    if (gone.size) for (const { inverse } of [...undoStack, ...redoStack]) inverse.puts = inverse.puts.filter((it) => !gone.has(it.id));
    const { inverse, dirty } = write(change);
    publish(change, inverse, dirty, 'remote', 'remoto');
  }

  /**
   * Elementos cuyo aspecto depende de otros (etiquetas de medida): los recrea para soltar sus cachés
   * y los repinta. No es un cambio del dibujo: ni historial ni fecha. Origen 'refresh'.
   */
  function refresh(ids) {
    const puts = [...ids].map((id) => items.get(id)).filter(Boolean).map((it) => ({ ...it }));
    if (!puts.length) return;
    const { inverse, dirty } = write({ puts, dels: [], meta: null });
    events.emit('doc:change', { puts, dels: [], removed: inverse.puts, meta: false, dirty, origin: 'refresh', label: null });
  }

  function load(data) {
    const layers = data.layers?.length ? data.layers.map(newLayer) : [newLayer({ name: 'Capa 1' })];
    meta = {
      id: data.id ?? newId(), name: data.name ?? 'Sin título', project: data.project ?? null,
      createdAt: data.createdAt ?? Date.now(), updatedAt: data.updatedAt ?? Date.now(),
      settings: { ...defaultSettings(), ...(data.settings ?? {}) }, layers,
    };
    const valid = layerIds();
    items = new Map();
    for (const it of data.items ?? []) items.set(it.id, valid.has(it.layer) ? it : { ...it, layer: layers[0].id });
    sorted.clear(); undoStack = []; redoStack = [];
    activeLayer = layers[layers.length - 1].id;
    events.emit('doc:load', meta);
    events.emit('layer:active', activeLayer);
    events.emit('history:change');
  }

  /**
   * Capa donde debe caer un trazo nuevo. Con ordenación automática hay una capa por
   * familia; si falta, se crea dentro de la misma transacción.
   */
  function layerFor(tx, family, name) {
    const { layers, settings } = tx.pending?.() ?? meta;      // dos familias nuevas en la misma transacción
    if (!settings.autoLayers || !family) return getActiveLayer().id;
    const found = layers.find((l) => l.auto === family && !l.locked);
    if (found) return found.id;
    const only = layers[0];
    if (layers.length === 1 && !only.auto && !list(only.id).length && !only.locked) {
      tx.layers([{ ...only, name, auto: family }]);
      return only.id;
    }
    const l = newLayer({ name, auto: family });
    tx.layers(layers.toSpliced(autoIndex(layers, family), 0, l));
    return l.id;
  }

  load({});

  return {
    get meta() { return meta; },
    get settings() { return meta.settings; },
    get layers() { return meta.layers; },
    get size() { return items.size; },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
    get activeLayer() { return getActiveLayer(); },
    setActiveLayer, layer, layerFor,
    get: (id) => items.get(id) ?? null,
    all: () => items.values(),
    list, topZ, bottomZ,
    commit, applyRemote, refresh, load,
    undo: () => step(undoStack, redoStack, 'undo'),
    redo: () => step(redoStack, undoStack, 'undo'),
    toJSON: () => ({ v: 1, ...meta, items: [...items.values()] }),
  };
}
