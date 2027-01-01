// Paquetes propios en IndexedDB. La copia de trabajo vive en memoria; cada cambio se escribe al momento.
// Un paquete borrado deja una lápida { id, deleted, updatedAt } para que la sincronización no lo resucite.

import { mergePacks, fingerprint } from './model.js';

const openDb = (name) => new Promise((resolve, reject) => {
  const req = indexedDB.open(name, 1);
  req.onupgradeneeded = () => req.result.createObjectStore('packs', { keyPath: 'id' });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
  setTimeout(() => reject(new Error('IndexedDB no responde')), 4000);
});
const finish = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });

/** ready resuelve cuando se ha leído lo guardado; antes, la biblioteca está vacía y ya admite cambios. */
export function createStore({ dbName = 'masmelo-objects', onError = () => {} } = {}) {
  const map = new Map(), listeners = new Set();
  let db = null;
  const ready = (async () => {
    try {
      db = await openDb(dbName);
      const tx = db.transaction('packs'), req = tx.objectStore('packs').getAll();
      await finish(tx);
      const fresh = [...map.values()], merged = mergePacks(req.result, fresh);
      map.clear();
      for (const p of merged) map.set(p.id, p);
      if (req.result.length) emit('load');
    } catch (err) { console.warn('[objetos] sin almacén local', err); onError(err); }
  })();
  let writing = ready;

  const persist = (packs) => {
    if (!packs.length) return;
    writing = writing.then(async () => {
      if (!db) return;
      const tx = db.transaction('packs', 'readwrite');
      for (const p of packs) tx.objectStore('packs').put(p);
      await finish(tx);
    }).catch((err) => { console.warn('[objetos] no se pudo guardar', err); onError(err); });
  };
  const emit = (origin) => { for (const fn of [...listeners]) { try { fn({ origin }); } catch (err) { console.error('[objetos]', err); } } };
  const stamp = (id) => Math.max(Date.now(), (map.get(id)?.updatedAt ?? 0) + 1);

  return {
    ready,
    all: () => [...map.values()],
    list: () => [...map.values()].filter((p) => !p.deleted).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)),
    get: (id) => { const p = map.get(id); return p && !p.deleted ? p : null; },
    known: (id) => map.has(id),
    /** Guarda un paquete y le pone fecha. */
    put(pack) { const p = { ...pack, updatedAt: stamp(pack.id) }; p.createdAt ||= p.updatedAt; map.set(p.id, p); persist([p]); emit('local'); return p; },
    remove(id) { if (!map.has(id)) return; const p = { id, deleted: true, updatedAt: stamp(id) }; map.set(id, p); persist([p]); emit('local'); },
    /** Mezcla paquetes de fuera; gana el más reciente. Devuelve cuántos cambiaron. */
    adopt(packs, origin) {
      const before = this.all(), merged = mergePacks(before, packs);
      if (fingerprint(merged) === fingerprint(before)) return 0;
      const changed = merged.filter((p) => map.get(p.id) !== p);
      for (const p of changed) map.set(p.id, p);
      persist(changed); emit(origin);
      return changed.length;
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    saved: () => writing,
    close: () => db?.close(),
  };
}
