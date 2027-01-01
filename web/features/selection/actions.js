// Operaciones sobre la selección, sus órdenes de teclado y las acciones de la barra.

import { translation, inflate } from '../../core/geom.js';
import { reorder, units, alignDeltas, distributeDeltas } from './arrange.js';
import { pack, clone, createClipboard, markOf } from './clipboard.js';

export function createActions(app, { opts, transformer: tf, selectable, content, expand }) {
  const { doc, kinds, selection, commands, ui, view, prefs, scene, events } = app, { h } = ui;
  const clipboard = createClipboard();
  let pointer = null;                                   // último sitio del ratón sobre el lienzo
  events.on('input:hover', (ev) => { pointer = ev.pointerType === 'mouse' ? [ev.x, ev.y] : null; });
  app.stage.addEventListener('pointerleave', () => { pointer = null; });

  const some = () => selection.size > 0;
  /** En orden de pintado, de abajo arriba. */
  const ordered = (items) => {
    const at = new Map(doc.layers.map((l, i) => [l.id, i]));
    return [...items].sort((a, b) => at.get(a.layer) - at.get(b.layer) || a.z - b.z);
  };
  const edit = (label, fn, options) => {
    const items = ordered(tf.targets());
    if (items.length) doc.commit(label, (tx) => { for (const it of items) { const next = fn(it); if (next && next !== it) tx.put(next); } }, options);
  };
  /** Cambia propiedades solo en los elementos que ya las tienen. */
  const restyle = (label, patch, merge) => edit(label, (it) => {
    const mine = Object.entries(patch).filter(([k, v]) => k in it && it[k] !== v);
    return mine.length ? { ...it, ...Object.fromEntries(mine) } : it;
  }, { merge });

  // --- Operaciones -----------------------------------------------------------------------------

  const all = () => { const out = []; for (const l of doc.layers) for (const it of doc.list(l.id)) if (selectable(it)) out.push(it); return out; };
  const selectAll = () => selection.set(expand(all().map((it) => it.id)));
  function add(label, items, offset) {
    const fresh = clone(items, (it) => { const l = doc.layer(it.layer); return l && l.visible && !l.locked ? l.id : doc.activeLayer.id; })
      .map((it) => (offset[0] || offset[1] ? kinds.transform(it, translation(...offset), { size: true }) : it));
    doc.commit(label, (tx) => fresh.forEach((it) => tx.put(it)));
    selection.set(fresh.filter(content).map((it) => it.id));
    return fresh;
  }
  function duplicate() {
    if (!some()) return;
    const d = 18 / view.zoom, c = Math.cos(-view.rot), s = Math.sin(-view.rot);
    return tf.keepAngle(() => add('Duplicar', ordered(selection.items()), [d * c - d * s, d * s + d * c]));
  }
  const remove = (label = 'Eliminar') => { const ids = tf.targets().map((it) => it.id); if (ids.length) doc.commit(label, (tx) => ids.forEach(tx.del)); };

  function copy({ quiet = false } = {}) {
    const items = ordered(selection.items());
    if (!items.length) return false;
    const data = pack(items, kinds.boundsOf(items));
    if (!clipboard.set(data) && !quiet) ui.toast('Copiado. Es demasiado grande para pegarlo en otra pestaña.');
    clipboard.toSystem(data.id, () => toPng(items, data.rect));
    return true;
  }
  /** PNG con fondo transparente al doble de tamaño, con un límite de 4096 px. */
  function toPng(items, bounds) {
    const rect = inflate(bounds, 2), scale = Math.min(Math.max(2, view.zoom), 4096 / Math.max(rect.w, rect.h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(rect.w * scale)); canvas.height = Math.max(1, Math.ceil(rect.h * scale));
    scene.renderTo(canvas.getContext('2d'), { rect, scale, background: false, only: new Set(items.map((it) => it.id)) });
    return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('sin imagen'))), 'image/png'));
  }
  const cut = () => { if (tf.targets().length && copy()) remove('Cortar'); };
  function paste(at = pointer) {
    const data = clipboard.get();
    if (!data) { ui.toast('No hay nada copiado en Masmelo'); return false; }
    const r = data.rect, [x, y] = at ?? view.toWorld(view.w / 2, view.h / 2);
    add('Pegar', data.items.filter((it) => kinds.has(it.type)), [x - r.x - r.w / 2, y - r.y - r.h / 2]);
    return true;
  }
  const onPaste = (e) => {
    if (!app.root.isConnected) { window.removeEventListener('paste', onPaste, true); return; }
    if (commands.typing(e.target) || app.root.querySelector('dialog[open]')) return;
    const data = e.clipboardData, mark = markOf(data);
    // Sin marca, lo que haya en el sistema es de fuera: lo atiende otro módulo.
    if (!mark && (data?.files.length || data?.getData('text/plain') || data?.getData('text/html'))) return;
    const ours = clipboard.get();
    if (!ours || (mark && mark !== ours.id)) return;           // copiado en otro dispositivo: queda la imagen
    e.preventDefault(); e.stopImmediatePropagation();
    paste();
  };
  window.addEventListener('paste', onPaste, true);

  const grouped = (items) => items.length > 1 && items[0].group && items.every((it) => it.group === items[0].group);
  function group() {
    if (tf.targets().length < 2) return;
    const id = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    edit('Agrupar', (it) => ({ ...it, group: id }));
  }
  const ungroup = () => edit('Desagrupar', (it) => (it.group ? { ...it, group: null } : it));
  const lock = (on) => doc.commit(on ? 'Bloquear' : 'Desbloquear', (tx) => { for (const it of selection.items()) if (!!it.locked !== on) tx.put({ ...it, locked: on }); });

  function order(dir) {
    const names = { front: 'Traer al frente', back: 'Enviar al fondo', forward: 'Subir', backward: 'Bajar' };
    const picked = new Set(tf.targets().map((it) => it.id)), layers = new Set(tf.targets().map((it) => it.layer));
    const touches = (a, b) => kinds.intersects(a, kinds.bounds(b));
    doc.commit(names[dir], (tx) => { for (const id of layers) for (const [item, z] of reorder(doc.list(id), picked, dir, touches)) tx.put({ ...doc.get(item), z }); });
  }
  function shift(label, mode) {
    const list = units(tf.targets(), kinds.boundsOf), rects = list.map((u) => u.rect);
    const ref = list.length > 1 ? kinds.boundsOf(tf.targets()) : doc.settings.artboard;
    if (!list.length || !ref) return;
    const deltas = mode === 'x' || mode === 'y' ? distributeDeltas(rects, mode) : alignDeltas(rects, ref, mode);
    doc.commit(label, (tx) => list.forEach((u, i) => { if (deltas[i][0] || deltas[i][1]) for (const it of u.items) tx.put(kinds.transform(it, translation(...deltas[i]), { size: true })); }));
  }
  function similar(key) {
    const base = selection.items(), values = new Set(base.map((it) => it[key]).filter((v) => v != null));
    selection.set(expand([...selection.ids, ...all().filter((it) => values.has(it[key])).map((it) => it.id)]));
  }
  const toLayer = (id) => edit('Mover a la capa', (it) => (it.layer === id ? it : { ...it, layer: id, z: null }));

  // --- Tarjetas --------------------------------------------------------------------------------

  /** Si la barra va encima de la selección, la tarjeta se abre hacia arriba para dejar ver el resultado. */
  const lift = (anchor, pop) => {
    const a = anchor.getBoundingClientRect?.(), up = a && a.top - pop.el.offsetHeight - 12;
    if (up >= 8 && anchor.closest?.('.sel-bar')?.dataset.side === 'top') pop.el.style.top = `${up}px`;
    return pop;
  };
  const card = (anchor, content, options) => lift(anchor, ui.popover(anchor, content, options));
  const menu = (anchor, items) => lift(anchor, ui.menu(anchor, items));
  const common = (key) => { const v = [...new Set(tf.targets().filter((it) => key in it).map((it) => it[key]))]; return { value: v[0], mixed: v.length > 1, any: v.length > 0 }; };
  function colorCard(anchor) {
    const { value } = common('color'), alpha = common('opacity').value;
    let faded = false;                                // la opacidad solo se toca si se mueve su control
    const set = (color, opacity) => { faded ||= opacity != null && Math.abs(opacity - alpha) > 0.004; restyle('Color', faded ? { color, opacity } : { color }, 'sel-color'); };
    if (app.features.color?.open) return app.features.color.open(anchor, { value, opacity: alpha, onInput: set, onChange: set });
    const colors = [...new Set(app.style.slots.map((s) => s.color))];
    return card(anchor, h('div.sel-card', {}, h('input', { type: 'color', value, 'aria-label': 'Color', oninput: (e) => set(e.target.value) }),
      h('div.sel-swatches', {}, colors.map((c) => h('button', { type: 'button', title: c, 'aria-label': c, style: { background: c }, onclick: () => set(c) })))));
  }
  const brushes = () => app.brushes.list().filter((b) => !b.mask);
  const brushMenu = (anchor) => menu(anchor, brushes().map((b) => ({
    icon: b.icon ?? 'sel-brush', label: b.name, checked: common('brush').value === b.id && !common('brush').mixed,
    run: () => edit('Cambiar pincel', (it) => (it.type === 'stroke' && !app.brushes.get(it.brush)?.mask ? { ...it, brush: b.id } : it)),
  })));
  function adjustCard(anchor) {
    const size = common('size'), opacity = common('opacity'), smoothing = common('smoothing'), rows = [];
    const px = (v) => app.features.measure?.format?.(v) ?? `${Math.round(v * 10) / 10}`.replace('.', ',');
    const top = Math.max(200, size.value * 2 || 0), curve = (v) => Math.cbrt(v / top), back = (t) => Math.max(0.1, Math.round(t ** 3 * top * 10) / 10);
    if (size.any) rows.push(ui.slider({ label: 'Tamaño', min: 0, max: 1, step: 0.001, value: curve(size.value), format: (t) => px(back(t)), parse: (t) => curve(app.features.measure?.parse?.(t) || parseFloat(t)), oninput: (t) => restyle('Tamaño', { size: back(t) }, 'sel-size') }));
    if (opacity.any) rows.push(ui.slider({ label: 'Opacidad', min: 0.01, value: opacity.value, oninput: (v) => restyle('Opacidad', { opacity: v }, 'sel-opacity') }));
    if (smoothing.any) rows.push(ui.slider({ label: 'Suavizado', value: smoothing.value, oninput: (v) => restyle('Suavizado', { smoothing: v }, 'sel-smoothing') }));
    return card(anchor, h('div.sel-card', {}, rows));
  }
  function sizeCard(anchor) {
    const m = app.features.measure, text = (k, v) => (k === 'angle' ? `${Math.round(v * 100) / 100}°` : m?.format?.(v) ?? `${Math.round(v * 100) / 100}`).replace('.', ',');
    const read = (k, t) => { const n = parseFloat(t.replace(',', '.')); if (k === 'angle') return n; const v = m?.parse?.(t); return Number.isFinite(v) ? v : n; };
    const fields = {};
    const refresh = () => { const v = tf.values(); if (v) for (const k of Object.keys(fields)) if (document.activeElement !== fields[k]) fields[k].value = text(k, v[k]); };
    const field = (k, label, name) => {
      fields[k] = h('input.field', {
        'aria-label': name, inputMode: 'text', autocomplete: 'off', onfocus: (e) => e.target.select(),
        onchange: (e) => { const v = read(k, e.target.value); if (Number.isFinite(v)) tf.setValue(k, v); e.target.blur(); refresh(); },
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
      });
      return h('label', {}, h('span', {}, label), fields[k]);
    };
    const off = events.on('doc:change', () => requestAnimationFrame(refresh));
    const body = h('div.sel-card', {},
      h('h3', {}, 'Al cambiar el tamaño'),
      ui.segmented('Al cambiar el tamaño', [['scale', 'Escalar'], ['stretch', 'Estirar'], ['locked', 'Bloqueado']], opts.mode(), (v) => { prefs.set('select.mode', v); note.textContent = NOTES[v]; scene.touchOverlay(); }),
      ui.toggleRow('Mantener proporción', opts.proportional(), (v) => prefs.set('select.proportional', v)),
      h('div.sel-grid', {}, field('x', 'X', 'Posición horizontal'), field('y', 'Y', 'Posición vertical'), field('w', 'An', 'Anchura'), field('h', 'Al', 'Altura'), field('angle', 'Áng', 'Ángulo')));
    const note = h('small.muted', {}, NOTES[opts.mode()]);
    body.children[1].after(note);
    refresh();
    return card(anchor, body, { onClose: off });
  }
  const NOTES = { scale: 'El grosor del trazo cambia con el tamaño.', stretch: 'El trazo conserva su grosor.', locked: 'Solo se puede mover y girar.' };
  function arrangeCard(anchor) {
    const b = (icon, label, run, disabled) => ui.iconButton(icon, label, run, { disabled });
    const n = units(tf.targets(), kinds.boundsOf).length, no = n < 2 && !doc.settings.artboard;
    return card(anchor, h('div.sel-card', {},
      h('h3', {}, 'Orden'), h('div.sel-row', {}, b('sel-front', 'Traer al frente', () => order('front')), b('sel-raise', 'Subir', () => order('forward')), b('sel-lower', 'Bajar', () => order('backward')), b('sel-back', 'Enviar al fondo', () => order('back'))),
      h('h3', {}, n < 2 && !no ? 'Alinear con la mesa' : 'Alinear'),
      h('div.sel-row', {}, [['sel-left', 'left', 'Alinear a la izquierda'], ['sel-center', 'center', 'Centrar en horizontal'], ['sel-right', 'right', 'Alinear a la derecha']].map(([i, m, t]) => b(i, t, () => shift(t, m), no))),
      h('div.sel-row', {}, [['sel-top', 'top', 'Alinear arriba'], ['sel-middle', 'middle', 'Centrar en vertical'], ['sel-bottom', 'bottom', 'Alinear abajo']].map(([i, m, t]) => b(i, t, () => shift(t, m), no))),
      h('h3', {}, 'Repartir'), h('div.sel-row', {}, b('sel-dist-h', 'Repartir en horizontal', () => shift('Repartir en horizontal', 'x'), n < 3), b('sel-dist-v', 'Repartir en vertical', () => shift('Repartir en vertical', 'y'), n < 3))));
  }
  const layerMenu = (anchor) => menu(anchor, [...doc.layers].reverse().map((l) => ({
    icon: 'layers', label: l.name, checked: tf.targets().every((it) => it.layer === l.id), disabled: l.locked, run: () => toLayer(l.id),
  })));
  const similarMenu = (anchor) => menu(anchor, [
    { icon: 'dot', label: 'Mismo color', disabled: !common('color').any, run: () => similar('color') },
    { icon: 'sel-brush', label: 'Mismo pincel', disabled: !common('brush').any, run: () => similar('brush') },
    { icon: 'layers', label: 'Misma capa', run: () => similar('layer') },
    { icon: 'objects', label: 'Mismo tipo', run: () => similar('type') },
  ]);

  // --- Registro de acciones --------------------------------------------------------------------

  const map = new Map();
  /** { id, icon, label, when(items), run(items, anchor), order, more: siempre en el menú } */
  function addAction(action) {
    map.set(action.id, { order: 60, seg: action.order < 60 ? 'edit' : 'extra', ...action });
    events.emit('actions:selection');
    return () => { if (map.delete(action.id)) events.emit('actions:selection'); };
  }
  const free = (items) => items.some(tf.editable), strokes = (items) => items.some((it) => it.type === 'stroke' && tf.editable(it));
  const has = (key) => (items) => items.some((it) => key in it && tf.editable(it));
  const swatch = (items) => {
    const c = [...new Set(items.filter((it) => it.color).map((it) => it.color))];
    return h('span.sel-swatch', { class: c.length > 1 ? 'mixed' : '', style: { background: c[0], '--a': c[0], '--b': c[1] ?? c[0] } });
  };
  for (const a of [
    { id: 'color', icon: 'dot', label: 'Color', order: 10, seg: 'style', when: has('color'), run: (_, b) => colorCard(b), render: swatch, sign: (items) => [...new Set(items.map((it) => it.color))].slice(0, 2).join('/') },
    { id: 'brush', icon: 'sel-brush', label: 'Cambiar pincel', order: 12, seg: 'style', when: (i) => strokes(i) && brushes().length > 0, run: (_, b) => brushMenu(b) },
    { id: 'adjust', icon: 'sel-sliders', label: 'Tamaño, opacidad y suavizado', order: 14, seg: 'style', when: (i) => has('size')(i) || has('opacity')(i), run: (_, b) => adjustCard(b) },
    { id: 'duplicate', icon: 'sel-duplicate', label: 'Duplicar', hint: 'Ctrl+D', order: 20, seg: 'edit', run: duplicate },
    { id: 'size', icon: 'sel-size', label: 'Medidas y modo de escala', order: 24, seg: 'edit', when: free, run: (_, b) => sizeCard(b) },
    { id: 'group', icon: 'sel-group', label: 'Agrupar', hint: 'Ctrl+G', order: 30, seg: 'edit', when: (i) => i.filter(tf.editable).length > 1 && !grouped(i), run: group },
    { id: 'ungroup', icon: 'sel-ungroup', label: 'Desagrupar', hint: 'Ctrl+Mayús+G', order: 31, seg: 'edit', when: (i) => i.some((it) => it.group && tf.editable(it)), run: ungroup },
    { id: 'arrange', icon: 'sel-arrange', label: 'Ordenar y alinear', order: 34, seg: 'edit', when: free, run: (_, b) => arrangeCard(b) },
    { id: 'flip-h', icon: 'sel-flip-h', label: 'Voltear en horizontal', order: 40, seg: 'edit', when: free, run: () => tf.flip('h') },
    { id: 'flip-v', icon: 'sel-flip-v', label: 'Voltear en vertical', order: 41, seg: 'edit', when: free, run: () => tf.flip('v') },
    { id: 'lock', icon: 'lock', label: 'Bloquear', order: 50, seg: 'edit', when: (i) => i.some((it) => !it.locked), run: () => lock(true) },
    { id: 'unlock', icon: 'unlock', label: 'Desbloquear', order: 51, seg: 'edit', when: (i) => i.some((it) => it.locked), run: () => lock(false) },
    { id: 'layer', icon: 'sel-layer', label: 'Mover a otra capa', order: 60, seg: 'extra', when: (i) => free(i) && doc.layers.length > 1, run: (_, b) => layerMenu(b) },
    { id: 'similar', icon: 'sel-similar', label: 'Seleccionar parecidos', order: 90, more: true, run: (_, b) => similarMenu(b) },
    { id: 'copy', icon: 'copy', label: 'Copiar', hint: 'Ctrl+C', order: 92, more: true, run: () => { if (copy()) ui.toast('Copiado', { ms: 1400 }); } },
    { id: 'cut', icon: 'sel-cut', label: 'Cortar', hint: 'Ctrl+X', order: 93, more: true, when: free, run: cut },
    { id: 'paste', icon: 'sel-paste', label: 'Pegar', hint: 'Ctrl+V', order: 94, more: true, when: () => !!clipboard.get(), run: () => paste(null) },
    { id: 'delete', icon: 'trash', label: 'Eliminar', order: 99, pin: true, danger: true, when: free, run: () => remove() },
  ]) addAction(a);

  // --- Órdenes ---------------------------------------------------------------------------------

  const nudge = (dx, dy, k) => {
    const c = Math.cos(-view.rot), s = Math.sin(-view.rot), step = k / Math.max(1, view.zoom);
    tf.apply(translation((dx * c - dy * s) * step, (dx * s + dy * c) * step), { label: 'Mover', size: true, merge: 'sel-nudge' });
  };
  const cmd = (id, title, keys, run, when = some) => commands.register({ id: `selection.${id}`, title, group: 'Selección', keys, when: () => app.root.isConnected && !app.input.busy && when(), run });
  const always = () => true;
  commands.register({ id: 'selection.tool', title: 'Herramienta Selección', group: 'Selección', keys: ['v'], when: () => app.root.isConnected, run: () => app.tools.activate('select') });
  cmd('all', 'Seleccionar todo', ['ctrl+a'], selectAll, always);
  cmd('clear', 'Quitar la selección', ['escape'], selection.clear);
  cmd('duplicate', 'Duplicar', ['ctrl+d'], duplicate);
  cmd('copy', 'Copiar', ['ctrl+c'], copy);
  cmd('cut', 'Cortar', ['ctrl+x'], cut);
  // Ctrl+V llega por el evento 'paste' del navegador: así también se pegan imágenes de fuera.
  cmd('paste', 'Pegar lo copiado en Masmelo', [], () => paste(), always);
  cmd('delete', 'Eliminar', ['delete', 'backspace'], () => remove());
  cmd('group', 'Agrupar', ['ctrl+g'], group);
  cmd('ungroup', 'Desagrupar', ['ctrl+shift+g'], ungroup);
  cmd('forward', 'Subir', ['ctrl+]'], () => order('forward'));
  cmd('backward', 'Bajar', ['ctrl+['], () => order('backward'));
  cmd('front', 'Traer al frente', ['ctrl+shift+]', 'ctrl+shift+}'], () => order('front'));
  cmd('back', 'Enviar al fondo', ['ctrl+shift+[', 'ctrl+shift+{'], () => order('back'));
  cmd('flip-h', 'Voltear en horizontal', ['shift+h'], () => tf.flip('h'));
  cmd('flip-v', 'Voltear en vertical', ['shift+v'], () => tf.flip('v'));
  for (const [key, name, dx, dy] of [['arrowleft', 'a la izquierda', -1, 0], ['arrowright', 'a la derecha', 1, 0], ['arrowup', 'arriba', 0, -1], ['arrowdown', 'abajo', 0, 1]]) {
    cmd(`nudge-${key.slice(5)}`, `Mover ${name}`, [key], () => nudge(dx, dy, 1));
    cmd(`nudge-${key.slice(5)}-10`, `Mover ${name} ×10`, [`shift+${key}`], () => nudge(dx, dy, 10));
  }

  return {
    addAction, list: () => [...map.values()].sort((a, b) => a.order - b.order),
    selectAll, duplicate, remove: () => remove(), copy, cut, paste, group, ungroup, lock, order, similar, align: (m) => shift('Alinear', m), restyle, toLayer, cards: { sizeCard, arrangeCard, adjustCard, colorCard },
  };
}
