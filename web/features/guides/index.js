// Guías de forma sobre el lienzo y reconocimiento de formas al mantener.
import { boundsOfPairs } from '../../core/geom.js';
import * as G from './model.js';
import { createFollower } from './path.js';
import { recognize } from './recognize.js';
import { paintGuide } from './paint.js';
import { createBar } from './bar.js';

const NEAR = 24, GRAB = 22, DOUBLE_MS = 380;      // px, px y ms
const line = (d) => `<path d="${d}"/>`;
const ICONS = {
  line: line('M5 19L19 5') + '<circle cx="5" cy="19" r="1.600"/><circle cx="19" cy="5" r="1.600"/>',
  arc: line('M4 17a8.200 8.200 0 0116 0') + '<circle cx="4" cy="17" r="1.600"/><circle cx="20" cy="17" r="1.600"/>',
  angle: line('M17 5L5 18.500h15M10.200 12.600a8 8 0 012.800 5.900'),
  ellipse: '<ellipse cx="12" cy="12" rx="9" ry="6"/>',
  rect: '<rect x="3.500" y="6" width="17" height="12" rx="1"/>',
  polygon: line('M8 4.500h8l4.300 7.500L16 19.500H8L3.700 12z'),
};

export function install(app) {
  const { view, scene, ui, events, prefs, hooks } = app, { h } = ui;
  for (const [k, v] of Object.entries(ICONS)) ui.registerIcon(`guide-${k}`, v);

  const saved = prefs.get('guide', null);
  const shapes = Object.fromEntries(Object.entries(saved?.shapes ?? {}).filter(([k, g]) => G.isGuide(g) && g.type === k));
  let type = G.TYPES.some(([t]) => t === saved?.type) ? saved.type : 'line';
  let on = false, guide = null, path = null, held = null;
  const px = () => 1 / view.zoom;

  const store = () => { if (guide) shapes[type] = guide; prefs.set('guide', { on, type, shapes: { ...shapes } }); };
  function update(next) {
    guide = next; path = guide && G.pathOf(guide);
    bar.sync(); refresh();
  }
  const change = (next) => { update(next); store(); };

  // ---- pintado ---------------------------------------------------------------
  function outline(g) {
    if (g.type !== 'ellipse' && g.type !== 'arc') return G.corners(g);
    const { start = 0, sweep = Math.PI * 2 } = g.type === 'arc' ? G.arcCircle(g) : {}, p = G.pathOf(g);
    const tol = 0.1 * px(), mids = p.stops(start, start + sweep, tol);
    return [start, ...mids, start + sweep].map((t) => p.at(t));
  }
  function paint(ctx) {
    const closed = !['line', 'arc', 'angle'].includes(guide.type);
    paintGuide(ctx, view, { line: outline(guide), closed, tails: G.tails(guide), handles: G.handles(guide, px()), lock: guide.lock }, held);
  }
  function refresh() {
    scene.overlay('guides', guide ? paint : null);
    if (!guide) return;
    const spots = [...outline(guide), ...G.handles(guide, px()).map((k) => [k.x, k.y])].map((p) => view.toScreen(...p));
    bar.place(boundsOfPairs(spots), view);
  }

  const measure = () => app.features.measure;
  const bar = createBar(ui, {
    guide: () => guide, hide, lock: toggleLock,
    set: (id, v) => change(G.setReading(guide, id, v)),
    format: (v) => measure()?.format?.(v) ?? `${Math.round(v * 10) / 10} px`.replace('.', ','),
    parse: (t, near) => measure()?.parse?.(t, near) ?? parseFloat(t.replace(',', '.')),
  });
  events.on('view:change', () => { if (guide) refresh(); });
  events.on('doc:change', ({ meta }) => { if (meta && guide) { bar.sync(); refresh(); } });

  // ---- mostrar y ocultar -------------------------------------------------------
  const size = () => (Math.min(view.w, view.h) * 0.36) / view.zoom;
  /** La guía guardada, traída a la vista si se quedó fuera o con un tamaño que no sirve con este zoom. */
  function bring(t, x, y) {
    const g = shapes[t], r = g ? G.reachOf(g) * view.zoom : 0;
    if (!g || r < 24 || r > Math.max(view.w, view.h)) return G.createGuide(t, x, y, size());
    const [sx, sy] = view.toScreen(g.x, g.y);
    return sx > 30 && sy > 60 && sx < view.w - 30 && sy < view.h - 30 ? g : { ...g, x, y };
  }
  function show(t = type) {
    if (!G.TYPES.some(([k]) => k === t)) return null;
    const [x, y] = view.toWorld(view.w / 2, view.h / 2);
    type = t; on = true;
    change(bring(t, x, y)); row.refresh();
    return guide;
  }
  function hide() { on = false; store(); held = null; update(null); row.refresh(); }
  function toggleLock() { if (guide) { change(G.setLock(guide, !guide.lock)); row.refresh(); } }
  events.on('app:ready', () => { if (saved?.on) show(); });
  events.on('doc:load', () => { if (on) show(); });

  // ---- asas ----------------------------------------------------------------------
  const snap = (p) => app.features.grid?.snapPoint?.(...p) ?? p;
  /** Punto de la guía que deja el centro del asa bajo el lápiz. */
  function aim(base, id, x, y, step) {
    let p = null, off = [0, 0];
    for (let i = 0; i < 5; i++) {
      p = [x - off[0], y - off[1]];
      const k = G.handles(G.dragHandle(base, id, p, { px: px(), step }), px()).find((q) => q.id === id);
      off = [k.x - k.at[0], k.y - k.at[1]];
    }
    return p;
  }
  let tapped = 0;
  app.input.intercept((ev) => {
    if (!guide) return null;
    const near = G.handles(guide, px()).map((k) => ({ ...k, d: Math.hypot(k.x - ev.x, k.y - ev.y) * view.zoom })).sort((a, b) => a.d - b.d)[0];
    if (near.d > GRAB) return null;
    const base = guide, dx = near.x - ev.x, dy = near.y - ev.y, a0 = Math.atan2(ev.y - base.y, ev.x - base.x);
    let moved = false;
    held = near.id; scene.touchOverlay();
    return {
      onMove(e) {
        if (!moved && Math.hypot(e.sx - ev.sx, e.sy - ev.sy) < 5) return;
        moved = true;
        if (near.kind === 'move') {
          const [x, y] = snap([base.x + e.x - ev.x, base.y + e.y - ev.y]);
          update({ ...base, x, y });
        } else if (near.kind === 'turn') {
          const rot = base.rot + Math.atan2(e.y - base.y, e.x - base.x) - a0;
          update({ ...base, rot: G.normal(G.magnet(rot, 15, e.shift ? 180 : 2.5)) });
        } else {
          const p = snap(aim(base, near.id, e.x + dx, e.y + dy, e.shift));
          update(G.dragHandle(base, near.id, p, { px: px(), step: e.shift }));
        }
      },
      onUp() {
        held = null; scene.touchOverlay();
        if (moved) { tapped = 0; return store(); }
        if (near.kind !== 'move') return;
        const now = performance.now();
        if (now - tapped < DOUBLE_MS) { tapped = 0; toggleLock(); } else tapped = now;
      },
      onCancel() { held = null; update(base); },
    };
  }, 40);

  // ---- trazos ----------------------------------------------------------------------
  const captures = (x, y) => !!path && path.project(x, y).d * view.zoom <= NEAR;
  hooks.strokeFilters.push(({ start }) => {
    if (!captures(start.x, start.y)) return null;
    const follower = createFollower(path, px());
    return {
      exact: true,
      point(ev) { const [x, y] = follower.move(ev.x, ev.y); return { ...ev, x, y }; },
      finish: (points) => follower.finish(points),
    };
  });
  hooks.holdShapes.push((points) => {
    if (!prefs.get('shapeHold', true) || points.length < 18) return null;
    if (captures(points[0], points[1])) return null;      // ya sigue la guía
    const found = recognize(points, { px: px() });
    return found && { type: found.type, exact: true, points: found.points, adjust: (ev) => found.adjust(ev.x, ev.y) };
  });

  // ---- panel y órdenes -----------------------------------------------------------------
  const options = () => h('div.guides-options', {},
    h('div.guides-types', { role: 'radiogroup', 'aria-label': 'Forma de la guía' }, G.TYPES.map(([id, name]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === type), title: name, onclick: () => show(id) }, ui.icon(`guide-${id}`, 24), h('small', {}, name)))),
    guide && ui.toggleRow(G.LOCKS[type], guide.lock, toggleLock),
    h('p.muted', {}, 'Los trazos que empiezan cerca de la guía la siguen. Toca dos veces la cruz para cambiar la restricción.'));
  const setHold = (v) => prefs.set('shapeHold', v);
  const grid = app.features.grid;
  let row;
  if (grid?.addRow) {
    row = grid.addRow({ id: 'guides', order: 22, label: 'Guía de forma', get: () => on, set: (v) => (v ? show() : hide()), options });
    const shape = grid.addRow({ id: 'shapes', order: 24, label: 'Enderezar formas', get: () => prefs.get('shapeHold', true), set: setHold,
      options: () => h('p.muted.guides-note', {}, 'Dibuja una recta, una flecha, un círculo o un polígono y no levantes: al quedarte quieto se vuelve una forma limpia. Mueve para girarla y cambiar su tamaño.') });
    events.on('prefs:change', ({ key }) => { if (key === 'shapeHold' || key === '*') shape.sync(); });
  } else {
    const button = ui.iconButton('guide-line', 'Guía de forma', () => open(), { 'aria-pressed': 'false' });
    const open = () => ui.popover(button, h('div.guides-pop', {}, ui.toggleRow('Guía de forma', on, (v) => { if (v) show(); else hide(); }), options(),
      ui.toggleRow('Enderezar formas', prefs.get('shapeHold', true), setHold)));
    ui.bar('end', button, 11);
    row = { refresh() { button.setAttribute('aria-pressed', String(on)); if (button.isConnected && document.querySelector('.guides-pop')) open(); } };
  }
  const command = (id, title, run, extra) => app.commands.register({ id: `guides.${id}`, title, group: 'Precisión', run, ...extra });
  command('toggle', 'Mostrar u ocultar la guía de forma', () => (on ? hide() : show()), { keys: ['u'] });
  command('lock', 'Cambiar la restricción de la guía', toggleLock, { when: () => !!guide });
  for (const [id, name] of G.TYPES) command(id, `Guía: ${name.toLowerCase()}`, () => show(id));

  return { active: () => guide, show, hide, captures, toggleLock, set: (patch) => { if (guide) change({ ...guide, ...patch }); } };
}
