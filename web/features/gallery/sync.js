// Subida y bajada con el servidor. Trabaja siempre sobre la cola de IndexedDB, así que da
// igual cerrar la página a mitad: al volver sigue por donde iba, con la misma operación.

import { backoff, parentsFirst, assetIds } from './merge.js';

const POLL = 15000, POLL_LIVE = 60000;

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

async function request(method, path, { body, type, timeout = 30000 } = {}) {
  const headers = {};
  if (body != null && type) headers['Content-Type'] = type;
  if (typeof body === 'string' && body.length > 4096 && 'CompressionStream' in window) {
    body = await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
    headers['Content-Encoding'] = 'gzip';
  }
  const res = await fetch(`/api${path}`, { method, body, headers, cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(timeout) });
  if (!res.ok) {
    let message = `error ${res.status}`;
    try { message = (await res.json()).error ?? message; } catch { /* no era JSON */ }
    throw new HttpError(res.status, message);
  }
  return res;
}
const json = async (method, path, value, opts) =>
  (await request(method, path, { body: value === undefined || typeof value === 'string' ? value : JSON.stringify(value), type: 'application/json', ...opts })).json();
const refused = (err) => err instanceof HttpError && [400, 409, 411, 413, 415].includes(err.status);
const missing = (err) => err instanceof HttpError && (err.status === 404 || err.status === 410);

