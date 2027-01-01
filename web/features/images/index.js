// Imágenes: tipo de elemento, menú Importar, arrastrar y pegar archivos y acciones de selección.
import { newLayer } from '../../core/doc.js';
import { newId } from '../../core/util.js';
import { imageKind } from './kind.js';
import { kindOfFile, prepare, canvasOf, encode } from './decode.js';
import { fitScale, placement, arrange, replaceMatrix, cropPatch } from './math.js';
import { askCrop } from './crop.js';

const FAMILY = 'images', LAYER_NAME = 'Imágenes';
const ICON_ACCEPT = '.svg,.ico,.png,.webp,.jpg,.jpeg,.avif,.gif,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,image/png,image/webp,image/jpeg,image/avif,image/gif';
const ICON_SIZE = 96;
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };

export function install(app) {
  const { ui, doc, view, assets, prefs, root, stage } = app;
  app.kinds.register('image', imageKind);
  ui.registerIcon('app-icon', '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="m7 16 5-9 5 9M9 13h6"/>');
  ui.registerIcon('image', '<rect x="3.500" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.600"/><path d="M5 17.500l4.500-4 3 2.500 3.500-3.500 4 3.500"/>');
  ui.registerIcon('camera', '<path d="M4 9a2 2 0 012-2h2l1.500-2h5L16 7h2a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2z"/><circle cx="12" cy="13" r="3.200"/>');
  ui.registerIcon('paste', '<rect x="5" y="5.500" width="14" height="15" rx="2.500"/><path d="M9 5.500a3 3 0 016 0v1.700H9zM9 12h6M9 15.500h4"/>');
  ui.registerIcon('file', '<path d="M6 5.500a2 2 0 012-2h6l4.500 4.500v10.500a2 2 0 01-2 2H8a2 2 0 01-2-2z"/><path d="M13.500 3.800V8.500h4.700"/>');
  ui.registerIcon('crop', '<path d="M7.500 3v11a2.500 2.500 0 002.500 2.500h11M3 7.500h11a2.500 2.500 0 012.500 2.500v11"/>');
  ui.registerIcon('opacity', '<path d="M12 4c3.500 4 5.500 6.800 5.500 9.700a5.500 5.500 0 01-11 0C6.500 10.800 8.500 8 12 4z"/><path d="M12 8v11M12 12h5M12 15.500h5"/>');
  ui.registerIcon('swap', '<path d="M5 9h13M14.500 5.500L18 9l-3.500 3.500M19 15H6M9.500 11.500L6 15l3.500 3.500"/>');

  const maxSide = () => prefs.get('maxImage', 4096);
  const fail = (err, name) => { console.warn('[importar]', name, err); ui.toast(name ? `${name}: ${err.message}` : err.message, { error: true, ms: 5000 }); };

  /** Capa de destino. Con ordenación automática, «Imágenes» va siempre debajo de las demás. */
  function layerFor(tx) {
    if (!doc.settings.autoLayers && !doc.activeLayer.locked) return doc.activeLayer.id;
    const layers = doc.layers, found = layers.find((l) => l.auto === FAMILY && !l.locked);
    if (found) {
      if (!found.visible) tx.layers(layers.map((l) => (l === found ? { ...l, visible: true } : l)));
      return found.id;
    }
    const only = layers[0];
    if (layers.length === 1 && !only.auto && !only.locked && !doc.list(only.id).length) {
      tx.layers([{ ...only, name: LAYER_NAME, auto: FAMILY }]);
      return only.id;
    }
    const made = newLayer({ name: LAYER_NAME, auto: FAMILY });
    tx.layers([made, ...layers]);
    return made.id;
  }
  /** Añade elementos { asset, w, h, m, … } en un solo paso de deshacer y los deja seleccionados. */
  function add(specs, { label = 'Añadir imagen', group = false } = {}) {
    if (!specs.length) return [];
    let items = [];
    doc.commit(label, (tx) => {
      const shared = group && specs.length > 1 ? newId() : null;
      const layer = specs.some((s) => !s.icon) || !doc.settings.autoLayers ? layerFor(tx) : null;
      let icons = layer;
      if (doc.settings.autoLayers && specs.some((s) => s.icon)) {
        icons = doc.layerFor(tx, 'icons', 'Iconos');
        if (doc.layer(icons)?.visible === false) tx.layers(tx.pending().layers.map((l) => l.id === icons ? { ...l, visible: true } : l));
      }
      items = specs.map((s) => tx.put({ type: 'image', opacity: 1, alpha: true, ...s, layer: s.icon ? icons : layer, group: shared }));
    });
    app.selection.set(items.map((i) => i.id));
    return items;
  }

  const store = async (file, icon = false) => {
    if (icon && file.size > 8 * 1024 * 1024) throw new Error('El icono supera los 8 MB. Usa un archivo más pequeño.');
    const { blob, width, height } = await prepare(file, { max: icon ? Math.min(1024, maxSide()) : maxSide() });
    const { id } = await assets.put(blob);
    return { asset: id, w: width, h: height, ...(icon ? { icon: true } : {}) };
  };
  const center = () => view.toWorld(view.w / 2, view.h / 2);
  const visible = () => [view.w / view.zoom, view.h / view.zoom];

  /** Inserta una imagen centrada en (x, y) del mundo; sin scale, a tamaño real sin pasar del 80 % de la vista. */
  async function insert(blob, { x, y, scale } = {}) {
    const s = await store(blob), [cx, cy] = center();
    const k = scale ?? fitScale(s.w, s.h, ...visible());
    return add([{ ...s, m: placement(s.w, s.h, x ?? cx, y ?? cy, k, -view.rot) }])[0];
  }

  /** Importa una lista mixta de archivos alrededor de un punto del mundo (por defecto, el centro). */
  async function importFiles(files, { x, y, icons = false } = {}) {
    const drawing = doc.meta.id;
    const list = [...files], images = [], [cx, cy] = [x ?? center()[0], y ?? center()[1]];
    const done = list.length ? ui.toast(list.length > 1 ? `Importando ${list.length} archivos…` : 'Importando…', { ms: 120000 }) : null;
    const others = [];
    try {
      for (const file of list) {
        try {
          const kind = await kindOfFile(file);
          if (icons && !['svg', 'ico', 'png', 'webp', 'jpg', 'avif', 'gif'].includes(kind)) throw new Error('Elige un icono SVG, ICO, PNG, WebP, JPG, AVIF o GIF');
          if (kind === 'pdf' || kind === 'masmelo') others.push([kind, file]); else images.push(await store(file, icons || kind === 'ico'));
        } catch (err) { fail(err, file.name); }
      }
    } finally { done?.(); }
    if (doc.meta.id !== drawing) return [];
    const [vw, vh] = visible(), cols = Math.ceil(Math.sqrt(images.length)) || 1;
    const cell = Math.min(vw, vh) / cols;
    const side = Math.min(ICON_SIZE / view.zoom, cell * 0.8);
    const scales = images.map((s) => s.icon ? side / Math.max(s.w, s.h) : fitScale(s.w, s.h, vw / cols, vh / cols));
    const spots = arrange(images.map((s, i) => ({ w: s.w * scales[i], h: s.h * scales[i] })), Math.min(20 / view.zoom, cell * 0.2));
    const c = Math.cos(-view.rot), n = Math.sin(-view.rot);
    const items = add(images.map((s, i) => {
      const [ox, oy] = spots[i];
      return { ...s, m: placement(s.w, s.h, cx + ox * c - oy * n, cy + ox * n + oy * c, scales[i], -view.rot) };
    }), { label: icons ? 'Añadir iconos' : images.length > 1 ? 'Añadir imágenes' : 'Añadir imagen' });
    for (const [kind, file] of others) {
      const open = kind === 'pdf' ? app.features.pdf?.open : app.features.gallery?.importFile;
      if (!open) { ui.toast(kind === 'pdf' ? 'El módulo de PDF no está disponible' : 'La galería no está disponible', { error: true }); continue; }
      try { await open(file); } catch (err) { fail(err, file.name); }
    }
    return items;
  }

  function pick({ accept, multiple = true, capture } = {}) {
    return new Promise((resolve) => {
      const input = ui.h('input', { type: 'file', multiple, accept, hidden: true });
      if (capture) input.setAttribute('capture', capture);
      const finish = () => { input.remove(); resolve([...input.files]); };
      input.addEventListener('change', finish); input.addEventListener('cancel', finish);
      root.append(input); input.click();
    });
  }
  const pickAndImport = async (options) => { const files = await pick(options); if (files.length) await importFiles(files); };
  const importIcons = (files, at) => importFiles(files, { ...at, icons: true });
  const pickIcons = async () => importIcons(await pick({ accept: ICON_ACCEPT }));

  async function fromClipboard() {
    if (!navigator.clipboard?.read) return ui.toast('Este navegador no deja leer el portapapeles desde el menú. Usa Ctrl+V.', { ms: 5000 });
    try {
      const files = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) files.push(new File([await item.getType(type)], `portapapeles.${EXTENSIONS[type] ?? 'svg'}`, { type }));
      }
      if (files.length) await importFiles(files); else ui.toast('No hay ninguna imagen en el portapapeles');
    } catch { ui.toast('No hay permiso para leer el portapapeles. Usa Ctrl+V.', { error: true, ms: 5000 }); }
  }

  const button = ui.iconButton('import', 'Importar', () => openMenu());
  const openMenu = () => ui.menu(button, [
    { icon: 'folder', label: 'Archivos', run: () => pickAndImport() },
    { icon: 'app-icon', label: 'Iconos de aplicaciones', run: pickIcons },
    { icon: 'image', label: 'Galería de fotos', run: () => pickAndImport({ accept: 'image/*' }) },
    { icon: 'camera', label: 'Cámara', run: () => pickAndImport({ accept: 'image/*', multiple: false, capture: 'environment' }) },
    { icon: 'paste', label: 'Portapapeles', hint: 'Ctrl+V', run: fromClipboard },
    '-',
    { icon: 'file', label: 'Documento PDF', disabled: !app.features.pdf?.open, run: () => pickAndImport({ accept: 'application/pdf,.pdf', multiple: false }) },
    // Sin accept: Android oculta las extensiones que no conoce.
    { icon: 'gallery', label: 'Dibujo de Masmelo', disabled: !app.features.gallery?.importFile, run: () => pickAndImport({ multiple: false }) },
  ]);
  ui.bar('end', button, 50);
  app.commands.register({ id: 'images.import', title: 'Importar', group: 'Archivo', keys: ['ctrl+i'], run: openMenu });

  // Arrastrar y soltar
  let hint = null, leaving = 0;
  const showHint = (on) => {
    if (on && !hint) { hint = ui.h('div.drop-hint', { 'data-ui': '' }, ui.icon('import', 32), 'Suelta para añadir al lienzo'); root.append(hint); }
    if (!on) { hint?.remove(); hint = null; }
  };
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  root.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    if (!root.querySelector('dialog[open]')) showHint(true);
    clearTimeout(leaving); leaving = setTimeout(() => showHint(false), 250);      // dragleave no es fiable entre hijos
  });
  root.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); showHint(false);
    if (root.querySelector('dialog[open]')) return;
    const r = stage.getBoundingClientRect(), [x, y] = view.toWorld(e.clientX - r.left, e.clientY - r.top);
    importFiles([...e.dataTransfer.files], { x, y });
  });

  // Pegar. Lo copiado en Masmelo lo atiende antes features/selection y corta el evento.
  const onPaste = (e) => {
    const data = e.clipboardData;
    if (!root.isConnected) { window.removeEventListener('paste', onPaste); return; }
    if (!data || e.defaultPrevented || app.commands.typing(e.target) || root.querySelector('dialog[open]')) return;
    let files = [...data.files];
    const text = data.getData('text/plain').trim();
    if (!files.length && /^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) files = [new File([text], 'pegado.svg', { type: 'image/svg+xml' })];
    if (!files.length) return;
    e.preventDefault();
    importFiles(files);
  };
  window.addEventListener('paste', onPaste);

  // Acciones sobre la selección
  const chosen = () => app.selection.items().filter((i) => i.type === 'image' && !i.locked);
  const update = (label, fn, opts) => doc.commit(label, (tx) => { for (const it of chosen()) tx.put({ ...it, ...fn(it) }); }, opts);
  const anchor = () => {
    const b = app.kinds.boundsOf(app.selection.items()), r = stage.getBoundingClientRect();
    const [x, y] = b ? view.toScreen(b.x + b.w / 2, b.y + b.h / 2) : [view.w / 2, view.h / 2];
    return { x: r.left + x, y: r.top + y };
  };
  function editOpacity(_, at) {
    const first = chosen()[0];
    if (!first) return;
    ui.popover(at ?? anchor(), ui.h('div.image-opacity', {}, ui.slider({
      label: 'Opacidad', value: first.opacity ?? 1, oninput: (v) => update('Opacidad de imagen', () => ({ opacity: v }), { merge: 'image-opacity' }),
    })));
  }
  async function crop() {
    const id = chosen()[0]?.id, it = doc.get(id);
    if (!it) return;
    await assets.ready([it.asset]);
    const bitmap = assets.bitmap(it.asset);
    if (!bitmap) throw new Error('La imagen todavía no está disponible');
    const r = await askCrop(ui, bitmap), now = doc.get(id);
    if (!r || !now) return;
    const ctx = canvasOf(r.w, r.h);
    ctx.drawImage(bitmap, -r.x, -r.y);
    const source = await assets.blob(it.asset);
    const { id: asset } = await assets.put(await encode(ctx.canvas, { jpeg: source?.type === 'image/jpeg' }));
    const kx = now.w / bitmap.width, ky = now.h / bitmap.height;
    doc.commit('Recortar imagen', (tx) => tx.put({ ...now, asset, ...cropPatch(now, { x: r.x * kx, y: r.y * ky, w: r.w * kx, h: r.h * ky }) }));
  }
  async function replace() {
    const id = chosen()[0]?.id, [file] = await pick({ multiple: false });
    if (!file || !doc.get(id)) return;
    const s = await store(file, !!doc.get(id).icon), now = doc.get(id);
    if (now) doc.commit('Reemplazar imagen', (tx) => { const { page, ...rest } = now; tx.put({ ...rest, ...s, m: replaceMatrix(now, s.w, s.h) }); });
  }
  async function saveOriginal() {
    for (const [i, it] of chosen().entries()) {
      const blob = await assets.blob(it.asset);
      if (!blob) throw new Error('La imagen no está guardada en este dispositivo');
      const url = URL.createObjectURL(blob), base = `${doc.meta.name} - imagen ${i + 1}`.replace(/[\\/:*?"<>|]/g, '_');
      ui.h('a', { href: url, download: `${base}.${EXTENSIONS[blob.type] ?? 'png'}` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }
  const safely = (fn) => async () => { try { await fn(); } catch (err) { fail(err); } };
  app.events.on('app:ready', () => {
    const images = (items) => items.length > 0 && items.every((i) => i.type === 'image');
    const single = (items) => items.length === 1 && images(items);
    const actions = [
      { id: 'image-opacity', icon: 'opacity', label: 'Opacidad de la imagen', when: images, run: editOpacity },
      { id: 'image-alpha', icon: 'image', label: 'Fondo transparente o blanco', when: images, run: () => { const on = chosen()[0]?.alpha === false; update('Fondo de imagen', () => ({ alpha: on })); } },
      { id: 'image-crop', icon: 'crop', label: 'Recortar', when: single, run: safely(crop) },
      { id: 'image-replace', icon: 'swap', label: 'Reemplazar imagen', when: single, run: safely(replace) },
      { id: 'image-save', icon: 'export', label: 'Guardar imagen original', when: images, run: safely(saveOriginal) },
    ];
    actions.forEach((a, i) => app.features.selection?.addAction?.({ order: 60 + i, ...a }));
    app.features.settings?.addSection?.({
      id: 'images', order: 60, title: 'Imágenes importadas',
      render: () => ui.h('div.image-setting', {}, ui.h('small.muted', {}, 'Lado máximo en píxeles. Las mayores se reducen para que el lienzo vaya fluido.'),
        ui.segmented('Lado máximo de las imágenes', [[2048, '2048'], [4096, '4096'], [8192, '8192']], maxSide(), (v) => prefs.set('maxImage', v))),
    });
  });

  return { insert, importFiles, importIcons, pickIcons, add, menu: openMenu };
}
