// Almacén del dispositivo (IndexedDB). Todo cambio se escribe aquí antes de subirlo.
//
//   drawings  { id, name, folder, createdAt, updatedAt, trashed, settings, layers,
//               rev: última revisión del servidor ya incorporada, remote: existe en el servidor,
//               local: su contenido está aquí, seq: número de escritura, purge, revive }
//   items     [drawing, id] → { drawing, id, seq, data }
//   outbox    [drawing, key] → { drawing, key: 'i:<elemento>' | 'm:<campo>', seq, bad? }   sin subir
//   ops       drawing → { drawing, opId, entries: [{ key, seq }] }   operación enviada sin respuesta
//   assets    id → { id, blob, up: 0 por subir · 1 listo · 2 por bajar · 3 rechazada }
//   thumbs    drawing → { drawing, blob, at, rev, up }
//   folders   id → { id, name, description, parent, dirty?, deleted? }
//   kv, state id/clave → valor

import { newId } from '../../core/util.js';
import { META, withoutPending, joinLayers, same, freeName } from './merge.js';

const STORES = ['drawings', 'items', 'outbox', 'ops', 'assets', 'thumbs', 'folders', 'state'];
const KEYS = { drawings: 'id', items: ['drawing', 'id'], outbox: ['drawing', 'key'], ops: 'drawing', assets: 'id', thumbs: 'drawing', folders: 'id', state: 'key' };
const OP_BYTES = 2_000_000;

export const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const of = (drawing) => IDBKeyRange.bound([drawing], [drawing, []]);

