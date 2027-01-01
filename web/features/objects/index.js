// Objetos: paquetes de dibujos reutilizables, incluidos y propios.

import { newId, debounce } from '../../core/util.js';
import { remapConnector } from '../../core/doc.js';
import { BUILTIN } from './packs/index.js';
import { definePack, settingsFor, planScale, capture, placement, restyle, mapStroke, packsOf, reorder } from './model.js';
import { createStore } from './store.js';
import { createSync } from './sync.js';
import { createThumbs } from './thumbs.js';
import { createPanel } from './panel.js';
import { createConnectors } from './connectors.js';
import { createAnchors } from './anchors.js';
import { installDrawing } from './drawing.js';

const RECENT = 12;

export function install(app) {
  const { doc, kinds, view, prefs, ui, selection, commands, events, style } = app;
  ui.registerIcon('obj-star', '<path d="M12 4l2.400 5.100 5.600.7-4.100 3.900 1.100 5.500L12 16.500 7 19.200l1.100-5.500L4 9.800l5.600-.7z"/>');
  ui.registerIcon('obj-star-on', '<path fill="currentColor" d="M12 4l2.400 5.100 5.600.7-4.100 3.900 1.100 5.500L12 16.500 7 19.200l1.100-5.500L4 9.800l5.600-.7z"/>');
  ui.registerIcon('obj-add', '<path d="M4.500 9V6.500a2 2 0 012-2H9M15 4.500h2.500a2 2 0 012 2V9M9 19.500H6.500a2 2 0 01-2-2V15M17 14v6M14 17h6M9 12h3.500M12 9v3"/>');

  let warned = false;
  const store = createStore({
    onError: () => { if (!warned) { warned = true; ui.toast('Tus objetos no se están guardando en este dispositivo', { error: true, ms: 6000 }); } },
  });
  const builtin = BUILTIN.map(definePack);
  const geometry = createConnectors(builtin.find((p) => p.id === 'flechas'));
  const ports = createAnchors(app, geometry);
  const thumbs = createThumbs(app);
  const listeners = new Set();
  let sync = null, lastBrush = null;

  // --- Consulta ---
  const packs = () => [...store.list(), ...builtin];
  const pack = (id) => store.get(id) ?? builtin.find((p) => p.id === id) ?? null;
  function find(objectId) {
    for (const p of packs()) { const object = p.objects.find((o) => o.id === objectId); if (object) return { pack: p, object }; }
    return null;
  }
  const settings = (p) => settingsFor(p, prefs.get('objects:settings', {})[p.id]);
  const setSettings = (p, patch) => { const all = prefs.get('objects:settings', {}); prefs.set('objects:settings', { ...all, [p.id]: { ...all[p.id], ...patch } }); };
  /** Ajustes con la escala de plano ya resuelta. */
  const resolved = (p) => { const s = settings(p); return { ...s, scale: planScale(s.scale, doc.settings.units) }; };

  // Último pincel de dibujo: insertar con Selección o una máscara activas usa el anterior.
  const draws = (s) => s?.tool === 'brush' && s.brush && !s.brush.startsWith('mask');
  const noteBrush = (s) => { if (draws(s)) lastBrush = s; };
  lastBrush = style.slots.find(draws) ?? null;
  noteBrush(style.get());
  events.on('style:change', noteBrush);

  // --- Insertar ---
  const openLayer = (l) => !!l && !l.locked && l.visible;
  function place(tx, item) {
    if (!doc.settings.autoLayers && !openLayer(doc.activeLayer)) {
      const free = [...doc.layers].reverse().find(openLayer);
      if (free) return tx.put({ ...item, layer: free.id });
    }
    if (item.type === 'stroke' && app.features.ink?.place) return app.features.ink.place(tx, item);
    const brush = item.type === 'stroke' ? app.brushes.get(item.brush) : null;
    const layer = brush ? doc.layerFor(tx, brush.family, brush.familyName) : doc.activeLayer.id;
    return tx.put({ ...item, layer });
  }
  /** Inserta un objeto centrado en at = [x, y] del mundo (por defecto, el centro de la vista). Devuelve los ids. */
  function insert(objectId, at = view.toWorld(view.w / 2, view.h / 2), from, to) {
    const hit = find(objectId);
    if (!hit) return [];
    const { pack: p, object } = hit, s = resolved(p), m = placement(object, p, s, view, at), group = newId();
    const span = Math.max(object.box.w, object.box.h) * Math.hypot(m[0], m[1]);
    const local = new Map();
    const items = object.items.filter((it, i) => {
      if (it.type !== 'stroke' && !kinds.has(it.type)) return false;
      local.set(String(i), newId());
      return true;
    });
    const thickest = Math.max(...items.map((it) => (it.type === 'stroke' && it.brush !== 'fill' ? it.size : 0)));
    if (!items.length) { ui.toast('Este objeto necesita un módulo que no está disponible', { error: true }); return []; }
    const ids = [...local.values()];
    const placed = items.map((it, i) => {
      const moved = restyle(kinds.has(it.type) ? kinds.transform(it, m, { size: true }) : mapStroke(it, m), s, lastBrush, span, thickest ? it.size / thickest : 1);
      if (s.type || s.size) delete moved.unit;       // como recién trazado: ink pone el detalle del zoom actual
      const made = moved.type === 'stroke' ? app.features.ink?.make?.(moved) ?? moved : moved;
      return { ...remapConnector(made, local), id: ids[i], group, figure: made.figure ?? objectId, locked: false };
    });
    const result = geometry.prepare(placed, objectId, Math.hypot(m[0], m[1]), from, to);
    doc.commit(`Insertar «${object.name}»`, (tx) => {
      for (const it of result) place(tx, it);
    });
    if (panel.open) panel.toggle(false);
    app.tools.activate('edit');
    selection.set(ids);
    const hiddenIn = ids.map((id) => doc.layer(doc.get(id)?.layer)).find((l) => l && !l.visible);
    if (hiddenIn) ui.toast(`La capa «${hiddenIn.name}» está oculta`);
    prefs.set('objects:recent', [objectId, ...prefs.get('objects:recent', []).filter((id) => id !== objectId)].slice(0, RECENT));
    return ids;
  }
  const connect = (id, from, to) => insert(id, [from.x, from.y], from, to);

  // --- Paquetes propios ---
  const editPack = (id, fn) => { const p = store.get(id); return p ? store.put({ ...p, ...fn(p) }) : null; };
  const editObject = (packId, objectId, patch) =>
    editPack(packId, (p) => ({ objects: p.objects.map((o) => (o.id === objectId ? { ...o, ...patch, updatedAt: Date.now() } : o)) }));
  const library = {
    create: (name, description = '') => store.put({ id: newId(), name: name.trim() || 'Mi paquete', description, createdAt: Date.now(), objects: [] }),
    editPack, editObject,
    removePack: (id) => store.remove(id),
    removeObject: (packId, id) => editPack(packId, (p) => ({ objects: p.objects.filter((o) => o.id !== id) })),
    addObject: (packId, object) => editPack(packId, (p) => ({ objects: [...p.objects, object] })),
    moveObject: (packId, id, beforeId) => editPack(packId, (p) => ({ objects: reorder(p.objects, id, beforeId) })),
  };
  /** Elementos elegidos, de abajo arriba. */
  const selected = () => doc.layers.flatMap((l) => doc.list(l.id).filter((it) => selection.has(it.id)));
  function addSelection(packId) {
    const items = selected(), p = store.get(packId);
    if (!items.length || !p) return null;
    const object = capture(items, { kinds, name: `Objeto ${p.objects.length + 1}` });
    library.addObject(packId, object);
    return object;
  }
  function replaceObject(packId, objectId) {
    const items = selected();
    if (!items.length) return false;
    const { box, items: next } = capture(items, { kinds });
    return !!editObject(packId, objectId, { box, items: next });
  }

  const favs = () => ({ objects: [], packs: [], ...prefs.get('objects:fav', {}) });
  const core = {
    app, store, thumbs, library, packs, pack, find, settings, setSettings, resolved, insert, selected, addSelection, replaceObject, favs,
    brush: () => lastBrush,
    toggleFav(kind, id) { const f = favs(); prefs.set('objects:fav', { ...f, [kind]: f[kind].includes(id) ? f[kind].filter((x) => x !== id) : [...f[kind], id] }); },
  };
  const { panel, refresh, chooseAndAdd } = createPanel(core);
  installDrawing(app, { ...ports, connect, panel, brush: core.brush });
  const redraw = debounce(refresh, 30);
  store.onChange((change) => { redraw(); for (const fn of [...listeners]) fn(change); });
  events.on('prefs:change', ({ key }) => { if (key === '*' || /^objects:(fav|recent|cols)$/.test(key)) redraw(); });

  const button = ui.iconButton('objects', 'Objetos (O)', () => panel.toggle(), { 'aria-pressed': String(panel.open) });
  ui.bar('end', button, 30);
  events.on('panel:toggle', ({ id, open }) => { if (id === 'objects') button.setAttribute('aria-pressed', String(open)); });
  commands.register({ id: 'objects.toggle', title: 'Mostrar u ocultar Objetos', group: 'Paneles', keys: ['o'], run: () => panel.toggle() });
  commands.register({ id: 'objects.add', title: 'Guardar la selección como objeto', group: 'Objetos', when: () => selection.size > 0, run: () => chooseAndAdd() });
  events.on('app:ready', () => app.features.selection?.addAction?.({
    id: 'objects', icon: 'obj-add', label: 'Guardar como objeto', order: 70, when: (items) => items.length > 0, run: () => chooseAndAdd(),
  }));

  return {
    panel, insert, addSelection, connect, ...ports, endpoints: geometry.endpoints, moveEnd: geometry.moveEnd,
    /** Añade un paquete fijo: { id, name, description, size, ref, objects: [[nombre, 'etiquetas', ...trazados]] | [{ name, tags, items }] }. */
    addPack(def) {
      const p = definePack(def), i = builtin.findIndex((b) => b.id === p.id);
      if (i >= 0) builtin[i] = p; else builtin.push(p);
      redraw();
    },
    /** Paquetes propios, con las lápidas de los borrados. */
    export: () => ({ v: 1, packs: store.all() }),
    import: (json) => store.adopt(packsOf(json), 'import'),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Conecta el almacén remoto. Resuelve al acabar la primera vuelta. */
    async syncWith(remote) { await store.ready; sync?.stop(); sync = remote ? createSync(store, remote) : null; return sync ? { ok: await sync.sync(), ...sync } : null; },
    /** ready: biblioteca local leída. saved(): todo escrito. */
    ready: store.ready, saved: store.saved,
  };
}
