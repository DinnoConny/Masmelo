// Selección: herramienta (lazo y selector), gestos sobre lo seleccionado y piezas de interfaz.

import { isPen } from '../../core/contact.js';
import { boundsOfPairs, containsPoint, intersects, pointInPolygon } from '../../core/geom.js';
import { createTransformer } from './transformer.js';
import { createActions } from './actions.js';
import { createBar } from './bar.js';
import { lassoTakes, expandGroups, combine } from './pick.js';
import { icons } from './icons.js';

const SLOP = 4;
const tapRadius = (ev) => ev.pointerType === 'pen' ? 12 : SLOP;
const ROSE = '#c4746a';

export function install(app) {
  const { doc, kinds, scene, view, selection, tools, prefs, events, input, ui, stage } = app;
  for (const [name, markup] of Object.entries(icons)) ui.registerIcon(name, markup);

  const opts = {
    tool: () => prefs.get('select.tool', 'lasso'),                  // 'lasso' | 'pick'
    partial: () => prefs.get('select.partial', true),
    locked: () => prefs.get('select.locked', false),
    allLayers: () => prefs.get('select.allLayers', true),
    mode: () => prefs.get('select.mode', 'scale'),                  // 'scale' | 'stretch' | 'locked'
    proportional: () => prefs.get('select.proportional', true),
  };

  // Segundo dedo apoyado mientras trabaja el lápiz. La palma deja una huella grande o pegada a la punta.
  const fingers = new Map();
  stage.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !isPen(e) && Math.max(e.width, e.height) < 46) fingers.set(e.pointerId, [e.clientX, e.clientY]); }, true);
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => fingers.delete(e.pointerId), true);
  const secondFinger = (ev) => {
    if (ev.pointerType !== 'pen' || !fingers.size) return false;
    const r = stage.getBoundingClientRect();
    return [...fingers.values()].some(([x, y]) => Math.hypot(x - r.left - ev.sx, y - r.top - ev.sy) > 180);
  };
  const other = (ev) => ev.shift || secondFinger(ev);

  // --- Qué se puede elegir ---------------------------------------------------------------------

  const layerOk = (l) => l.visible && (opts.locked() || !l.locked) && (opts.allLayers() || l.id === doc.activeLayer.id);
  // Una máscara heredada recorta su capa. Nunca es una figura manipulable, ni dentro de un grupo.
  const content = (it) => !!it && !(it.type === 'stroke' && it.brush?.startsWith('mask')) && kinds.composite(it) !== 'destination-out';
  const selectable = (it) => { const l = doc.layer(it.layer); return !!l && layerOk(l) && (opts.locked() || !it.locked) && content(it); };
  const figure = (it) => it?.type === 'stroke' && (it.figure || it.group);
  const brushTap = () => tools.active?.id === 'brush' && !app.style.get().brush?.startsWith('mask');
  const expand = (ids) => {
    const eligible = ids.filter((id) => content(doc.get(id)));
    if (!eligible.some((id) => doc.get(id)?.group || doc.get(id)?.connector?.id)) return eligible;
    return expandGroups(eligible, [...doc.all()].filter((it) => doc.layer(it.layer)?.visible && content(it)));
  };
  /** Elemento bajo el punto: primero lo que se toca de lleno, luego lo cercano. */
  function pickAt(ev) {
    const far = (ev.pointerType === 'touch' ? 14 : ev.pointerType === 'pen' ? 12 : 8) / view.zoom;
    const area = { x: ev.x - far, y: ev.y - far, w: 2 * far, h: 2 * far };
    const nearby = [];
    for (const l of [...doc.layers].reverse()) {
      if (!layerOk(l)) continue;
      const list = doc.list(l.id);
      for (let i = list.length - 1; i >= 0; i--) {
        const it = list[i];
        if ((it.locked && !opts.locked()) || !intersects(kinds.bounds(it), area)) continue;
        if (content(it)) nearby.push(it);
      }
    }
    let interior = null;
    const radii = ev.pointerType === 'pen' ? [1.5 / view.zoom, 6 / view.zoom, far] : [1.5 / view.zoom, far];
    for (const tol of radii) {
      for (const it of nearby) {
        if (kinds.hit(it, ev.x, ev.y, tol)) return it;
        // En las figuras huecas también vale el interior. Las líneas, el texto y otros
        // elementos dibujados dentro conservan prioridad. Los objetos antiguos solo llevan grupo.
        if (!interior && tol === far && figure(it) && !it.connector && containsPoint(kinds.bounds(it), ev.x, ev.y)) {
          const poly = kinds.outline(it), a = poly[0], b = poly.at(-1);
          if (poly.length >= 4 && Math.hypot(a[0] - b[0], a[1] - b[1]) <= Math.max(it.size, 1e-5) && pointInPolygon(ev.x, ev.y, poly)) interior = it;
        }
      }
    }
    return interior;
  }

  const transformer = createTransformer(app, { opts, secondFinger, onChange: () => bar?.update() });
  const actions = createActions(app, { opts, transformer, selectable, content, expand });
  let bar = null;
  bar = createBar(app, { opts, transformer, actions });

  // --- Lazo y selector -------------------------------------------------------------------------

  let lasso = null, aim = null;          // lasso: [[x, y]] mundo · aim: { x, y, item }
  const touch = () => scene.touchOverlay();
  const choose = (ids) => selection.set(combine(selection.ids, expand(ids)));

  function lassoItems(poly) {
    const box = boundsOfPairs(poly), partial = opts.partial(), out = [];
    for (const l of doc.layers) {
      if (!layerOk(l)) continue;
      for (const it of doc.list(l.id)) {
        if (!selectable(it) || !intersects(kinds.bounds(it), box)) continue;
        if (lassoTakes(poly, kinds.outline(it), { closed: it.type !== 'stroke' || it.brush === 'fill', partial, polyBox: box })) out.push(it.id);
      }
    }
    return out;
  }
  /** Toque sin arrastre en modo lazo o con el dedo. */
  function tap(ev, add = false) {
    const it = pickAt(ev);
    if (!it) { selection.clear(); return; }
    if (add) choose([it.id]);
    else {
      if (figure(it)) tools.activate('edit');
      selection.set(expand([it.id]));
    }
  }
  function startLasso(ev0) {
    let moved = false, inner = null;
    lasso = [[ev0.x, ev0.y]];
    const timer = ev0.held ? 0 : setTimeout(() => {          // quieto sobre un elemento: se elige y se arrastra
      const it = !moved && pickAt(ev0);
      if (!it) return;
      lasso = null; grabItem(it, ev0);
      inner = transformer.startMove(ev0); touch();
    }, prefs.get('holdMs', 480));
    const stop = () => { clearTimeout(timer); lasso = null; touch(); };
    return {
      onMove(ev) {
        if (inner) return inner.onMove(ev);
        if (!moved && Math.hypot(ev.sx - ev0.sx, ev.sy - ev0.sy) < tapRadius(ev0)) return;
        moved = true; clearTimeout(timer);
        for (const p of ev.coalesced ?? [ev]) {
          const [lx, ly] = lasso[lasso.length - 1];
          if (Math.hypot(p.x - lx, p.y - ly) * view.zoom >= 2.5) lasso.push([p.x, p.y]);
        }
        touch();
      },
      onUp(ev) {
        if (inner) return inner.onUp(ev);
        const poly = lasso;
        stop();
        if (!moved) tap(ev0, other(ev0));
        else if (poly.length > 2) { const ids = lassoItems(poly); if (ids.length) choose(ids); }
      },
      onCancel() { if (inner) inner.onCancel(); else stop(); },
    };
  }
  function startPick(ev0) {
    let moved = false;
    const look = (ev) => { aim = { x: ev.x, y: ev.y, item: pickAt(ev) }; touch(); };
    look(ev0);
    return {
      onMove(ev) {
        moved ||= Math.hypot(ev.sx - ev0.sx, ev.sy - ev0.sy) > tapRadius(ev0);
        if (moved || !aim?.item || ev0.pointerType !== 'pen') look(ev);
      },
      onUp() {
        const it = aim?.item; aim = null; touch();
        if (it) choose([it.id]); else if (!moved) selection.clear();
      },
      onCancel() { aim = null; touch(); },
    };
  }
  /** Mantener pulsado un elemento lo elige; si ya lo estaba, se conserva el conjunto. */
  function grabItem(it, ev) { if (!selection.has(it.id)) { const ids = expand([it.id]); if (other(ev)) selection.add(ids); else selection.set(ids); } }

  // --- Herramienta -----------------------------------------------------------------------------

  const current = (ev) => (other(ev) ? { lasso: 'pick', pick: 'lasso' }[opts.tool()] : opts.tool());
  const innerTap = (ev) => { if (tools.active?.id === 'select' && opts.tool() === 'pick') { const it = pickAt(ev); if (it) choose([it.id]); } };
  let gesture = null;
  tools.register({
    id: 'select', name: 'Selección', icon: 'select', menu: true, cursor: 'crosshair',
    description: 'Rodea trazos con el lazo o tócalos uno a uno para moverlos, girarlos y cambiarlos.',
    uses: {},
    deactivate() { lasso = aim = null; touch(); },
    onDown(ev) {
      if (ev.held) {
        const it = pickAt(ev);
        if (it) {
          if (figure(it)) tools.activate('edit');
          grabItem(it, ev); gesture = transformer.startMove(ev); return;
        }
      } else {
        const g = claim(ev);
        if (g) { gesture = g; return; }
      }
      gesture = current(ev) === 'pick' ? startPick(ev) : startLasso(ev);
    },
    onMove(ev) { gesture?.onMove(ev); },
    onUp(ev) { const g = gesture; gesture = null; g?.onUp(ev); },
    onCancel() { const g = gesture; gesture = null; g?.onCancel(); },
    onHover(ev) {
      if (opts.tool() !== 'pick' && !ev.shift) { if (aim) { aim = null; touch(); } return; }
      const inside = transformer.probe(ev)?.handle;
      aim = inside ? null : { x: ev.x, y: ev.y, item: pickAt(ev) }; touch();
    },
  });

  // El lápiz de edición toma el objeto al primer contacto, sin esperar el gesto de mantener.
  // Los tiradores conservan prioridad. En el fondo vacío sigue disponible el lazo.
  tools.register({
    id: 'edit', name: 'Lápiz de edición', icon: 'sel-pen', menu: true, cursor: 'default',
    description: 'Arrastra para mover, toca un texto para escribir o rodea varios elementos desde fuera.',
    uses: {}, holdable: false,
    deactivate() { aim = lasso = null; touch(); },
  });
  app.commands.register({
    id: 'selection.pen', title: 'Lápiz de edición', group: 'Selección', keys: ['d'],
    when: () => app.root.isConnected, run: () => tools.activate('edit'),
  });
  function editGesture(ev) {
    const write = () => {
      const [it] = selection.items();
      if (selection.size === 1 && it?.type === 'text' && !other(ev)) app.features.text?.edit(it.id);
    };
    const hit = selection.size && transformer.probe(ev);
    if (hit && !hit.inside) return transformer.grab(ev, { tap: write });
    const it = pickAt(ev);
    // Un objeto visible dentro de la caja se puede elegir sin deseleccionar antes.
    if (hit && !other(ev) && (!it || selection.has(it.id))) return transformer.grab(ev, { tap: write });
    if (!it) {
      if (fingerPans(ev)) return null;
      if (!other(ev)) selection.clear();
      return startLasso(ev);
    }
    grabItem(it, ev);
    return transformer.startMove(ev, write);
  }

  // --- Contactos con algo seleccionado, sea cual sea la herramienta ----------------------------

  /** Gesto sobre la caja, o null. Dentro de ella, Mayús o el segundo dedo dejan seguir eligiendo. */
  function claim(ev) {
    if (!selection.size) return null;
    const hit = transformer.probe(ev);
    if (!hit || (hit.inside && tools.active?.id === 'select' && other(ev))) return null;
    return transformer.grab(ev, { tap: innerTap });
  }
  const fingerPans = (ev) => {
    if (ev.pointerType !== 'touch') return false;
    const a = prefs.get('fingerAction', 'auto');
    return a === 'pan' || (a === 'auto' && prefs.get('penSeen', false));
  };
  input.intercept((ev) => {
    if (tools.active?.id === 'picker') return null;
    if (tools.active?.id === 'edit') return editGesture(ev);
    // Con ratón se vuelve a una figura con un clic. Un arrastre sigue dibujando
    // desde su inicio. El lápiz conserva la respuesta inmediata y los puntos de tinta.
    if (!selection.size) {
      if (ev.pointerType === 'mouse' && brushTap() && figure(pickAt(ev))) return outside(ev);
      return null;
    }
    const g = claim(ev);
    if (g) return g;
    if (fingerPans(ev) || !tools.active || tools.active.id === 'select') return null;
    return outside(ev);
  }, 50);

  function tapOutside(ev) {
    const it = brushTap() && pickAt(ev);
    if (figure(it)) { tools.activate('edit'); selection.set(expand([it.id])); }
    else selection.clear();
  }
  /** Fuera de la caja: un toque cambia la selección y un arrastre llega a la herramienta desde su inicio. */
  function outside(ev0) {
    const tool = tools.active, waiting = [], action = prefs.get('holdAction', 'select');
    let inner = null, last = ev0;
    const timer = action === 'none' || tool.holdable === false || tool.id === action || !tools.get(action) ? 0 : setTimeout(() => {
      if (inner) return;
      tools.pushTemporary(action);
      inner = tools.active;
      events.emit('input:hold', last);
      inner.onDown?.({ ...last, held: true });
    }, prefs.get('holdMs', 480));
    return {
      onMove(ev) {
        last = ev;
        if (inner) return inner.onMove?.(ev);
        waiting.push(ev);
        if (Math.hypot(ev.sx - ev0.sx, ev.sy - ev0.sy) < SLOP) return;
        clearTimeout(timer);
        transformer.mute();                            // se está dibujando: fuera el atenuado
        inner = tool;
        inner.onDown?.(ev0);
        for (const e of waiting) inner.onMove?.(e);
      },
      onUp(ev) { clearTimeout(timer); if (inner) inner.onUp?.(ev); else tapOutside(ev0); },
      onCancel() { clearTimeout(timer); inner?.onCancel?.(); },
    };
  }
  // Toque de un dedo cuando los dedos mueven el lienzo.
  events.on('input:tap', (ev) => {
    if (tools.active?.id === 'select') { if (opts.tool() === 'pick') { const it = pickAt(ev); if (it) choose([it.id]); else selection.clear(); } else tap(ev); }
    else tapOutside(ev);
  });

  let cursor = '';
  const setCursor = (c) => { if (c !== cursor) { cursor = c; stage.style.cursor = c; } };
  events.on('input:hover', (ev) => {
    const hit = selection.size ? transformer.probe(ev) : null;
    if (!hit) return setCursor('');
    if (hit.inside) return setCursor(tools.active?.id === 'select' && other(ev) ? '' : 'move');
    if (hit.pivot || hit.handle.type === 'endpoint') return setCursor('grab');
    if (hit.handle.type === 'rotate') return setCursor('grab');
    // Cursor según la dirección real del tirador en pantalla.
    const a = Math.atan2(hit.handle.dir[1], hit.handle.dir[0]) + (transformer.frame.angle + view.rot);
    setCursor(['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][((Math.round(a / (Math.PI / 4)) % 4) + 4) % 4]);
  });

  // --- Estado ----------------------------------------------------------------------------------

  events.on('selection:change', () => { if (transformer.dragging) input.cancel(); transformer.refresh(); if (!selection.size) setCursor(''); });
  events.on('doc:change', ({ puts, dels, removed, meta, origin }) => {
    if (!selection.size) return;
    if (meta) {
      const gone = selection.items().filter((it) => !doc.layer(it.layer)?.visible).map((it) => it.id);
      if (gone.length) return selection.remove(gone);
    }
    const touched = (it) => selection.has(it.id) || kinds.composite(it) !== 'source-over';
    if (!meta && !puts.some(touched) && !removed.some(touched) && !dels.some(selection.has)) return;
    if (transformer.dragging) input.cancel();                    // llegó un cambio de otro dispositivo
    transformer.refresh(origin);
  });

  scene.overlay('selection', (ctx) => {
    if (selection.size) transformer.drawBox(ctx);
    if (aim) {
      if (aim.item) {
        const ids = expand([aim.item.id]);
        for (const id of ids) trace(ctx, doc.get(id), selection.has(aim.item.id));
      }
      const [x, y] = view.toScreen(aim.x, aim.y);
      halo(ctx, () => { ctx.beginPath(); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + dx * 5, y + dy * 5); ctx.lineTo(x + dx * 16, y + dy * 16); } }, '#2a2a29', 1.5);
    }
    if (lasso?.length > 1) {
      const path = () => { ctx.beginPath(); lasso.forEach(([x, y], i) => { const p = view.toScreen(x, y); i ? ctx.lineTo(...p) : ctx.moveTo(...p); }); ctx.closePath(); };
      path(); ctx.fillStyle = 'rgba(196,116,106,.1)'; ctx.fill();
      ctx.lineJoin = 'round'; halo(ctx, path, ROSE, 1.7, [6, 5]);
    }
  });
  function halo(ctx, path, color, width, dash = []) {
    path(); ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = width + 2; ctx.stroke();
    path(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]);
  }
  function trace(ctx, it, chosen) {
    if (!it) return;
    ctx.lineJoin = ctx.lineCap = 'round';
    halo(ctx, () => {
      ctx.beginPath(); kinds.outline(it).forEach(([x, y], i) => { const p = view.toScreen(x, y); i ? ctx.lineTo(...p) : ctx.moveTo(...p); });
      if (it.type !== 'stroke') ctx.closePath();
    }, chosen ? '#2a2a29' : ROSE, 2.5, chosen ? [5, 5] : []);
  }

  events.on('app:ready', () => {
    app.features.settings?.addSection?.({
      id: 'selection', tab: 'Interacción', order: 35, title: 'Selección',
      render: () => ui.h('div', {}, ui.toggleRow('Resaltar lo seleccionado', prefs.get('highlightSelection', true), (v) => prefs.set('highlightSelection', v), 'Atenúa el resto del dibujo')),
    });
  });

  return {
    selectAll: actions.selectAll, duplicate: actions.duplicate, remove: actions.remove,
    transform: (m, options) => transformer.apply(m, options),
    addAction: actions.addAction,
    copy: actions.copy, cut: actions.cut, paste: actions.paste, group: actions.group, ungroup: actions.ungroup, order: actions.order,
    actions, transformer, bar,
    /** Caja actual { cx, cy, w, h, angle } o null. */
    get frame() { return transformer.frame; },
  };
}
