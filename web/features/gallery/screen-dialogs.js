// Ventanas de la galería: carpeta, mover a… y versiones.

import { inflate } from '../../core/geom.js';
import { flatten, folderTree, formatFull, formatSize, formatDate, withDescendants } from './screen-model.js';

/** Añade el motivo cuando el error lo escribió la aplicación; los del navegador no ayudan. */
export const explain = (text, err) => (err?.name === 'Error' && err.message ? `${text}. ${err.message}` : text);

/** → { name, description } | null */
export function folderDialog(app, folder = null) {
  const { h } = app.ui;
  const name = h('input.field', { value: folder?.name ?? '', maxLength: 120, placeholder: 'Nombre de la carpeta', 'aria-label': 'Nombre' });
  const text = h('textarea.field.gs-area', { value: folder?.description ?? '', rows: 3, maxLength: 600, placeholder: 'Descripción (opcional)', 'aria-label': 'Descripción' });
  const value = () => ({ name: name.value.trim(), description: text.value.trim() });
  const result = app.ui.dialog({
    title: folder ? 'Editar carpeta' : 'Nueva carpeta',
    render: (close) => h('form.gs-form', { onsubmit: (e) => { e.preventDefault(); if (name.value.trim()) close(value()); } }, name, text, h('button', { type: 'submit', hidden: true })),
    actions: [{ label: 'Cancelar', value: null }, { label: folder ? 'Guardar' : 'Crear carpeta', primary: true, value }],
  });
  const ok = name.closest('dialog').querySelector('.btn.primary');
  const check = () => { ok.disabled = !name.value.trim(); };
  name.addEventListener('input', check); check();
  name.focus(); name.select();
  return result;
}

/** Elegir destino. → { folder: id | null } | { create: true } | null. moving: carpeta que se mueve, si es una. */
export function moveDialog(app, { title, folders, current, moving = null }) {
  const { h, icon } = app.ui;
  const banned = moving ? withDescendants(folders, moving) : new Set();
  const row = (close, id, name, depth, ic) => h('button.gs-pick', {
    type: 'button', disabled: banned.has(id), 'aria-current': current === id ? 'true' : null, style: { '--depth': depth }, onclick: () => close({ folder: id }),
  }, icon(ic, 20), h('span.grow', {}, name), current === id && h('small.muted', {}, 'Está aquí'));
  return app.ui.dialog({
    title, width: 440,
    render: (close) => h('div.gs-picks', {},
      row(close, null, moving ? 'Primer nivel' : 'Sin carpeta', 0, 'gallery'),
      flatten(folderTree(folders)).map(({ folder, depth }) => row(close, folder.id, folder.name, depth + 1, 'folder')),
      h('button.gs-pick.accent', { type: 'button', onclick: () => close({ create: true }) }, icon('plus', 20), h('span.grow', {}, 'Nueva carpeta…'))),
    actions: [{ label: 'Cancelar', value: null }],
  });
}

/** Pinta un documento guardado sin abrirlo. Devuelve false si está vacío. */
export async function paintDoc(app, data, canvas) {
  const { kinds, assets } = app, doc = data?.doc ?? data, list = doc?.items ?? [];
  await Promise.race([Promise.allSettled([assets.ready(list.flatMap((i) => [i.asset, i.alpha]).filter((a) => typeof a === 'string'))]), new Promise((r) => setTimeout(r, 4000))]);
  const settings = doc?.settings ?? {}, bg = settings.background ?? '#fbfaf7';
  const ctx = canvas.getContext('2d'), { width: W, height: H } = canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = bg === 'transparent' ? '#ffffff' : bg; ctx.fillRect(0, 0, W, H);
  const box = settings.artboard ?? kinds.boundsOf(list);
  if (!box || !list.length) return false;
  const r = inflate(box, Math.max(box.w, box.h) * 0.05 + 1), k = Math.min(W / r.w, H / r.h);
  const m = [k, 0, 0, k, (W - r.w * k) / 2 - r.x * k, (H - r.h * k) / 2 - r.y * k];
  const env = { zoom: k, asset: assets.bitmap, live: false, exporting: true, dpr: 1, background: bg, rect: r };
  const layers = doc.layers?.length ? doc.layers : [{ id: list[0].layer, visible: true, opacity: 1 }];
  const tmp = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d');
  for (const layer of layers) {
    if (layer.visible === false) continue;
    tmp.setTransform(1, 0, 0, 1, 0, 0); tmp.clearRect(0, 0, W, H); tmp.setTransform(...m);
    for (const it of list.filter((i) => i.layer === layer.id).sort((a, b) => a.z - b.z)) { tmp.globalCompositeOperation = kinds.composite(it); kinds.draw(tmp, it, env); }
    tmp.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = layer.opacity ?? 1; ctx.drawImage(tmp.canvas, 0, 0); ctx.globalAlpha = 1;
  }
  return true;
}