export function openStore(name) {
  let opening = null;
  const open = () => (opening ??= new Promise((ok, no) => {
    const r = indexedDB.open(name, 1);
    if (!r) throw new DOMException('El navegador está cerrando la página', 'InvalidStateError');
    r.onupgradeneeded = () => {
      for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: KEYS[s] });
      r.transaction.objectStore('assets').createIndex('up', 'up');
      r.transaction.objectStore('thumbs').createIndex('up', 'up');
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => { db.close(); opening = null; };
      db.onclose = () => { opening = null; };
      ok(db);
    };
    r.onerror = () => no(r.error);
  }).catch((err) => { opening = null; throw err; }));

  /** Transacción: fn(almacenes) puede ser async, pero solo debe esperar peticiones de la propia transacción. */
  async function tx(stores, mode, fn, strict = false, retry = true) {
    const db = await open();
    let t;
    try { t = db.transaction(stores, mode, strict ? { durability: 'strict' } : undefined); }
    catch (err) {
      if (!retry || err.name !== 'InvalidStateError') throw err;
      opening = null;                               // el navegador cerró la base: se abre otra vez
      return tx(stores, mode, fn, strict, false);
    }
    const done = new Promise((ok, no) => {
      t.oncomplete = () => ok();
      t.onabort = () => no(t.error ?? new DOMException('Transacción anulada', 'AbortError'));
    });
    done.catch(() => {});
    let value;
    try { value = await fn(Object.fromEntries(stores.map((s) => [s, t.objectStore(s)]))); }
    catch (err) { try { t.abort(); } catch { /* ya terminó */ } throw t.error ?? err; }
    await done;
    return value;
  }
  const get = (store, key) => tx([store], 'readonly', (s) => req(s[store].get(key)));
  const all = (store) => tx([store], 'readonly', (s) => req(s[store].getAll()));
  const put = (store, value) => tx([store], 'readwrite', (s) => { s[store].put(value); });
  const del = (store, key) => tx([store], 'readwrite', (s) => { s[store].delete(key); });

  const blank = (base) => ({
    name: 'Sin título', folder: null, createdAt: Date.now(), updatedAt: Date.now(), trashed: null,
    settings: {}, layers: [], ...base, rev: 0, remote: false, local: true, seq: 0,
  });

  /** Cambio hecho aquí: elementos, campos y su entrada en la cola de subida, todo o nada. */
  const writeLocal = (base, { puts = [], dels = [], meta = {} }, { touch = true } = {}) =>
    tx(['drawings', 'items', 'outbox'], 'readwrite', async (s) => {
      const found = await req(s.drawings.get(base.id));
      const rec = found ?? blank(base), seq = ++rec.seq, drawing = rec.id;
      if (!found) for (const k of META) s.outbox.put({ drawing, key: `m:${k}`, seq });
      for (const it of puts) { s.items.put({ drawing, id: it.id, seq, data: it }); s.outbox.put({ drawing, key: `i:${it.id}`, seq }); }
      for (const id of dels) { s.items.delete([drawing, id]); s.outbox.put({ drawing, key: `i:${id}`, seq }); }
      for (const k in meta) { rec[k] = meta[k]; s.outbox.put({ drawing, key: `m:${k}`, seq }); }
      if (touch) rec.updatedAt = Date.now();
      s.drawings.put(rec);
      return seq;
    }, true);

  const read = (id) => tx(['drawings', 'items'], 'readonly', async (s) => {
    const rec = await req(s.drawings.get(id));
    return rec ? { rec, rows: await req(s.items.getAll(of(id))) } : null;
  });

  /**
   * Cambio llegado del servidor. Lo que está en la cola de subida no se toca.
   * full: el cambio es el dibujo entero, así que lo que no traiga se elimina.
   */
  const mergeRemote = (id, { rev, updatedAt, createdAt, meta = {}, puts = [], dels = [] }, { full = false } = {}) =>
    tx(['drawings', 'items', 'outbox'], 'readwrite', async (s) => {
      const rec = await req(s.drawings.get(id)) ?? { ...blank({ id }), remote: true, local: false };
      if (rec.purge || (!full && rec.rev >= rev)) return null;              // otra pestaña ya lo incorporó
      const pending = new Set((await req(s.outbox.getAllKeys(of(id)))).map((k) => k[1]));
      if (full) { const here = new Set(puts.map((i) => i.id)); dels = (await req(s.items.getAllKeys(of(id)))).map((k) => k[1]).filter((i) => !here.has(i)); }
      const mine = rec.layers, clean = withoutPending({ puts, dels, meta }, pending), seq = ++rec.seq;
      for (const it of clean.puts) s.items.put({ drawing: id, id: it.id, seq, data: it });
      for (const i of clean.dels) s.items.delete([id, i]);
      if (meta.layers) {
        const base = pending.has('m:layers') ? mine : meta.layers, other = base === mine ? meta.layers : mine;
        const have = new Set(base.map((l) => l.id));
        if (other.some((l) => !have.has(l.id))) {
          const used = new Set((await req(s.items.getAll(of(id)))).map((r) => r.data.layer)), joined = joinLayers(base, other, used);
          if (joined !== base) { clean.meta.layers = joined; s.outbox.put({ drawing: id, key: 'm:layers', seq }); }
        }
      }
      Object.assign(rec, clean.meta, { rev, remote: true, local: true, updatedAt: Math.max(rec.local ? rec.updatedAt : 0, updatedAt ?? 0), createdAt: createdAt ?? rec.createdAt });
      s.drawings.put(rec);
      return { seq, ...clean };
    }, true);

  /** Siguiente operación para el servidor: la que quedó sin respuesta, con su mismo id, o una nueva. */
  const nextOp = (id, limit = 400) => tx(['drawings', 'items', 'outbox', 'ops'], 'readwrite', async (s) => {
    const rec = await req(s.drawings.get(id));
    const queue = (await req(s.outbox.getAll(of(id)))).filter((e) => !e.bad);
    let op = await req(s.ops.get(id));
    const current = new Map(queue.map((e) => [e.key, e.seq]));
    const wanted = op ? op.entries.filter((e) => current.get(e.key) === e.seq)
      : queue.sort((a, b) => (b.key[0] === 'm') - (a.key[0] === 'm') || a.seq - b.seq).slice(0, limit).map(({ key, seq }) => ({ key, seq }));
    if (!op && !wanted.length) return null;
    const puts = [], dels = [], meta = {}, entries = [];
    let bytes = 0;
    for (const e of wanted) {
      const key = e.key.slice(2);
      if (e.key[0] === 'm') meta[key] = rec[key] ?? null;
      else {
        const row = await req(s.items.get([id, key]));
        if (!row) dels.push(key);
        else {
          const text = JSON.stringify(row.data);
          if (!op && entries.length && bytes + text.length > OP_BYTES) break;
          bytes += text.length; puts.push(text);
        }
      }
      entries.push(e);
    }
    op ??= { drawing: id, opId: newId() };
    s.ops.put({ ...op, entries });
    const head = JSON.stringify({ opId: op.opId, baseRev: rec.rev, updatedAt: rec.updatedAt, dels, meta });
    return { opId: op.opId, entries, body: `${head.slice(0, -1)},"puts":[${puts.join(',')}]}` };
  });
  /** El servidor confirmó: sale de la cola solo lo que no ha vuelto a cambiar. */
  const ack = (id, { opId, entries }, { rev, prev, merged }) => tx(['drawings', 'outbox', 'ops'], 'readwrite', async (s) => {
    const op = await req(s.ops.get(id));
    if (op?.opId === opId) s.ops.delete(id);
    for (const e of entries) { const now = await req(s.outbox.get([id, e.key])); if (now?.seq === e.seq) s.outbox.delete([id, e.key]); }
    const rec = await req(s.drawings.get(id));
    if (rec && rec.rev === prev && !merged) { rec.rev = rev; s.drawings.put(rec); }
  });
  const reject = (id, key, reason) => tx(['outbox', 'ops'], 'readwrite', async (s) => {
    s.ops.delete(id);
    const e = key && await req(s.outbox.get([id, key]));
    if (e) s.outbox.put({ ...e, bad: reason });
  });

  const queueAll = async (s, rec, rows) => {
    const seq = ++rec.seq;
    for (const k of META) s.outbox.put({ drawing: rec.id, key: `m:${k}`, seq });
    for (const r of rows ?? await req(s.items.getAllKeys(of(rec.id)))) s.outbox.put({ drawing: rec.id, key: `i:${r.id ?? r[1]}`, seq });
  };
  /** El servidor no lo tiene y aquí sí: se vuelve a subir entero. */
  const revive = (id) => tx(['drawings', 'items', 'outbox', 'ops'], 'readwrite', async (s) => {
    const rec = await req(s.drawings.get(id));
    if (!rec) return;
    s.ops.delete(id);
    await queueAll(s, rec);
    s.drawings.put({ ...rec, remote: false, revive: true, rev: 0 });
  });
  /** El servidor volvió atrás (copia restaurada): se compara todo y lo que falte allí se sube. */
  const rebase = (id, server) => tx(['drawings', 'items', 'outbox', 'ops'], 'readwrite', async (s) => {
    const rec = await req(s.drawings.get(id));
    if (!rec?.local) return;
    const seq = ++rec.seq, newer = rec.updatedAt >= server.updatedAt, theirs = new Map(server.items.map((i) => [i.id, i]));
    s.ops.delete(id);
    for (const r of await req(s.items.getAll(of(id)))) {
      const t = theirs.get(r.id);
      if (!t || (newer && !same(t, r.data))) s.outbox.put({ drawing: id, key: `i:${r.id}`, seq });
    }
    for (const k of META) if (newer && !same(rec[k] ?? null, server[k] ?? null)) s.outbox.put({ drawing: id, key: `m:${k}`, seq });
    s.drawings.put({ ...rec, rev: 0 });
  });

  const forget = (id, { keep = false } = {}) => tx(['drawings', 'items', 'outbox', 'ops', 'thumbs', 'state'], 'readwrite', async (s) => {
    const rec = await req(s.drawings.get(id));
    s.items.delete(of(id)); s.outbox.delete(of(id)); s.ops.delete(id); s.thumbs.delete(id); s.state.delete(`view:${id}`);
    if (keep && rec?.remote) s.drawings.put({ ...rec, purge: true, local: false }); else s.drawings.delete(id);
  });

  const copy = (id) => tx(['drawings', 'items', 'outbox', 'thumbs'], 'readwrite', async (s) => {
    const from = await req(s.drawings.get(id)), rows = await req(s.items.getAll(of(id)));
    const names = (await req(s.drawings.getAll())).map((d) => d.name), thumb = await req(s.thumbs.get(id));
    const rec = blank({ id: newId(), name: freeName(`${from.name} (copia)`, names), folder: from.folder, settings: from.settings, layers: from.layers });
    for (const r of rows) s.items.put({ ...r, drawing: rec.id, seq: 1 });
    await queueAll(s, rec, rows);
    s.drawings.put(rec);
    if (thumb) s.thumbs.put({ ...thumb, drawing: rec.id, up: 0, rev: 0 });
    return rec;
  });

  const counts = () => tx(['outbox', 'assets', 'folders', 'drawings'], 'readonly', async (s) => {
    const queue = await req(s.outbox.getAll()), index = s.assets.index('up');
    const bad = queue.filter((e) => e.bad).length + await req(index.count(3));
    const extra = (await req(s.folders.getAll())).filter((f) => f.dirty).length + (await req(s.drawings.getAll())).filter((d) => d.purge).length;
    return { outbox: queue.length - queue.filter((e) => e.bad).length + await req(index.count(0)) + extra, bad };
  });
  /** Dibujos con algo por subir o por crear en el servidor. */
  const waiting = () => tx(['outbox', 'ops', 'drawings'], 'readonly', async (s) => {
    const ids = new Set((await req(s.ops.getAllKeys())));
    for (const e of await req(s.outbox.getAll())) if (!e.bad) ids.add(e.drawing);
    for (const d of await req(s.drawings.getAll())) if (d.purge || !d.remote) ids.add(d.id);
    return [...ids];
  });
  const byUp = (store, value, key = false) => tx([store], 'readonly', (s) => { const i = s[store].index('up'); return req(key ? i.getAllKeys(value) : i.getAll(value)); });

  return {
    open, tx, get, all, put, del, writeLocal, read, mergeRemote, nextOp, ack, reject, revive, rebase, forget, copy, counts, waiting, byUp,
    update: (store, key, fn) => tx([store], 'readwrite', async (s) => { const v = fn(await req(s[store].get(key))); if (v) s[store].put(v); return v; }),
    state: async (key, fallback = null) => (await get('state', key))?.value ?? fallback,
    setState: (key, value) => put('state', { key, value }),
    close: async () => { if (opening) (await opening).close(); opening = null; },
  };
}
