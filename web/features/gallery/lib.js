// Biblioteca de dibujos: lo que la pantalla de la galería y otros módulos pueden pedir.
// Todo funciona sin conexión, salvo el historial, que vive en el servidor.

import { debounce, newId } from '../../core/util.js';
import { newLayer } from '../../core/doc.js';
import { assetIds, remapAssets, freeName } from './merge.js';
import { pack, zip, safeName, download } from './files.js';
import { capture } from './thumbs.js';

export function createLib({ app, store, session, sync, onGone }) {
  const listeners = new Set(), urls = new Map();
  const notify = debounce(() => { for (const fn of [...listeners]) try { fn(); } catch (err) { console.error('[galería]', err); } }, 80);
  const touched = (id) => { sync.wake(!id, id); session.announce(); notify(); };

  const paperOf = (settings) => (/^#[0-9a-f]{3,8}$/i.test(settings?.background ?? '') ? settings.background : null);
  const stored = async () => (await store.all('drawings')).filter((d) => !d.purge);
  async function list() {
    const thumbs = new Map((await store.all('thumbs')).map((t) => [t.drawing, t])), known = new Set((await folders()).map((f) => f.id)), out = [];
    for (const [id, u] of urls) if (thumbs.get(id)?.at !== u.at) { setTimeout(() => URL.revokeObjectURL(u.url), 5000); urls.delete(id); }
    const shape = ({ id, name, folder, createdAt, updatedAt, trashed, settings }) => {
      const t = thumbs.get(id);
      if (t && !urls.has(id)) urls.set(id, { at: t.at, url: URL.createObjectURL(t.blob) });
      return { id, name, folder: known.has(folder) ? folder : null, createdAt, updatedAt, trashed: trashed ?? null, thumb: urls.get(id)?.url ?? null, paper: paperOf(settings) };
    };
    for (const d of await stored()) out.push(shape(d));
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const folders = async () => (await store.all('folders')).filter((f) => !f.deleted).map(({ id, name, parent, description }) => ({ id, name, parent: parent ?? null, description: description ?? '' }));

  // Miniaturas: con calma, nunca mientras se dibuja.
  let thumbDue = false;
  async function snap() {
    thumbDue = false;
    const shot = await capture(app).catch((err) => { console.warn('[miniatura]', err); return null; });
    if (!shot || !(await store.get('drawings', shot.id))) return;
    await store.update('thumbs', shot.id, (old) => ({ drawing: shot.id, blob: shot.blob, at: Date.now(), up: 0, rev: old?.rev ?? 0 }));
    sync.wake(false, shot.id); notify();
  }
  const lazySnap = debounce(() => { if (app.input.busy) lazySnap(); else if (thumbDue) snap(); }, 3500);

  /** true si queda abierto; false si mientras tanto se pidió otro. */
  async function open(id) {
    if (thumbDue && id !== session.id) await snap();
    if (!await session.open(id, sync.fetchContent)) return false;
    thumbDue = app.doc.size > 0 && !(await store.get('thumbs', id));
    if (thumbDue) lazySnap();
    notify();
    return true;
  }
  /** Dibujo nuevo en pantalla. Mientras siga intacto no existe en ningún sitio: no hay nada que limpiar. */
  async function create({ id = newId(), name, folder = null } = {}) {
    if (thumbDue) await snap();
    const names = await stored().then((l) => l.map((d) => d.name), () => []);        // sin almacén también se puede dibujar
    const made = await session.begin({ id, name: name?.trim() || freeName('Sin título', names), folder });
    if (made) thumbDue = false;
    if (made && name?.trim()) { await session.ensure(); touched(id); }
    return id;
  }
  /** Ficha de un dibujo. Si no está aquí, espera a la primera lista del servidor. */
  async function find(id, { wait = true } = {}) {
    const look = async () => { const d = await store.get('drawings', id); return d && !d.purge ? { id, name: d.name, trashed: d.trashed ?? null, paper: paperOf(d.settings) } : null; };
    return await look() ?? (wait ? (await sync.listed, look()) : null);
  }
  /** Miniatura y papel de un dibujo, para enseñarlos antes que el propio dibujo. */
  async function face(id) {
    try {
      const [d, t] = [await store.get('drawings', id), await store.get('thumbs', id)];
      if (t && !urls.has(id)) urls.set(id, { at: t.at, url: URL.createObjectURL(t.blob) });
      return { paper: paperOf(d?.settings), src: urls.get(id)?.url ?? null };
    } catch { return {}; }
  }
  /** Cambia campos de un dibujo cualquiera, abierto o no. */
  async function patch(id, meta, opts) {
    if (id === session.id) { if (session.draft) await session.ensure(); await session.flush(); }
    if (!(await store.get('drawings', id))) throw new Error('El dibujo ya no existe.');
    await store.writeLocal({ id }, { meta }, opts);
    if (id === session.id) await session.reconcile();
  }
  async function rename(id, name) {
    name = name.trim().slice(0, 200) || 'Sin título';
    if (id === session.id) { if (name !== app.doc.meta.name) app.doc.commit('Cambiar nombre', (tx) => tx.name(name)); await session.flush(); } else await patch(id, { name });
    touched(id);
  }
  async function content(id) {
    if (id === session.id) { if (session.draft) await session.ensure(); await session.flush(); }
    let data = await store.read(id);
    if (!data?.rec.local) { await sync.fetchContent(id); data = await store.read(id); }
    if (!data?.rec.local) throw new Error('Este dibujo todavía no está en este dispositivo y no hay conexión con el servidor.');
    return data;
  }
  async function duplicate(id) { await content(id); const rec = await store.copy(id); touched(rec.id); return rec.id; }
  async function move(ids, folder) { for (const id of ids) await patch(id, { folder: folder ?? null }, { touch: false }); touched(); }

  /** Si uno de estos es el que está cargado, lo suelta y deja un lienzo en blanco. */
  async function leave(ids) {
    if (!ids.includes(session.id)) return;
    onGone?.(session.id);
    await session.flush();
    thumbDue = false;
    await session.begin();
  }
  async function trash(ids) {
    for (const id of ids) await patch(id, { trashed: Date.now() }, { touch: false });
    await leave(ids); touched();
  }
  async function restore(ids) { for (const id of ids) await patch(id, { trashed: null }, { touch: false }); touched(); }
  async function destroy(ids) { await leave(ids); for (const id of ids) await store.forget(id, { keep: true }); touched(); }

  const mark = (id, fn) => store.update('folders', id, (f) => { const next = fn(f); return next && { ...next, dirty: newId() }; });
  async function createFolder({ name, parent = null, description = '' }) {
    const id = newId();
    await mark(id, () => ({ id, name: name?.trim() || 'Carpeta', parent, description, createdAt: Date.now(), updatedAt: Date.now() }));
    touched(); return id;
  }
  async function updateFolder(id, change) {
    if (change.parent) {
      const all = new Map((await folders()).map((f) => [f.id, f]));
      for (let p = change.parent, n = 0; p && n < 100; p = all.get(p)?.parent, n++) if (p === id) throw new Error('Una carpeta no puede ir dentro de sí misma.');
    }
    await mark(id, (f) => f && { ...f, ...change, updatedAt: Date.now() }); touched();
  }
  async function deleteFolder(id) {
    const gone = await store.get('folders', id);
    if (!gone) return;
    const parent = gone.parent ?? null;
    for (const d of await stored()) if (d.folder === id) await patch(d.id, { folder: parent }, { touch: false });
    for (const f of await store.all('folders')) if (f.parent === id) await mark(f.id, (x) => ({ ...x, parent }));
    await mark(id, (f) => ({ ...f, deleted: true })); touched();
  }

  // Historial: solo en el servidor.
  const needServer = () => { if (sync.server !== 'ok') throw new Error('El historial está en el servidor y ahora no hay conexión.'); };
  async function versions(id) { needServer(); return (await sync.json('GET', `/drawings/${id}/versions`)).map(({ id: v, at, size, items }) => ({ id: v, at, size, items })); }
  async function versionDoc(id, version) { needServer(); return sync.json('GET', `/drawings/${id}/versions/${version}`); }
  async function restoreVersion(id, version, { asCopy = false } = {}) {
    needServer();
    if (id === session.id) await session.flush();
    if (!(await sync.now())) throw new Error('Quedan cambios por subir. Inténtalo cuando vuelva la conexión.');
    const made = await sync.json('POST', `/drawings/${id}/versions/${version}/restore`, { copy: asCopy });
    await sync.now(); notify();
    return asCopy ? made.id : id;
  }

  /** Abre un archivo .masmelo como dibujo nuevo. Nunca toca uno que ya exista. */
  async function importFile(file, { folder = null } = {}) {
    const unpack = app.features.export?.unpack;
    if (!unpack) throw new Error('Falta el módulo de exportar, que lee estos archivos.');
    const { doc, assets } = await unpack(file);
    if (!Array.isArray(doc?.items)) throw new Error('El archivo no contiene un dibujo.');
    const valid = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v), ids = new Map();
    for (const [old, blob] of assets) { const { id } = await app.assets.put(blob); if (id !== old) ids.set(old, id); }
    const layers = (doc.layers ?? []).filter((l) => valid(l?.id));
    if (!layers.length) layers.push(newLayer({ name: 'Capa 1' }));
    const have = new Set(layers.map((l) => l.id));
    const puts = remapAssets(doc.items, ids).filter((it) => typeof it?.type === 'string')
      .map((it) => ({ ...it, id: valid(it.id) ? it.id : newId(), layer: have.has(it.layer) ? it.layer : layers[0].id }));
    const names = (await stored()).map((d) => d.name), id = newId();
    const name = freeName(String(doc.name || file.name?.replace(/\.masmelo$/i, '') || 'Dibujo importado').slice(0, 180), names);
    await store.writeLocal({ id, name, folder, createdAt: doc.createdAt || Date.now(), settings: remapAssets(doc.settings ?? {}, ids), layers }, { puts });
    await open(id); touched(id);
    return id;
  }
  async function backup() {
    await session.flush();
    const day = new Date().toLocaleDateString('sv');
    if (await sync.now()) return download('/api/backup', `masmelo-${day}.zip`);
    const files = [], used = [];
    for (const d of await stored()) {
      if (!d.local) continue;
      const { rec, rows } = await store.read(d.id), items = rows.map((r) => r.data), assets = [];
      for (const a of assetIds(items, rec.settings)) { const blob = await app.assets.blob(a); if (blob) assets.push([a, blob]); }
      const name = freeName(safeName(rec.name), used); used.push(name);
      const { id, createdAt, updatedAt, settings, layers } = rec;
      files.push({ name: `${rec.trashed ? 'papelera/' : ''}${name}.masmelo`, data: await pack({ v: 1, id, name: rec.name, createdAt, updatedAt, settings, layers, items }, assets) });
    }
    download(await zip(files), `masmelo-${day}.zip`);
  }

  return {
    list, folders, open, create, find, face, rename, duplicate, move, trash, restore, destroy, createFolder, updateFolder, deleteFolder,
    versions, versionDoc, restoreVersion, importFile, backup, currentId: () => session.id,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    notify, leave, drawn: () => { thumbDue = true; lazySnap(); }, snapNow: async () => { if (thumbDue && !app.input.busy) await snap(); },
    stop: () => { lazySnap.cancel(); notify.cancel(); for (const u of urls.values()) URL.revokeObjectURL(u.url); },
  };
}
