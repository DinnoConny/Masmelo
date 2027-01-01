// Empujar: deforma los trazos con un pincel de caída suave.

import { STRIDE, boundsOfPoints, inflate, intersects } from '../../core/geom.js';
import { displace, field, resample, smooth } from './push.js';
import { createBar } from './bar.js';

const DEFAULT_SIZE = 80, TICK = 24;

export function install(app) {
  const { doc, kinds, scene, view, prefs, style, tools, ui } = app;
  ui.registerIcon('nudge', '<path d="M4 7.500c4 0 4.500 9 8 9s4-9 8-9"/><path d="M12 3.500v7.500M9 8.300l3 3 3-3"/>');

  const option = (key, fallback = false) => prefs.get(`nudge.${key}`, fallback);
  const isOwn = () => style.get().tool === 'nudge';
  const size = () => (isOwn() ? style.get().size : prefs.get('nudge.size', DEFAULT_SIZE));
  const setSize = (v) => { if (isOwn()) style.set({ size: v }); else prefs.set('nudge.size', v); };
  const isMask = (it) => !!(app.brushes.get(it.brush)?.mask ?? /^mask/.test(it.brush ?? ''));
  const radius = () => Math.max(size() / 2, 1 / view.zoom);

  function* candidates(box) {
    const active = doc.activeLayer.id;
    for (const layer of doc.layers) {
      if (!layer.visible || layer.locked || (option('activeOnly') && layer.id !== active)) continue;
      for (const it of doc.list(layer.id)) {
        if (it.locked || isMask(it)) continue;
        const box2 = work.get(it.id)?.box ?? kinds.bounds(it);
        if (intersects(box2, box)) yield it;
      }
    }
  }

  let cursor = null;
  const showCursor = (ev) => { cursor = ev && ev.pointerType !== 'touch' ? ev : null; scene.touchOverlay(); };
  const paintCursor = (ctx) => {
    if (!cursor) return;
    const r = radius() * view.zoom;
    for (const [w, color, dash] of [[3, 'rgba(255,255,255,.7)', []], [1.3, '#22201f', [5, 4]]]) {
      ctx.beginPath(); ctx.setLineDash(dash); ctx.arc(cursor.sx, cursor.sy, r, 0, Math.PI * 2); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke();
    }
  };

  // work: id → { item original, now: versión provisional, points (mutables), box, changed }
  let work = null, at = null, timer = 0, rejected = null;
  function start(item) {
    if (item.points) {
      const points = item.points.slice(), n = points.length;
      // El área se cierra explícitamente para que también se pueda doblar ese lado.
      if (item.brush === 'fill' && (points[0] !== points[n - STRIDE] || points[1] !== points[n - STRIDE + 1])) points.push(...points.slice(0, STRIDE));
      return { item, now: item, points, box: kinds.bounds(item), changed: false };
    }
    return { item, now: item, points: null, box: kinds.bounds(item), changed: false };
  }
  function bend(entry, mode, brush) {
    if (!entry.points) {
      const next = mode === 'smooth' ? null : kinds.warp(entry.now, field(mode, brush));
      if (!next) { if (mode !== 'smooth') rejected.add(entry.item.id); return false; }
      entry.now = next; entry.box = kinds.bounds(next);
      return true;
    }
    const denser = mode === 'smooth' ? entry.points : resample(entry.points, brush, Math.max(brush.r / 6, 1 / view.zoom));
    if (denser !== entry.points) {
      // Más puntos cambiarían el suavizado: se fija antes la forma que se está viendo.
      const shape = entry.now.smoothing && !entry.changed ? app.features.ink?.centerline?.(entry.item) : null;
      if (shape) { entry.now = { ...entry.now, smoothing: 0 }; entry.points = resample([...shape], brush, brush.r / 6); } else entry.points = denser;
    }
    if (!(mode === 'smooth' ? smooth(entry.points, brush) : displace(entry.points, field(mode, brush)))) return false;
    entry.now = { ...entry.now, points: null };
    entry.box = inflate(boundsOfPoints(entry.points), entry.item.size);
    return true;
  }
  const inOrder = (map) => {
    const rank = new Map(doc.layers.map((l, i) => [l.id, i]));
    return new Map([...map].sort(([, a], [, b]) => rank.get(a.item.layer) - rank.get(b.item.layer) || a.item.z - b.item.z));
  };
  function step(x, y, dx, dy) {
    const brush = { x, y, r: radius(), dx, dy, force: option('force', 0.8) }, mode = option('mode', 'push');
    let fresh = false;
    for (const item of candidates({ x: x - brush.r, y: y - brush.r, w: brush.r * 2, h: brush.r * 2 })) {
      if (rejected.has(item.id)) continue;
      const entry = work.get(item.id) ?? start(item);
      if (!bend(entry, mode, brush)) continue;
      entry.changed = true;
      if (!work.has(item.id)) { work.set(item.id, entry); fresh = true; }
    }
    if (fresh) { work = inOrder(work); scene.setHidden(work.keys()); }
    scene.touchLive();
  }
  /** Divide los saltos grandes: cada paso mueve como mucho un cuarto del radio. */
  function travel(x, y) {
    const dx = x - at[0], dy = y - at[1], n = Math.min(200, Math.ceil(Math.hypot(dx, dy) / (radius() / 4)));
    for (let i = 0; i < n; i++) step(at[0] + (dx * i) / n, at[1] + (dy * i) / n, dx / n, dy / n);
    at = [x, y];
  }
  const current = (entry) => (entry.points ? (entry.now.points ? entry.now : (entry.now = { ...entry.now, points: entry.points.slice() })) : entry.now);
  const paintWork = (ctx, env) => {
    for (const entry of work.values()) {
      const item = current(entry);
      if (isMask(item)) continue;
      ctx.globalCompositeOperation = kinds.composite(item);
      kinds.draw(ctx, item, env);
    }
  };
  function finish(keep) {
    if (!work) return;
    const done = work;
    clearInterval(timer);
    scene.painter('nudge', null);
    if (keep && done.size) {
      doc.commit('Empujar', (tx) => { for (const entry of done.values()) if (doc.get(entry.item.id) === entry.item) tx.put(current(entry)); });
    }
    work = null;
    scene.setHidden([]);
  }

  const bar = createBar(app, { option, size, setSize });
  tools.register({
    id: 'nudge', name: 'Empujar', icon: 'nudge', menu: true, holdable: false, cursor: 'none',
    description: 'Empuja, atrae o alisa la forma de los trazos sin volver a dibujarlos.',
    uses: { size: true, opacity: false, smoothing: false, color: false }, defaults: { size: DEFAULT_SIZE },
    activate() { scene.overlay('nudge', paintCursor); },
    deactivate() { finish(false); cursor = null; scene.overlay('nudge', null); },
    onHover: showCursor,
    onDown(ev) {
      work = new Map(); rejected = new Set(); at = [ev.x, ev.y];
      scene.painter('nudge', paintWork); showCursor(ev);
      // Atraer, repeler y alisar siguen actuando con el lápiz quieto.
      if (option('mode', 'push') !== 'push') { step(ev.x, ev.y, 0, 0); timer = setInterval(() => step(at[0], at[1], 0, 0), TICK); }
    },
    onMove(ev) {
      if (!work) return;
      if (option('mode', 'push') === 'push') for (const e of ev.coalesced ?? [ev]) travel(e.x, e.y);
      else { at = [ev.x, ev.y]; step(ev.x, ev.y, 0, 0); }
      showCursor(ev);
    },
    onUp() { finish(true); },
    onCancel() { finish(false); },
  });
  return { bar: bar.el };
}