/** Historial. restore(versionId, { asCopy }) → true si se hizo. */
export function versionsDialog(app, { item, lib, restore }) {
  const { h } = app.ui;
  const canvas = h('canvas.gs-preview-cv', { width: 960, height: 720, role: 'img', 'aria-label': 'Vista previa de la versión' });
  const note = h('p.gs-note'), stamp = h('strong'), list = h('div.gs-versions', { role: 'listbox', 'aria-label': 'Versiones' });
  const copy = h('button.btn.primary', { type: 'button', disabled: true }, 'Restaurar como copia');
  const replace = h('button.btn', { type: 'button', disabled: true }, 'Reemplazar el actual');
  let chosen = null, close = () => {};
  const say = (text, retry) => { note.replaceChildren(text, retry ? h('button.link', { type: 'button', onclick: retry }, 'Reintentar') : ''); note.hidden = !text; };

  async function pick(v) {
    chosen = v;
    for (const b of list.children) b.setAttribute('aria-selected', String(b.dataset.id === String(v.id)));
    stamp.textContent = formatFull(v.at);
    copy.disabled = replace.disabled = true;
    canvas.classList.add('wait'); say('Cargando vista previa…');
    try {
      const data = await lib.versionDoc(item.id, v.id);
      if (chosen !== v) return;
      if (!data) throw new Error('versión sin contenido');
      const any = await paintDoc(app, data, canvas);
      if (chosen !== v) return;
      say(any ? '' : 'Esta versión está vacía');
      canvas.classList.remove('wait');
      copy.disabled = replace.disabled = false;
    } catch (err) { console.error('[galería] versión', err); if (chosen === v) say(explain('No se pudo cargar esta versión', err), () => pick(v)); }
  }
  async function load() {
    say('Cargando versiones…');
    try {
      const versions = [...(await lib.versions(item.id) ?? [])].sort((a, b) => b.at - a.at);
      list.replaceChildren(...versions.map((v) => h('button.gs-version', { type: 'button', role: 'option', dataset: { id: v.id }, 'aria-selected': 'false', onclick: () => pick(v) },
        h('span', {}, formatDate(v.at)), h('small.muted', {}, [new Date(v.at).toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit' }), formatSize(v.size)].filter(Boolean).join(' · ')))));
      if (versions.length) await pick(versions[0]);
      else say('Todavía no hay versiones anteriores de este dibujo.');
    } catch (err) { console.error('[galería] versiones', err); say(explain('No se pudo cargar el historial', err), load); }
  }
  const run = (asCopy) => async () => {
    const v = chosen;
    if (!asCopy && !await app.ui.confirm('Reemplazar el dibujo', `El contenido actual de «${item.name}» pasará a ser el del ${formatFull(v.at)}.`, 'Reemplazar', true)) return;
    copy.disabled = replace.disabled = true;
    if (await restore(v.id, { asCopy })) close(true); else copy.disabled = replace.disabled = false;
  };
  copy.addEventListener('click', run(true)); replace.addEventListener('click', run(false));
  const done = app.ui.dialog({
    title: `Versiones de «${item.name}»`, width: 900,
    render: (c) => { close = c; return h('div.gs-history', {}, list, h('div.gs-preview', {}, h('div.gs-preview-box', {}, canvas, note), stamp, h('div.gs-preview-foot', {}, replace, copy))); },
  });
  load();
  return done;
}