export function createSync({ store, session, onState, onList, onServer, onKv, onGone }) {
  let server = 'unknown', stopped = false, running = false, tries = 0, timer = 0, source = null, sourceTimer = 0;
  let everything = true, lastSync = 0, problem = null;
  const queue = new Set(), remoteThumbs = new Map();
  let sawList;
  const listed = new Promise((r) => { sawList = r; });       // la primera lista del servidor, o que no hay
  const state = (next) => { if (server !== next) { server = next; onState(); if (next === 'ok') onServer?.(); } };

  // Subir -------------------------------------------------------------------

  async function pushAssets() {
    for (const id of await store.byUp('assets', 0, true)) {
      const a = await store.get('assets', id);
      let up = 1;
      try { await request('PUT', `/assets/${id}`, { body: a.blob, type: a.blob.type || 'application/octet-stream', timeout: 180000 }); }
      catch (err) { if (!refused(err)) throw err; console.warn('[imagen rechazada]', id, err.message); up = 3; }
      await store.update('assets', id, (now) => now && { ...now, up });
      onState();
    }
  }
  async function pushFolders() {
    for (const f of parentsFirst((await store.all('folders')).filter((x) => x.dirty))) {
      if (f.deleted) await json('DELETE', `/folders/${f.id}`);
      else {
        const { id, name, description, parent } = f;
        try { await json('POST', '/folders', { id, name, description, parent }); }
        catch (err) { if (!refused(err) && !missing(err)) throw err; await json('POST', '/folders', { id, name, description, parent: null }); }
      }
      await store.tx(['folders'], 'readwrite', ({ folders }) => {
        const r = folders.get(f.id);
        r.onsuccess = () => { if (r.result?.dirty !== f.dirty) return; if (f.deleted) folders.delete(f.id); else folders.put({ ...f, dirty: undefined }); };
      });
    }
  }
  async function push(id) {
    for (let limit = 400; !stopped;) {
      const rec = await store.get('drawings', id);
      if (!rec) return;
      if (rec.purge) {
        try { await json('DELETE', `/drawings/${id}`); await json('DELETE', `/drawings/${id}?permanent=1`); } catch (err) { if (!missing(err)) throw err; }
        return store.del('drawings', id);
      }
      if (!rec.remote) {
        if (!rec.local) return;
        const { name, folder, createdAt, updatedAt, trashed, settings, layers } = rec;
        const made = await json('POST', '/drawings', { id, name, folder, createdAt, updatedAt, trashed, settings, layers, ...(rec.revive ? { revive: true } : {}) });
        await store.update('drawings', id, (r) => r && { ...r, remote: true, revive: undefined, rev: made.existed ? r.rev : Math.max(r.rev, made.rev) });
      }
      const op = await store.nextOp(id, limit);
      if (!op) return;
      try { await store.ack(id, op, await json('PATCH', `/drawings/${id}`, op.body, { timeout: 60000 })); }
      catch (err) {
        if (missing(err)) { if (!rec.local) return store.forget(id); await store.revive(id); }     // se eliminó en otro sitio, pero aquí hay cambios
        else if (refused(err) && op.entries.length > 1) { limit = Math.max(1, Math.floor(op.entries.length / 4)); await store.reject(id); }
        else if (refused(err)) { console.warn('[cambio rechazado]', op.entries[0]?.key, err.message); await store.reject(id, op.entries[0]?.key, err.message); }
        else throw err;
      }
      onState();
    }
  }
  async function pushThumbs() {
    for (const t of await store.byUp('thumbs', 0)) {
      const rec = await store.get('drawings', t.drawing);
      if (!rec?.remote) continue;
      let rev = t.rev;
      try { rev = (await (await request('PUT', `/drawings/${t.drawing}/thumb?rev=${rec.rev}`, { body: t.blob, type: t.blob.type })).json()).thumbRev; }
      catch (err) { if (!refused(err) && !missing(err)) throw err; }
      await store.update('thumbs', t.drawing, (now) => now && (now.at === t.at ? { ...now, up: 1, rev } : now));
    }
  }

  // Bajar -------------------------------------------------------------------

  async function pull(id) {
    const rec = await store.get('drawings', id);
    if (!rec || rec.purge || !rec.remote) return null;
    let change, full = !rec.local || !rec.rev;
    if (!full) {
      change = await json('GET', `/drawings/${id}/changes?since=${rec.rev}`);
      if (change.reset) { await store.rebase(id, await json('GET', `/drawings/${id}`)); full = true; }
    }
    if (full) {
      const { items, name, folder, trashed, settings, layers, ...head } = await json('GET', `/drawings/${id}`, undefined, { timeout: 120000 });
      change = { ...head, puts: items, dels: [], meta: { name, folder, trashed, settings, layers } };
    }
    const wanted = assetIds(change.puts, change.meta.settings);
    if (wanted.length) await store.tx(['assets'], 'readwrite', ({ assets }) => {
      for (const a of wanted) { const r = assets.getKey(a); r.onsuccess = () => { if (!r.result) assets.put({ id: a, up: 2 }); }; }
    });
    return { change, full };
  }
  async function pullInto(id) { const got = await pull(id); if (got) await session.merge(id, got.change, { full: got.full }); }

  async function fetchAsset(id) {
    const blob = await (await request('GET', `/assets/${id}`, { timeout: 120000 })).blob();
    await store.put('assets', { id, blob, up: 1 });
    return blob;
  }
  async function pullAssets() {
    for (const id of await store.byUp('assets', 2, true)) {
      try { await fetchAsset(id); } catch (err) { if (!missing(err)) throw err; await store.del('assets', id); }
    }
  }
  async function pullThumb(id) {
    try {
      const rev = remoteThumbs.get(id) ?? 1, blob = await (await request('GET', `/drawings/${id}/thumb`)).blob();
      await store.update('thumbs', id, (now) => (now?.up === 0 ? now : { drawing: id, blob, at: Date.now(), up: 1, rev }));
      onList();
    } catch (err) { if (!missing(err)) throw err; }
  }

  /** Compara la lista del servidor con la del dispositivo. Devuelve los dibujos que hay que bajar. */
  async function compare() {
    const list = await json('GET', '/drawings');
    if (!Array.isArray(list?.drawings)) throw new HttpError(404, 'no es un servidor de Masmelo');
    state('ok');
    const epoch = await store.state('epoch'), rewound = epoch && epoch !== list.epoch;
    const purged = new Set(list.purged), there = new Map(list.drawings.map((d) => [d.id, d])), queued = new Set(await store.waiting());
    if (rewound) await store.tx(['assets'], 'readwrite', ({ assets }) => {
      const r = assets.openCursor();
      r.onsuccess = () => { const c = r.result; if (c) { if (c.value.blob) c.update({ ...c.value, up: 0 }); c.continue(); } };
    });
    for (const rec of await store.all('drawings')) {
      if (!rec.remote || rec.purge) continue;
      if (there.has(rec.id)) { if (rewound && rec.local) await store.rebase(rec.id, await json('GET', `/drawings/${rec.id}`)); continue; }
      if (purged.has(rec.id) && !queued.has(rec.id) && !(session.id === rec.id && session.busy)) {
        await onGone?.(rec.id);
        if ((await store.waiting()).includes(rec.id)) await store.revive(rec.id); else await store.forget(rec.id);     // un último trazo mientras se cerraba
      }
      else if (rec.local) await store.revive(rec.id);
      else await store.del('drawings', rec.id);
    }
    if (epoch !== list.epoch) await store.setState('epoch', list.epoch);
    await store.tx(['folders', 'drawings'], 'readwrite', (s) => {
      const r = s.folders.getAll();
      r.onsuccess = () => {
        const mine = new Map(r.result.map((f) => [f.id, f])), ids = new Set(list.folders.map((f) => f.id));
        for (const f of list.folders) if (!mine.get(f.id)?.dirty) s.folders.put(f);
        for (const f of mine.values()) if (!f.dirty && !ids.has(f.id)) s.folders.delete(f.id);
      };
      for (const { id, name, folder, createdAt, updatedAt, trashed } of list.drawings) {
        const d = s.drawings.get(id);
        d.onsuccess = () => {
          const rec = d.result;
          if (!rec) s.drawings.put({ id, name, folder, createdAt, updatedAt, trashed, settings: {}, layers: [], rev: 0, seq: 0, remote: true, local: false });
          else if (!rec.local && !rec.purge && !queued.has(id)) s.drawings.put({ ...rec, name, folder, trashed, updatedAt });
        };
      }
    });
    onList();
    const mine = new Map((await store.all('drawings')).map((d) => [d.id, d]));
    for (const d of list.drawings) if (d.thumbRev) remoteThumbs.set(d.id, d.thumbRev);
    // Primero el abierto, luego los recientes; la papelera al final.
    const weight = (d) => (d.id === session.id ? 2 : 0) - (d.trashed ? 1 : 0);
    return list.drawings.filter((d) => mine.has(d.id) && !mine.get(d.id).purge && mine.get(d.id).rev < d.rev).sort((a, b) => weight(b) - weight(a)).map((d) => d.id);
  }

  // Bucle -------------------------------------------------------------------

  async function round() {
    const all = everything, ids = [...queue];
    everything = false; queue.clear();
    try {
      await pushFolders();
      const behind = all ? await compare() : ids;
      sawList();
      await pushAssets();
      for (const id of all ? await store.waiting() : ids) await push(id);
      for (const id of behind) { await pullInto(id); if (all) onList(); }
      for (const id of await store.waiting()) await push(id);
      lastSync = Date.now();
      await pushThumbs();
      if (all) for (const [id, rev] of remoteThumbs) { const t = await store.get('thumbs', id); if (!t || (t.up === 1 && t.rev < rev)) await pullThumb(id); }
      await pullAssets();
    } catch (err) {
      everything ||= all; for (const id of ids) queue.add(id);
      throw err;
    }
  }
  async function loop() {
    if (running || stopped) return;
    running = true; clearTimeout(timer); timer = 0;
    try {
      while (!stopped && (everything || queue.size)) await round();
      tries = 0; problem = null;
      if (!stopped) { state('ok'); listen(); timer = setTimeout(() => wake(true), source?.readyState === 1 ? POLL_LIVE : POLL); }
    } catch (err) {
      if (!stopped) {
        everything = true;
        const http = err instanceof HttpError, absent = (http && [404, 405, 501].includes(err.status)) || err instanceof SyntaxError;
        const before = await store.state('epoch').catch(() => null);
        if (!http && !absent && !(err instanceof TypeError) && !['TimeoutError', 'AbortError', 'NetworkError'].includes(err?.name)) console.error('[sincronizar]', err);
        problem = http && !absent ? err.message : null;
        state(absent && !before ? 'none' : 'down');
        source?.close(); source = null;
        timer = setTimeout(() => wake(true), server === 'none' ? 60000 : backoff(tries++));
      }
    } finally { running = false; sawList(); onState(); }
  }
  /** Pide una vuelta: completa (all) o solo de un dibujo. Sin servidor, un cambio suelto espera al siguiente intento. */
  function wake(all, id) {
    if (all) everything = true;
    if (id) queue.add(id);
    if (stopped || running) return;
    if (all) loop();
    else if (server === 'ok') { clearTimeout(timer); timer = setTimeout(loop, 300); }
  }

  function listen() {
    if (source || stopped || document.hidden || !('EventSource' in window)) return;
    const mine = source = new EventSource('/api/events');
    let first = true;
    mine.onopen = () => { if (!first) wake(true); first = false; };
    mine.onmessage = async ({ data }) => {
      const e = JSON.parse(data);
      if (e.type === 'drawing') { const rec = await store.get('drawings', e.id); if (e.list || !rec) wake(true); else if (rec.rev < e.rev) wake(false, e.id); }
      else if (e.type === 'list') wake(true);
      else if (e.type === 'thumb') { remoteThumbs.set(e.id, e.rev); const t = await store.get('thumbs', e.id); if (t?.up !== 0 && (t?.rev ?? 0) < e.rev) pullThumb(e.id).catch(() => {}); }
      else if (e.type === 'kv') onKv?.(e.key);
    };
    mine.onerror = () => {
      if (mine.readyState !== 2 || source !== mine) return;
      source = null; clearTimeout(sourceTimer);
      sourceTimer = setTimeout(() => { if (server === 'ok') listen(); }, 10000);
    };
  }
  const retry = () => wake(true);
  // Una pestaña oculta suelta la conexión en vivo: sin HTTP/2 el navegador solo permite seis por sitio.
  const visible = () => { if (document.hidden) { source?.close(); source = null; } else wake(true); };
  window.addEventListener('online', retry);
  window.addEventListener('offline', retry);
  document.addEventListener('visibilitychange', visible);

  return {
    get server() { return server; }, get lastSync() { return lastSync; }, get problem() { return problem; },
    start: () => loop(), wake, json, fetchAsset, listed,
    /** Contenido de un dibujo que aún no se ha bajado. */
    async fetchContent(id) {
      try { const got = await pull(id); if (got) await store.mergeRemote(id, got.change, { full: got.full }); }
      catch (err) { if (missing(err)) throw new Error('El dibujo ya no existe en el servidor.'); }
    },
    /** Sube y baja ahora. true si no queda nada por subir. */
    async now() {
      while (running) await new Promise((r) => setTimeout(r, 20));
      everything = true; await loop();
      return server === 'ok' && !(await store.counts()).outbox;
    },
    stop() {
      stopped = true; clearTimeout(timer); clearTimeout(sourceTimer); source?.close(); source = null;
      window.removeEventListener('online', retry); window.removeEventListener('offline', retry); document.removeEventListener('visibilitychange', visible);
    },
  };
}
