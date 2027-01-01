// Texto sobre el lienzo: herramienta, edición y opciones.

import { multiply, rotation, translation } from '../../core/geom.js';
import { createEditor } from './editor.js';
import { createBar } from './bar.js';
import { textKind, layoutOf } from './kind.js';
import { lineOf } from './layout.js';

const DEFAULT_SIZE = 28, BOX_MIN = 24;      // px de arrastre a partir de los que se dibuja una caja
const STYLE_KEYS = ['color', 'size', 'opacity'];

export function install(app) {
  const { doc, kinds, scene, view, prefs, style, tools, ui, events, stage, selection, commands } = app;
  ui.registerIcon('text-move', '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>');
  ui.registerIcon('text-frame', '<rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M8 9h8M12 9v6m-2 0h4"/>');
  ui.registerIcon('text-spacing', '<path d="M4.5 4v16M2 7l2.5-3L7 7M2 17l2.5 3L7 17M10.5 5h11M10.5 12h11M10.5 19h11"/>');
  ui.registerIcon('text-width', '<path d="M4.500 5v14M19.500 5v14M8 12h8M10 9.500L7.500 12l2.500 2.500M14 9.500l2.500 2.500-2.500 2.500"/>');
  ui.registerIcon('align-left', '<path d="M4.500 6h15M4.500 12h9M4.500 18h12"/>');
  ui.registerIcon('align-center', '<path d="M4.500 6h15M7.500 12h9M6 18h12"/>');
  ui.registerIcon('align-right', '<path d="M4.500 6h15M10.500 12h9M7.500 18h12"/>');
  kinds.register('text', textKind);

  // --- Estilo de los textos nuevos: la ranura de la rueda si es de texto; si no, el último usado.
  const isOwn = () => style.get().tool === 'text';
  const saved = () => prefs.get('text', {});
  const defaults = () => {
    const s = style.get(), p = saved();
    return {
      font: p.font ?? 'sans', bold: !!p.bold, italic: !!p.italic, align: p.align ?? 'left',
      frame: p.frame ?? 'none', leading: lineOf(p),
      size: isOwn() ? s.size : p.size ?? DEFAULT_SIZE, color: isOwn() ? s.color : p.color ?? s.color, opacity: isOwn() ? s.opacity : 1,
    };
  };
  function setDefaults(patch) {
    const own = {}, rest = {};
    for (const [k, v] of Object.entries(patch)) (STYLE_KEYS.includes(k) && isOwn() ? own : rest)[k] = v;
    if (Object.keys(rest).length) prefs.set('text', { ...saved(), ...rest });
    if (Object.keys(own).length) style.set(own);
  }
  const current = () => editor.item ?? defaults();
  /** Cambio desde la barra: al texto abierto y, de paso, a los siguientes. */
  function change(patch) {
    editor.update(patch);
    const { width, ...rest } = patch;
    if (Object.keys(rest).length) setDefaults(rest);
    bar.sync();
  }

  // --- Edición.
  function onClose(result, before) {
    const exists = before.id && doc.get(before.id);
    const empty = !result.text.trim();
    if (empty) { if (exists) doc.commit('Borrar texto', (tx) => tx.del(before.id)); }
    else if (result !== before) {
      doc.commit(before.id ? 'Editar texto' : 'Escribir texto', (tx) => {
        const item = { ...result, text: result.text.trimEnd() };
        tx.put(before.id ? item : { ...item, layer: doc.layerFor(tx, 'text', 'Texto') });
      });
    }
    scene.setHidden([]);
    bar.sync();
  }
  const editor = createEditor(app, { onClose, change, onUpdate: (item, adjusting) => { bar.sync(); if (!adjusting) bar.lift(); } });
  const bar = createBar(app, { current, change, editor });

  function create(x, y, width = null) {
    if (!doc.settings.autoLayers && doc.activeLayer.locked) { ui.toast('La capa activa está bloqueada'); return; }
    const s = defaults();
    // Horizontal en pantalla aunque el lienzo esté girado; el toque cae a media altura de la primera línea.
    const m = multiply(rotation(-view.rot, x, y), translation(x, width ? y : y - (s.size * lineOf(s)) / 2));
    editor.open({ type: 'text', text: '', m, width, ...s });
    bar.sync(); bar.lift();
  }
  function edit(id) {
    const item = doc.get(id);
    if (item?.type !== 'text' || item.locked || doc.layer(item.layer)?.locked) return false;
    editor.close();
    selection.clear();
    editor.open(doc.get(id));
    scene.setHidden([id]);
    bar.sync(); bar.lift();
    return true;
  }
  function textAt(x, y) {
    for (const layer of [...doc.layers].reverse()) {
      if (!layer.visible || layer.locked) continue;
      const found = doc.list(layer.id).findLast((it) => it.type === 'text' && !it.locked && kinds.hit(it, x, y, 6 / view.zoom));
      if (found) return found;
    }
    return null;
  }

  // --- Cuándo se termina de escribir: al tocar fuera, al cambiar de herramienta o al salir.
  const fingerPans = () => { const a = prefs.get('fingerAction', 'auto'); return a === 'pan' || (a === 'auto' && prefs.get('penSeen', false)); };
  let swallow = false;
  events.on('input:down', (e) => {
    swallow = false;
    if (!editor.item || (e.pointerType === 'touch' && fingerPans())) return;   // con el dedo se mueve el lienzo sin dejar de escribir
    editor.close(); swallow = true;
  });
  events.on('tool:change', () => { editor.close(); bar.sync(); });
  events.on('doc:load', () => editor.close(false));
  document.addEventListener('pointerdown', (e) => { if (editor.item && e.target.closest?.('.topbar')) editor.close(); }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) editor.close(); });
  window.addEventListener('pagehide', () => editor.close());

  // --- Los cambios de la rueda llegan al texto abierto.
  let seen = { ...style.get() };
  events.on('style:change', (now) => {
    const patch = {};
    for (const k of STYLE_KEYS) if (now[k] !== seen[k]) patch[k] = now[k];
    seen = { ...now };
    if (editor.item && isOwn() && Object.keys(patch).length) editor.update(patch);
    bar.sync();
  });

  // --- Doble toque sobre un texto, con cualquier herramienta que no dibuje.
  let tap = null;
  function onTap({ sx, sy, x, y, time }) {
    if (tap && tap.time === time) return;
    const again = tap && time - tap.time < 420 && Math.hypot(sx - tap.sx, sy - tap.sy) < 18;
    tap = { sx, sy, time };
    if (!again || editor.item) return;
    const item = textAt(x, y);
    if (item && edit(item.id)) tap = null;
  }
  const point = (e) => { const r = stage.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, [x, y] = view.toWorld(sx, sy); return { sx, sy, x, y, time: e.timeStamp }; };
  let press = null;
  stage.addEventListener('pointerdown', (e) => { press = e.target.closest?.('[data-ui]') ? null : point(e); });
  stage.addEventListener('pointerup', (e) => {
    const p = point(e), start = press;
    press = null;
    if (start && ['select', 'pan'].includes(tools.active?.id) && Math.hypot(p.sx - start.sx, p.sy - start.sy) < 8 && p.time - start.time < 320) onTap(p);
  });
  function writeAt({ x, y }) {
    const found = textAt(x, y);
    if (found) edit(found.id); else create(x, y);
  }
  events.on('input:tap', (ev) => {
    if (editor.item) editor.close();
    else if (tools.active?.id === 'text') writeAt(ev);
    else onTap(ev);
  });

  // --- Herramienta. Un toque escribe; arrastrar marca el ancho de la caja.
  let down = null, drawn = null;
  const paintBox = (ctx) => {
    if (!drawn) return;
    const s = defaults(), w = drawn.sx - down.sx, hgt = s.size * lineOf(s) * view.zoom;
    ctx.beginPath(); ctx.roundRect(Math.min(down.sx, drawn.sx), down.sy, Math.abs(w), Math.max(hgt, drawn.sy - down.sy), 6);
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.stroke(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#b4685b'; ctx.stroke();
  };
  const reset = () => { down = drawn = null; scene.touchOverlay(); };
  tools.register({
    id: 'text', name: 'Texto', icon: 'text', menu: true, cursor: 'text',
    description: 'Toca para escribir; arrastra para marcar el ancho. Toca un texto para cambiarlo.',
    uses: { size: true, opacity: true, color: true, smoothing: false }, defaults: { size: DEFAULT_SIZE, opacity: 1 },
    activate() { scene.overlay('text', paintBox); },
    deactivate() { reset(); scene.overlay('text', null); },
    onDown(ev) { if (swallow) { swallow = false; return; } down = ev; },
    onMove(ev) { if (down) { drawn = Math.abs(ev.sx - down.sx) > BOX_MIN ? ev : null; scene.touchOverlay(); } },
    onUp() {
      if (!down) return;
      const from = down, to = drawn;
      reset();
      if (to) {
        const left = view.toWorld(Math.min(from.sx, to.sx), from.sy);
        create(...left, Math.abs(to.sx - from.sx) / view.zoom);
        return;
      }
      writeAt(from);
    },
    onCancel: reset,
  });

  commands.register({
    id: 'tool.text', title: 'Texto', group: 'Herramientas', keys: ['t'],
    run() { const i = style.slots.findIndex((s) => s.tool === 'text'); if (i >= 0) style.select(i); else tools.activate('text'); },
  });
  const editable = (items) => items.length === 1 && items[0].type === 'text' && !items[0].locked;
  events.on('app:ready', () => app.features.selection?.addAction?.({ id: 'text.edit', icon: 'text', label: 'Editar texto', when: editable, run: (items) => edit(items[0].id), order: 15 }));

  return { edit, layout: layoutOf, get editing() { return editor.item?.id ?? (editor.item ? true : null); } };
}
