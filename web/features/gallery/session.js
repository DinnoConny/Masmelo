// Dibujo abierto: guarda cada cambio en el dispositivo, recuerda la vista y recibe lo que
// llega del servidor o de otra pestaña sin pisar lo que aún no se ha escrito.

import { debounce, newId } from '../../core/util.js';
import { emptyPending, isEmptyPending, addPending, restorePending, packPending, same } from './merge.js';

const BATCH = 250;
const fields = (m) => ({ name: m.name, settings: m.settings, layers: m.layers });

export function createSession({ app, store, name, onState, onWritten, onSaved }) {
  const { doc, view, events } = app;
  const JOURNAL = `masmelo:journal:${name}:`, journalKey = JOURNAL + newId();
  let id = doc.meta.id, draft = true, seq = 0, loading = false;
  let pending = emptyPending(), writing = null, timer = 0, chain = Promise.resolve(), error = null;
  let known = fields(doc.meta);
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel(`masmelo:${name}`) : null;
  const base = () => { const { project, createdAt } = doc.meta; return { id, folder: project ?? null, createdAt, ...known }; };

  // Una cosa detrás de otra: abrir, mezclar y recibir no se cruzan.
  let gate = Promise.resolve();
  const lock = (fn) => { const run = gate.then(fn); gate = run.catch(() => {}); return run; };

  // Escribir ----------------------------------------------------------------

  function changed({ puts, dels, meta, origin }) {
    const patch = {};
    if (meta) { const next = fields(doc.meta); for (const k in next) if (next[k] !== known[k]) patch[k] = next[k]; known = next; }
    if (origin === 'remote' || origin === 'refresh') return;
    addPending(pending, { puts, dels, meta: patch });
    if (!isEmptyPending(pending)) { timer ||= setTimeout(flush, BATCH); onState(); }
  }

  /** Escribe ya lo pendiente. Resuelve con true cuando está en el disco del dispositivo. */
  function flush() {
    clearTimeout(timer); timer = 0;
    if (!isEmptyPending(pending)) {
      const batch = pending, about = base();
      pending = emptyPending();
      chain = chain.then(() => write(batch, about));
    }
    return chain.then(() => !error);
  }
  async function write(batch, about) {
    writing = batch; onState();
    const change = packPending(batch);
    try {
      const at = await store.writeLocal(about, change);
      error = null;
      written(about.id, at);
      channel?.postMessage({ t: 'change', id: about.id, seq: at, ...change });
      if (isEmptyPending(pending)) clearJournal();
      onWritten(about.id, change);
    } catch (err) {
      console.error('[guardar]', err);
      error = err?.name === 'QuotaExceededError' ? 'No queda espacio en este dispositivo. Exporta el dibujo y libera espacio.'
        : 'Este navegador no deja guardar en el dispositivo. Exporta el dibujo para no perderlo.';
      if (about.id === id) { restorePending(pending, batch); timer ||= setTimeout(flush, 3000); }
      else setTimeout(() => { chain = chain.then(() => write(batch, about)); }, 3000);
    } finally { writing = null; onState(); }
  }
  function written(did, at) {
    if (did !== id) return;
    if (draft) { draft = false; remember(); rememberView(); onSaved?.(did); }
    if (at === seq + 1) seq = at; else lock(reconcile);      // otra pestaña escribió entre medias
  }
  /** Guarda el dibujo inicial aunque siga vacío. */
  const ensure = () => lock(async () => { await flush(); if (draft) written(id, await store.writeLocal(base(), {})); });

  // Al cerrar la página IndexedDB puede no terminar: se deja una copia síncrona y se repasa al abrir.
  function leave() {
    const lots = [writing, pending].filter((p) => p && !isEmptyPending(p));
    if (lots.length) {
      const all = lots.reduce((a, p) => addPending(a, packPending(p)), emptyPending());
      try { localStorage.setItem(journalKey, JSON.stringify({ base: base(), change: packPending(all) })); } catch { /* demasiado grande: queda IndexedDB */ }
    }
    flush(); rememberView.flush();
  }
  function clearJournal() { try { localStorage.removeItem(journalKey); } catch { /* bloqueado */ } }
  async function replayJournals() {
    let keys = [];
    try { keys = Object.keys(localStorage).filter((k) => k.startsWith(JOURNAL) && k !== journalKey); } catch { return; }
    for (const k of keys) {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(k)); } catch { /* escritura cortada */ }
      if (saved?.base?.id) await store.writeLocal(saved.base, saved.change);
      localStorage.removeItem(k);
    }
  }

  // Recibir -----------------------------------------------------------------

  const busy = (key) => { const k = key.slice(2); return [pending, writing].some((p) => p && (key[0] === 'm' ? p.meta.has(k) : p.puts.has(k) || p.dels.has(k))); };

  function show({ puts = [], dels = [], meta = {} }) {
    const fresh = Object.fromEntries(Object.entries(meta).filter(([k, v]) => k in known && !busy(`m:${k}`) && !same(v, doc.meta[k])));
    doc.applyRemote({
      puts: puts.filter((it) => !busy(`i:${it.id}`) && !same(it, doc.get(it.id))),
      dels: dels.filter((i) => !busy(`i:${i}`) && doc.get(i)),
      meta: Object.keys(fresh).length ? fresh : null,
    });
  }
  /** Compara el dibujo abierto con el almacén: otra pestaña escribió y no llegó todo. */
  async function reconcile() {
    const at = id, data = await store.read(at);
    if (!data?.rec.local || at !== id) return;
    const here = new Set(data.rows.map((r) => r.id));
    const { name: n, settings, layers } = data.rec;
    show({ puts: data.rows.map((r) => r.data), dels: [...doc.all()].filter((it) => !here.has(it.id)).map((it) => it.id), meta: { name: n, settings, layers } });
    seq = data.rec.seq;
  }
  if (channel) channel.onmessage = ({ data: m }) => {
    onWritten(null, null);
    if (m.t === 'change' && m.id === id) lock(async () => {
      if (m.id !== id || m.seq <= seq) return;
      if (m.seq !== seq + 1) return reconcile();
      show(m); seq = m.seq;
    });
  };
  /** Incorpora un cambio del servidor a cualquier dibujo; si es el abierto, también en pantalla. */
  const merge = (did, change, opts) => lock(async () => {
    if (did === id) await flush();
    const done = await store.mergeRemote(did, change, opts);
    if (!done) return;
    if (did === id) { if (done.seq === seq + 1) { show(done); seq = done.seq; } else await reconcile(); }
    channel?.postMessage({ t: 'change', id: did, ...done });
  });

  // Abrir -------------------------------------------------------------------

  const rememberView = debounce(() => { if (!draft) store.setState(`view:${id}`, view.get()).catch(() => {}); }, 400);
  const TAB = `masmelo:open:${name}`;
  function remember() { store.setState('last', id).catch(() => {}); try { sessionStorage.setItem(TAB, id); } catch { /* bloqueado */ } }

  // Solo se carga lo último que se pidió: una bajada lenta no aparece encima de otro dibujo.
  let asked = 0;
  /** Lo pendiente queda escrito antes de quitar un dibujo de la memoria; si no se puede, no se quita. */
  async function put() {
    app.input.cancel?.();
    if (!await flush()) throw new Error(error);
    rememberView.flush();
  }
  /** Resuelve con false si mientras tanto se pidió otro. */
  const open = async (next, fetchContent) => {
    const mine = ++asked;
    if (next !== id && !(await store.get('drawings', next))?.local) await fetchContent?.(next);      // sin parar lo demás
    return lock(async () => {
      if (mine !== asked) return false;
      if (next === id && !draft) return true;
      await put();
      const data = await store.read(next), at = await store.state(`view:${next}`);
      if (!data?.rec.local) throw new Error('Este dibujo todavía no está en este dispositivo y no hay conexión con el servidor.');
      if (mine !== asked) return false;
      flush();                                       // lo dibujado mientras se leía pertenece al anterior
      load(data.rec, data.rows.map((r) => r.data), at);
      return true;
    });
  };
  /** Lienzo en blanco. No se escribe en ningún sitio hasta su primer cambio. */
  const begin = ({ id: next = newId(), name: title, folder = null } = {}) => {
    const mine = ++asked;
    return lock(async () => {
      if (mine !== asked) return false;
      await put(); flush();
      load({ id: next, name: title, folder, seq: 0 }, [], null, true);
      return true;
    });
  };
  function load(rec, items, at, blank = false) {
    loading = true;
    try {
      id = rec.id; seq = rec.seq; draft = blank;
      doc.load({ id, name: rec.name, project: rec.folder, createdAt: rec.createdAt, updatedAt: rec.updatedAt, settings: rec.settings ?? {}, layers: rec.layers, items });
      known = fields(doc.meta);
      if (at) view.set(at); else { view.set({ cx: 0, cy: 0, zoom: 1, rot: 0 }); if (items.length) app.commands.run('view.fit'); }
    } finally { loading = false; }
    if (!blank) remember();
    onState();
  }
  /** Otro módulo cargó un dibujo por su cuenta: se guarda para no perderlo. */
  function adopt() {
    if (loading) return;
    flush();
    id = doc.meta.id; seq = 0; draft = true; known = fields(doc.meta);
    addPending(pending, { puts: [...doc.all()] });
    flush();
  }

  const offs = [events.on('doc:change', changed), events.on('doc:load', adopt), events.on('view:change', () => { if (!loading) rememberView(); })];
  const visibility = () => {
    if (document.hidden) leave();
    else lock(async () => { const rec = await store.get('drawings', id); if (rec && rec.seq !== seq) await reconcile(); }).catch(() => {});
  };
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', leave);

  return {
    get id() { return id; }, get draft() { return draft; }, get error() { return error; },
    get busy() { return !!writing || !isEmptyPending(pending); },
    flush, merge, open, begin, abandon: () => { asked++; }, ensure, replayJournals, leave, reconcile: () => lock(reconcile),
    async last() { let here = null; try { here = sessionStorage.getItem(TAB); } catch { /* bloqueado */ } return [here, await store.state('last')].filter(Boolean); },
    announce: () => channel?.postMessage({ t: 'list' }),
    async stop() {
      for (const off of offs) off();
      await flush(); clearTimeout(timer); rememberView.cancel(); channel?.close();
      document.removeEventListener('visibilitychange', visibility); window.removeEventListener('pagehide', leave);
    },
  };
}
