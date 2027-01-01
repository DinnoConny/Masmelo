// Galería y guardado. El orden es siempre: dispositivo primero, servidor después.

import { openStore } from './store.js';
import { createSession } from './session.js';
import { createSync } from './sync.js';
import { createLib } from './lib.js';
import { describe } from './merge.js';
import { createHome } from './home.js';
import { drawing, memoryWindow } from './route.js';

const CLOUD = 'M7 18.500a4.500 4.500 0 01-.6-8.960 6 6 0 0111.500 1.300A3.900 3.900 0 0117.500 18.500';
const ICONS = {
  'save-ok': `<path d="${CLOUD}z"/><path d="M9.300 13.600l2 2 3.500-3.700"/>`,
  'save-busy': `<path d="${CLOUD}"/><path d="M12 20v-7M9.500 15.200L12 12.700l2.500 2.500"/>`,
  'save-offline': `<path d="${CLOUD}z"/><path d="M4.500 4.500l15 16"/>`,
  'save-device': '<rect x="6" y="3.500" width="12" height="17" rx="2.500"/><path d="M9.300 12l2 2 3.500-3.700"/>',
  'save-error': '<path d="M12 4.500l8.500 15h-17z"/><path d="M12 10v4.500M12 17v.1"/>',
};

export async function install(app) {
  const { ui, doc, events, commands } = app, { h, icon } = ui;
  const name = globalThis.MASMELO_DB ?? 'masmelo';          // las pruebas usan una base aparte
  for (const k in ICONS) ui.registerIcon(k, ICONS[k]);

  const store = openStore(name);
  const page = app.root.id === 'app';                       // si no, es una prueba: sin dirección propia y directa al lienzo
  let counts = { outbox: 0, bad: 0 };
  const session = createSession({
    app, store, name, onState: () => paint(), onSaved: (id) => home.saved(id),
    // Lo recién escrito aún no está en el servidor: se cuenta ya, sin esperar a leer la cola.
    onWritten: (id) => { writes++; if (id) { counts = { ...counts, outbox: counts.outbox || 1 }; sync.wake(false, id); } recount(); lib.notify(); },
  });
  const sync = createSync({
    store, session, onState: () => recount(), onList: () => lib.notify(),
    onServer: () => linkKv(), onKv: (key) => kvSyncs.get(key)?.(),
    onGone: (id) => lib.leave([id]),
  });
  const lib = createLib({ app, store, session, sync, onGone: (id) => home.gone(id) });

  // Imágenes: al dispositivo y a la misma cola de subida. Nunca se borran solas.
  app.assets.setBackend({
    async save(id, blob) { if (await store.update('assets', id, (old) => (old?.blob ? null : { id, blob, up: 0 }))) sync.wake(false, session.id); },
    async load(id) {
      const a = await store.get('assets', id).catch(() => null);
      if (a?.blob) return a.blob;
      return sync.server === 'none' ? null : sync.fetchAsset(id).catch(() => null);
    },
  });

  // Estado ------------------------------------------------------------------

  const label = h('span.gallery-status-label'), mark = h('span.gallery-status-icon');
  const status = h('button.gallery-status', { type: 'button', onclick: () => details() }, mark, label);
  let shown = null, labelTimer = 0;
  const info = () => {
    const s = describe({ saving: session.busy, error: session.error, server: sync.server, ...counts });
    return sync.problem && s.id === 'offline' ? { ...s, label: 'Sin servidor', text: `Guardado en este dispositivo. El servidor respondió: ${sync.problem}.` } : s;
  };
  function paint() {
    const s = info();
    if (shown !== s.icon + s.id) { shown = s.icon + s.id; mark.replaceChildren(icon(s.icon, 18)); status.dataset.state = s.id; }
    status.title = s.text; status.setAttribute('aria-label', `${s.label}. ${s.text}`);
    clearTimeout(labelTimer);
    if (s.id === 'saving' && label.textContent) labelTimer = setTimeout(() => { label.textContent = s.label; }, 700);   // un guardado rápido no hace parpadear el texto
    else label.textContent = s.label;
  }
  let recountTimer = 0, writes = 0;
  function recount() {
    recountTimer ||= setTimeout(async () => {
      const before = writes;
      try { const now = await store.counts(); if (before === writes) counts = now; } catch { /* lo cuenta session.error */ }
      recountTimer = 0; paint();
      if (before !== writes) recount();
    }, 60);
  }

  async function details() {
    const s = info(), persisted = await navigator.storage?.persisted?.().catch(() => false);
    const when = sync.lastSync && new Date(sync.lastSync).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    const p = ui.popover(status, h('div.gallery-status-card', {},
      h('strong', {}, s.label), h('p', {}, s.text),
      counts.outbox > 0 && sync.server !== 'none' && h('p.muted', {}, `${counts.outbox} ${counts.outbox === 1 ? 'cambio' : 'cambios'} por subir.`),
      when > '' && h('p.muted', {}, `Última sincronización: ${when}.`),
      persisted === false && h('p.muted', {}, 'El navegador puede borrar lo guardado aquí si falta espacio.'),
      h('div.gallery-status-actions', {},
        persisted === false && h('button.btn', { type: 'button', onclick: async () => { const ok = await protect(); p.close(); ui.toast(ok ? 'Este dispositivo conservará tus dibujos' : 'El navegador no lo ha permitido'); } }, 'Proteger'),
        h('button.btn.primary', { type: 'button', onclick: () => { p.close(); saveNow(); } }, 'Guardar ahora'))));
  }
  const protect = async () => { try { return await navigator.storage.persist(); } catch { return false; } };

  async function saveNow() {
    const here = await session.flush();
    if (!here) return ui.toast(session.error, { error: true });
    if (session.draft) await session.ensure();
    const there = sync.server !== 'none' && await sync.now();
    ui.toast(there ? 'Guardado en el servidor' : sync.server === 'none' ? 'Guardado en este dispositivo' : 'Guardado en este dispositivo. Se subirá al volver la conexión');
  }

  // Barra superior ----------------------------------------------------------

  const field = h('input.gallery-name', { type: 'text', 'aria-label': 'Nombre del dibujo', maxLength: 200, autocomplete: 'off', spellcheck: false, enterKeyHint: 'done' });
  const fitName = () => { field.style.width = `calc(${Math.min(24, Math.max(6, field.value.length + 1))}ch + 22px)`; };
  const showName = () => { if (document.activeElement !== field) { field.value = doc.meta.name; fitName(); } };
  field.addEventListener('input', fitName);
  field.addEventListener('focus', () => field.select());
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') field.blur(); else if (e.key === 'Escape') { field.value = doc.meta.name; field.blur(); } });
  field.addEventListener('blur', () => { const v = field.value.trim(); if (v && v !== doc.meta.name) lib.rename(session.id, v); field.value = v || doc.meta.name; fitName(); });

  ui.bar('start', ui.iconButton('gallery', 'Galería', () => home.toggle()), 10);
  ui.bar('start', field, 20);
  ui.bar('start', status, 30);
  commands.register({ id: 'gallery.show', title: 'Ir a la galería', group: 'Dibujo', keys: ['ctrl+shift+o'], run: () => home.toggle() });
  commands.register({ id: 'gallery.save', title: 'Guardar ahora', group: 'Dibujo', keys: ['ctrl+s'], run: saveNow });
  commands.register({ id: 'gallery.new', title: 'Dibujo nuevo', group: 'Dibujo', run: () => home.create(doc.meta.project) });

  let asked = false;
  events.on('doc:change', ({ origin, meta }) => {
    if (meta) showName();
    if (origin === 'remote' || origin === 'refresh') return;
    lib.drawn();
    // En Chromium se concede sin preguntar; Firefox abre un aviso, así que allí se pide desde el estado.
    if (!asked && 'userAgentData' in navigator) { asked = true; protect(); }
  });
  events.on('doc:load', showName);

  // Datos sueltos (objetos, paletas) ----------------------------------------

  const kvSyncs = new Map(), kvSeen = new Map();
  const remote = {
    async get(key) {
      try { const r = await sync.json('GET', `/kv/${key}`); kvSeen.set(key, r.updatedAt); return r.value; }
      catch (err) { if (err.status !== 404) throw err; kvSeen.set(key, 0); return null; }
    },
    /** Si otro dispositivo escribió entre medias, el servidor responde 409 y se vuelve a mezclar. */
    async set(key, value) {
      try { kvSeen.set(key, (await sync.json('PUT', `/kv/${key}`, { value, expected: kvSeen.get(key) ?? 0 })).updatedAt); }
      catch (err) { if (err.status === 409) setTimeout(() => kvSyncs.get(key)?.(), 200); throw err; }
    },
  };
  let linked = false, appReady = false, allReady;
  const ready = new Promise((r) => { allReady = r; });
  async function linkKv() {
    if (linked || !appReady || sync.server !== 'ok') return;
    linked = true;
    for (const [id, key] of [['objects', 'objects'], ['color', 'palettes']]) {
      try { const s = await app.features[id]?.syncWith?.(remote); if (s?.sync) kvSyncs.set(key, s.sync); } catch (err) { console.warn(`[${key}]`, err); }
    }
  }
  events.on('app:ready', () => { appReady = true; allReady(); linkKv(); });

  // Arranque ----------------------------------------------------------------

  lib.searching = () => !listed;
  lib.trouble = () => { const s = info(); return s.id === 'offline' || s.id === 'error' ? s.label : null; };
  let listed = false;
  sync.listed.then(() => { listed = true; lib.notify(); });

  const home = createHome({ app, lib, session, ready, win: page ? window : memoryWindow(await lastOpen()) });
  async function lastOpen() {
    await session.replayJournals().catch((err) => console.error('[recuperar]', err));
    for (const id of await session.last().catch(() => [])) if ((await lib.find(id, { wait: false }))?.trashed === null) return `#d=${id}`;
    return `#d=${session.id}`;
  }
  if (page) await session.replayJournals().catch((err) => console.error('[recuperar]', err));
  showName(); paint(); recount();
  const painted = home.start();
  sync.start();
  if (home.router.route.type !== 'drawing') await Promise.race([painted, new Promise((r) => setTimeout(r, 3000))]);

  return {
    show: () => (home.view === null ? home.idle() : home.router.up()), flush: session.flush, current: () => session.id,
    importFile: async (file, opts) => { await ready; return lib.importFile(file, opts); }, save: saveNow, lib, home,
    sync: { now: sync.now, get state() { return info(); } },
    async stop() { home.stop(); await session.stop(); sync.stop(); lib.stop(); clearTimeout(recountTimer); clearTimeout(labelTimer); await store.close(); },
  };
}
