// Panel de capas: orden, visibilidad, bloqueo, opacidad y operaciones sobre capas enteras.

import { newLayer } from '../../core/doc.js';
import { newId } from '../../core/util.js';
import { moveLayer, insertAbove, nextName, copyName, cloneItems, mergeDown, moveItems, dropIndex } from './model.js';
import { createThumbs } from './thumbs.js';

const DOUBLE_MS = 280, HOLD_MS = 280, SLOP = 6, FADED = 0.16;

export function install(app) {
  const { ui, doc, events, scene, selection, commands, kinds } = app;
  const { h, icon } = ui;
  ui.registerIcon('merge-down', '<path d="M12 4v9M8.500 9.500L12 13l3.500-3.500"/><path d="M4.500 14.500L12 19l7.500-4.500"/>');
  ui.registerIcon('opacity', '<circle cx="12" cy="12" r="7.500"/><path d="M12 4.500v15M14.500 8.500h3.500M14.500 12h5M14.500 15.500h3.500"/>');
  ui.registerIcon('to-layer', '<path d="M12 11l8 4-8 4-8-4z"/><path d="M12 3.500v6M9.500 7L12 9.500 14.500 7"/>');
  ui.registerIcon('focus', '<circle cx="12" cy="12" r="3"/><path d="M4.500 9V6.500a2 2 0 012-2H9M15 4.500h2.500a2 2 0 012 2V9M19.500 15v2.500a2 2 0 01-2 2H15M9 19.500H6.500a2 2 0 01-2-2V15"/>');
  ui.registerIcon('clear', '<path d="M8.500 19.500l-4-4a1.700 1.700 0 010-2.400l8-8a1.700 1.700 0 012.400 0l4 4a1.700 1.700 0 010 2.400l-8 8zM8.500 9l6.500 6.500M8.500 19.500h11"/>');

  let panel = null, focused = null, solo = null, history = 0;
  const rows = new Map();
  const topDown = () => [...doc.layers].reverse();
  const isMask = (it) => kinds.composite(it) === 'destination-out';
  const plural = (n) => `${n} elemento${n === 1 ? '' : 's'}`;

  // --- operaciones ---------------------------------------------------------
  const patch = (id, change, label, opts) =>
    doc.commit(label, (tx) => tx.layers(doc.layers.map((l) => (l.id === id ? { ...l, ...change } : l))), opts);

  /** Aviso con «Deshacer» que desaparece en cuanto el historial avanza. */
  function undoToast(text) {
    const at = history;
    const remove = ui.toast(text, { action: 'Deshacer', ms: 6000, run: () => { off(); if (history === at) doc.undo(); } });
    const off = events.on('history:change', () => { off(); remove(); });
  }
  function setAuto(on) {
    if (doc.settings.autoLayers === on) return;
    doc.commit(on ? 'Orden automático' : 'Orden manual', (tx) => tx.settings({ autoLayers: on }));
  }
  /** Tocar el orden a mano pasa a modo manual dentro del mismo paso de deshacer. */
  function byHand(label, fn) {
    const was = doc.settings.autoLayers;
    const done = doc.commit(label, (tx) => { fn(tx); if (was) tx.settings({ autoLayers: false }); });
    if (done && was) ui.toast('Las capas pasan a orden manual', { action: 'Volver a automático', ms: 5000, run: () => setAuto(true) });
    return done;
  }

  function add() {
    const layer = newLayer({ name: nextName(doc.layers) });
    byHand('Nueva capa', (tx) => tx.layers(insertAbove(doc.layers, doc.activeLayer.id, layer)));
    doc.setActiveLayer(layer.id);
    rows.get(layer.id)?.el.scrollIntoView?.({ block: 'nearest' });
    return layer.id;
  }
  function setVisible(id, visible) {
    if (doc.layer(id)?.visible === visible) return;
    if (!visible) deselect(id);
    patch(id, { visible }, visible ? 'Mostrar capa' : 'Ocultar capa', { undo: false });
  }
  function setLocked(id, locked) {
    if (locked) deselect(id);
    patch(id, { locked }, locked ? 'Bloquear capa' : 'Desbloquear capa', { undo: false });
  }
  const deselect = (id) => { if (selection.size) selection.remove(selection.items().filter((it) => it.layer === id).map((it) => it.id)); };

  /** Deja visible solo una capa; repetirlo devuelve la visibilidad anterior. */
  function toggleSolo(id) {
    const back = solo?.id === id ? solo.before : null;
    solo = back ? null : { id, before: solo?.before ?? new Map(doc.layers.map((l) => [l.id, l.visible])) };
    for (const l of doc.layers) if (!back && l.id !== id) deselect(l.id);
    doc.commit('Aislar capa', (tx) => tx.layers(doc.layers.map((l) => ({ ...l, visible: back ? back.get(l.id) ?? true : l.id === id }))), { undo: false });
  }
  function focus(id) {
    focused = id && doc.layer(id) ? id : null;
    scene.setLayerAlpha(focused ? (l) => (l.id === focused ? 1 : FADED) : null);
    render();
  }

  function selectAll(id) {
    const layer = doc.layer(id);
    if (layer.locked || !layer.visible) return ui.toast(layer.locked ? 'La capa está bloqueada' : 'La capa está oculta');
    selection.set(doc.list(id).filter((it) => !it.locked).map((it) => it.id));
  }
  function duplicate(id) {
    const src = doc.layer(id);
    const copy = { ...src, id: newId(), name: copyName(doc.layers, src.name), auto: null, locked: false };
    const items = cloneItems(doc.list(id), copy.id, newId);
    byHand('Duplicar capa', (tx) => { tx.layers(insertAbove(doc.layers, id, copy)); for (const it of items) tx.put(it); });
    doc.setActiveLayer(copy.id);
    return copy.id;
  }
  async function rename(id) {
    const name = (await ui.prompt('Nombre de la capa', doc.layer(id).name))?.trim();
    if (name && doc.layer(id) && name !== doc.layer(id).name) patch(id, { name }, 'Cambiar nombre de capa');
  }
  async function merge(id) {
    const i = doc.layers.findIndex((l) => l.id === id), upper = doc.layers[i], lower = doc.layers[i - 1];
    if (!lower) return;
    if (upper.locked || lower.locked) return ui.toast('Desbloquea las dos capas para unirlas');
    const plan = mergeDown(upper, lower, doc.list(upper.id), doc.list(lower.id), isMask);
    const notes = [
      plan.masks && `Las máscaras de «${upper.name}» también taparán lo que hay en «${lower.name}».`,
      plan.reveals && 'Una de las dos capas está oculta y volverá a verse.',
      plan.lossy && 'Algunos elementos no admiten opacidad y se verán más intensos.',
    ].filter(Boolean);
    if (notes.length && !await ui.confirm('Unir capas', notes.join(' '), 'Unir')) return;
    doc.commit('Unir capas', (tx) => {
      for (const it of plan.puts) tx.put(it);
      tx.layers(doc.layers.filter((l) => l.id !== upper.id).map((l) => (l.id === lower.id ? plan.layer : l)));
    });
    doc.setActiveLayer(lower.id);
  }
  function clear(id) {
    const items = doc.list(id);
    if (doc.layer(id).locked) return ui.toast('La capa está bloqueada');
    if (!items.length) return;
    const n = items.length;
    doc.commit('Vaciar capa', (tx) => { for (const it of items) tx.del(it.id); });
    undoToast(`Capa vaciada: ${plural(n)}`);
  }
  function remove(id) {
    const i = doc.layers.findIndex((l) => l.id === id), layer = doc.layers[i];
    if (!layer) return;
    if (layer.locked) return ui.toast('La capa está bloqueada');
    const rest = doc.layers.filter((l) => l.id !== id);
    const next = rest[Math.max(0, i - 1)] ?? newLayer({ name: 'Capa 1' });
    const wasActive = doc.activeLayer.id === id;
    doc.commit('Eliminar capa', (tx) => tx.layers(rest.length ? rest : [next]));
    if (wasActive) doc.setActiveLayer(next.id);
    undoToast(`Se eliminó «${layer.name}»`);
  }
  function moveSelection(id) {
    const layer = doc.layer(id);
    if (!layer || !selection.size) return;
    if (layer.locked) return ui.toast('La capa está bloqueada');
    const items = moveItems(selection.items(), doc.layers, id, doc.topZ(id));
    if (!items.length) return;
    doc.commit('Mover a otra capa', (tx) => { for (const it of items) tx.put(it); });
    if (!layer.visible) deselect(id);
    ui.toast(`${plural(items.length)} en «${layer.name}»`);
  }
  function step(dir) {
    const i = doc.layers.indexOf(doc.activeLayer), next = doc.layers[i + dir];
    if (next) { doc.setActiveLayer(next.id); rows.get(next.id)?.el.scrollIntoView?.({ block: 'nearest' }); }
  }

  // --- menús ---------------------------------------------------------------
  function openOptions(id, anchor = rows.get(id)?.el) {
    const layer = doc.layer(id);
    if (!layer || !anchor) return;
    const isBottom = doc.layers[0].id === id, empty = !doc.list(id).length;
    let pop = null;
    const item = (ic, label, run, { disabled, danger } = {}) =>
      h('button.menu-item', { type: 'button', role: 'menuitem', disabled, class: danger ? 'danger' : '', onclick: () => { pop.close(); run(); } }, icon(ic, 18), h('span.grow', {}, label));
    const opacity = ui.slider({
      label: 'Opacidad', value: layer.opacity,
      oninput: (v) => { if (doc.layer(id)) patch(id, { opacity: v }, 'Opacidad de capa', { merge: `layer-opacity:${id}` }); },
    });
    pop = ui.popover(anchor, h('div.menu.layer-menu', { role: 'menu', 'aria-label': layer.name },
      h('div.layer-menu-top', {}, opacity), h('hr'),
      selection.size > 0 && item('to-layer', `Mover aquí ${plural(selection.size)}`, () => moveSelection(id), { disabled: layer.locked }),
      item('select', 'Seleccionar todo', () => selectAll(id), { disabled: empty || layer.locked }),
      item('focus', focused === id ? 'Salir del modo enfoque' : 'Enfocar esta capa', () => focus(focused === id ? null : id)),
      item(layer.locked ? 'unlock' : 'lock', layer.locked ? 'Desbloquear' : 'Bloquear', () => setLocked(id, !layer.locked)),
      h('hr'),
      item('edit', 'Cambiar nombre', () => rename(id)),
      item('copy', 'Duplicar', () => duplicate(id)),
      item('merge-down', 'Unir con la de abajo', () => merge(id), { disabled: isBottom || layer.locked }),
      h('hr'),
      item('clear', 'Vaciar', () => clear(id), { disabled: empty || layer.locked }),
      item('trash', 'Eliminar', () => remove(id), { danger: true, disabled: layer.locked })), { side: 'left' });
  }
  function pickLayer(anchor) {
    const from = new Set(selection.items().map((it) => it.layer));
    ui.menu(anchor, topDown().map((l) => ({ icon: 'layers', label: l.name, checked: from.size === 1 && from.has(l.id), disabled: l.locked, run: () => moveSelection(l.id) })));
  }

  // --- panel ---------------------------------------------------------------
  const list = h('div.layer-list', { role: 'list' });
  const line = h('div.layer-drop', { hidden: true });
  const moveButton = h('button.menu-item.layer-move', { type: 'button', hidden: true, onclick: (e) => pickLayer(e.currentTarget) }, icon('to-layer', 18), h('span.grow'));
  const auto = ui.toggleRow('Orden automático', doc.settings.autoLayers, setAuto, 'Una capa para cada tipo de pincel');
  const wrap = h('div.layer-scroll', {}, list, line);
  const thumbs = createThumbs(app, () => panel?.open);

  const button = ui.iconButton('layers', 'Capas', () => panel.toggle());
  panel = ui.panel({
    id: 'layers', title: 'Capas', width: 268, at: { right: 12, top: 68 },
    content: h('div.layers', {}, wrap, moveButton, auto),
    onToggle: (open) => { button.setAttribute('aria-pressed', String(open)); if (open) { render(); thumbs.refresh(); } },
  });
  button.setAttribute('aria-pressed', String(panel.open));
  ui.bar('end', button, 20);
  panel.el.classList.add('layers-panel');
  panel.el.querySelector('.panel-head .icon-btn').before(ui.iconButton('plus', 'Nueva capa', add));

  function createRow(id) {
    const thumb = h('span.layer-thumb', { title: 'Arrastrar para ordenar' }, thumbs.canvas(id));
    const name = h('strong'), info = h('small.muted');
    const label = h('button.layer-name', { type: 'button' }, name, info);
    const eye = h('button.icon-btn.layer-eye', { type: 'button' });
    const lock = h('button.icon-btn.layer-lock', { type: 'button', onclick: () => setLocked(id, !doc.layer(id).locked) });
    const el = h('div.layer-row', { role: 'listitem', dataset: { layer: id } }, thumb, label, eye, lock);
    bindEye(eye, id); bindTap(el, id); bindDrag(el, thumb, id);
    let seen = '';
    return {
      el,
      update(layer) {
        const active = doc.activeLayer.id === id;
        const key = [layer.name, layer.visible, layer.locked, layer.opacity, active, focused].join('|');
        if (key === seen) return;
        seen = key;
        name.textContent = layer.name;
        info.textContent = focused === id ? 'En enfoque' : layer.opacity < 1 ? `${Math.round(layer.opacity * 100)} %` : '';
        label.setAttribute('aria-current', String(active));
        label.title = active ? 'Opciones de la capa' : 'Activar la capa';
        el.classList.toggle('active', active); el.classList.toggle('off', !layer.visible); el.classList.toggle('faded', !!focused && focused !== id);
        const say = (b, text, pressed, ic) => { b.title = text; b.setAttribute('aria-label', `${text}: ${layer.name}`); b.classList.toggle('is-on', pressed); b.replaceChildren(icon(ic, 18)); };
        say(eye, layer.visible ? 'Ocultar' : 'Mostrar', !layer.visible, layer.visible ? 'eye' : 'eye-off');
        say(lock, layer.locked ? 'Desbloquear' : 'Bloquear', layer.locked, layer.locked ? 'lock' : 'unlock');
      },
    };
  }
  function render() {
    if (!panel) return;
    const want = topDown();
    for (const [id, row] of rows) if (!doc.layer(id)) { row.el.remove(); rows.delete(id); }
    want.forEach((l, i) => {
      let row = rows.get(l.id);
      if (!row) rows.set(l.id, row = createRow(l.id));
      if (list.children[i] !== row.el) list.insertBefore(row.el, list.children[i] ?? null);
      row.update(l);
    });
    auto.setValue(doc.settings.autoLayers);
    moveButton.hidden = !selection.size;
    moveButton.querySelector('.grow').textContent = `Mover ${plural(selection.size)} a…`;
  }

  // Ojo: un toque cambia la capa; arrastrar por varios los iguala al primero.
  function bindEye(eye, id) {
    let value = null, seen = null;
    eye.addEventListener('pointerdown', (e) => {
      if (e.button || e.altKey) return;
      value = !doc.layer(id).visible; seen = new Set([id]);
      try { eye.setPointerCapture(e.pointerId); } catch { /* puntero sintético */ }
      solo = null; setVisible(id, value);
    });
    eye.addEventListener('pointermove', (e) => {
      if (value == null) return;
      const box = list.getBoundingClientRect();
      const other = document.elementFromPoint(box.right - 60, e.clientY)?.closest('.layer-row')?.dataset.layer;
      if (other && rows.has(other) && !seen.has(other)) { seen.add(other); setVisible(other, value); }
    });
    for (const t of ['pointerup', 'pointercancel']) eye.addEventListener(t, () => { value = null; });
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.altKey) toggleSolo(id);
      else if (e.detail === 0) setVisible(id, !doc.layer(id).visible);      // teclado
    });
  }

  // Tocar activa; tocar la activa abre opciones; dos toques, modo enfoque.
  let tap = null, skipClick = false, pointer = 'mouse';     // Firefox no dice el puntero en contextmenu
  function bindTap(el, id) {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.icon-btn')) return;
      if (skipClick) { skipClick = false; return; }
      if (tap?.id === id) { clearTimeout(tap.timer); tap = null; focus(focused === id ? null : id); doc.setActiveLayer(id); return; }
      clearTimeout(tap?.timer);
      const wasActive = doc.activeLayer.id === id;
      tap = { id, timer: setTimeout(() => { tap = null; if (wasActive) openOptions(id, el); }, DOUBLE_MS) };
      doc.setActiveLayer(id);
    });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (pointer === 'mouse') openOptions(id, el); });
  }

  // Ordenar: con ratón o desde la miniatura, al momento; con el dedo en la fila, tras mantener pulsado.
  function bindDrag(el, thumb, id) {
    let s = null;
    const start = () => { s.on = true; el.classList.add('dragging'); navigator.vibrate?.(8); try { el.setPointerCapture(s.id); } catch { /* sintético */ } place(); };
    const place = () => {
      const others = topDown().filter((l) => l.id !== id).map((l) => rows.get(l.id).el);
      const base = wrap.getBoundingClientRect();
      const boxes = others.map((o) => o.getBoundingClientRect());
      s.index = dropIndex(s.y, boxes.map((b) => b.top + b.height / 2));
      const at = boxes[s.index] ? boxes[s.index].top - 2 : boxes.length ? boxes[boxes.length - 1].bottom + 2 : base.top;
      line.hidden = false; line.style.top = `${at - base.top}px`;
      const body = panel.body, view = body.getBoundingClientRect();
      if (s.y < view.top + 24) body.scrollTop -= 10; else if (s.y > view.bottom - 24) body.scrollTop += 10;
    };
    const stop = (commit) => {
      if (!s) return;
      const { on, index, timer } = s;
      clearTimeout(timer); s = null; line.hidden = true; el.classList.remove('dragging');
      if (!on) return;
      skipClick = true; setTimeout(() => { skipClick = false; }, 60);
      if (!commit) return;
      const next = moveLayer(doc.layers, id, doc.layers.length - 1 - index);
      if (next !== doc.layers) byHand('Ordenar capas', (tx) => tx.layers(next));
    };
    el.addEventListener('pointerdown', (e) => {
      pointer = e.pointerType;
      if (e.button || e.target.closest('.icon-btn')) return;
      const direct = e.pointerType === 'mouse' || thumb.contains(e.target);
      s = { id: e.pointerId, x0: e.clientX, y0: e.clientY, y: e.clientY, direct, on: false, index: 0, timer: 0 };
      if (!direct) s.timer = setTimeout(() => s && start(), HOLD_MS);
    });
    el.addEventListener('pointermove', (e) => {
      if (!s || e.pointerId !== s.id) return;
      if (!e.buttons) return stop(false);          // se soltó fuera antes de empezar
      s.y = e.clientY;
      if (!s.on && Math.hypot(e.clientX - s.x0, e.clientY - s.y0) > SLOP) { if (!s.direct) { clearTimeout(s.timer); s = null; return; } start(); }
      if (s.on) place();
    });
    el.addEventListener('pointerup', () => stop(true));
    el.addEventListener('pointercancel', () => stop(false));
    el.addEventListener('touchmove', (e) => { if (s?.on) e.preventDefault(); }, { passive: false });
  }

  // --- eventos y órdenes ---------------------------------------------------
  events.on('history:change', () => { history++; });
  events.on('doc:change', ({ puts, removed, meta, origin }) => {
    if (focused && !doc.layer(focused)) focus(null);
    if (solo && !doc.layer(solo.id)) solo = null;
    // Con orden automático, el panel señala la capa donde acaba de caer el trazo.
    if (origin === 'local' && doc.settings.autoLayers && puts.length === 1 && !removed.length && doc.layer(puts[0].layer)?.auto) doc.setActiveLayer(puts[0].layer);
    if (meta) render();
  });
  events.on('doc:load', () => { solo = null; if (focused) focus(null); for (const r of rows.values()) r.el.remove(); rows.clear(); render(); });
  events.on('layer:active', (id) => { if (focused && focused !== id) focus(id); else render(); });
  events.on('selection:change', render);
  events.on('app:ready', () => app.features.selection?.addAction?.({
    id: 'layer', icon: 'to-layer', label: 'Cambiar de capa', order: 60, when: (items) => items.length > 0 && doc.layers.length > 1,
    run: () => pickLayer({ x: innerWidth / 2, y: 64 }),
  }));

  const group = 'Capas', active = () => doc.activeLayer.id;
  commands.register({ id: 'layers.toggle', title: 'Mostrar u ocultar Capas', group, keys: ['shift+l'], run: () => panel.toggle() });
  commands.register({ id: 'layers.add', title: 'Nueva capa', group, keys: ['ctrl+shift+n', 'shift+n'], run: add });
  commands.register({ id: 'layers.up', title: 'Activar la capa de arriba', group, keys: ['pageup'], run: () => step(1) });
  commands.register({ id: 'layers.down', title: 'Activar la capa de abajo', group, keys: ['pagedown'], run: () => step(-1) });
  commands.register({ id: 'layers.focus', title: 'Enfocar la capa activa', group, run: () => focus(focused ? null : active()) });
  commands.register({ id: 'layers.visible', title: 'Mostrar u ocultar la capa activa', group, run: () => setVisible(active(), !doc.activeLayer.visible) });
  commands.register({ id: 'layers.lock', title: 'Bloquear o desbloquear la capa activa', group, run: () => setLocked(active(), !doc.activeLayer.locked) });
  commands.register({ id: 'layers.duplicate', title: 'Duplicar la capa activa', group, run: () => duplicate(active()) });
  commands.register({ id: 'layers.merge', title: 'Unir con la capa de abajo', group, run: () => merge(active()) });
  commands.register({ id: 'layers.auto', title: 'Alternar orden automático', group, run: () => setAuto(!doc.settings.autoLayers) });

  render();
  return { panel, add, duplicate, merge, clear, remove, rename, selectAll, moveSelection, focus, toggleSolo, setVisible, setLocked, openOptions, get focused() { return focused; } };
}
