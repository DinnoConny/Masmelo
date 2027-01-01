// Cuadrículas, ajuste de trazos y panel Precisión.
import { STRIDE, inflate } from '../../core/geom.js';
import { normalize, defaultVps, vanishing, nearestNode, snapStep, horizonLine, clipLine } from './lattice.js';
import { createWalk, joinEnd, pullEnd, nearestPoint } from './snap.js';
import { paintGrid, inkFor } from './paint.js';
import { createPanel } from './panel.js';
import { installIcons, gridShortcuts, gridOptions, snapOptions } from './options.js';

const SNAP_PX = 14, HIT_PX = 24, DEG = 180 / Math.PI;

export function install(app) {
  const { doc, view, scene, ui, events } = app, { h } = ui;
  let draft = null, editing = false, mark = null, cache = null, cacheKey = null;

  function cfg() {
    const src = draft ?? doc.settings.grid;
    if (src !== cacheKey || !cache) { cache = normalize(src); cacheKey = src; }
    return cache;
  }
  /** Cambio a la vista, sin guardar todavía (deslizadores, asas). */
  function setDraft(patch) { draft = { ...cfg(), ...patch }; scene.touchPaper(); scene.touchOverlay(); }
  function save(patch = {}, rebuild = false) {
    const next = { ...cfg(), ...patch };
    draft = null;
    doc.commit('Cuadrícula', (tx) => tx.settings({ grid: next }), { undo: false });
    if (rebuild) gridRow.refresh();
  }
  const visibleWorld = () => view.visible();

  // ---- pintado -------------------------------------------------------------
  const paint = (ctx, env) => { const c = cfg(); if (c.on) paintGrid(ctx, env, c, doc.settings.artboard); };
  let off = scene.underlay('20-grid', paint);
  // Los fondos se pintan en orden de registro: la cuadrícula va después del papel.
  events.on('app:ready', () => { off(); off = scene.underlay('20-grid', paint); });

  // ---- panel ---------------------------------------------------------------
  installIcons(ui);
  const { panel, addRow, sync } = createPanel({ ui });
  const withVps = (type, c = cfg()) => {
    const need = vanishing(type);
    return need > c.vp.length ? [...c.vp, ...defaultVps(visibleWorld()).slice(c.vp.length)] : c.vp;
  };
  const measure = () => app.features.measure;
  const gridApi = {
    cfg, draft: setDraft, save,
    type(type) { save({ type, on: true, vp: withVps(type) }, true); },
    editing: () => editing, edit: (v) => { setEditing(v); gridRow.refresh(); },
    centre() { const c = cfg(), r = visibleWorld(); save({ x: r.x + r.w / 2, y: r.y + r.h / 2, vp: vanishing(c.type) ? defaultVps(r) : c.vp, on: true }); },
    artboard: () => doc.settings.artboard,
    ink: () => inkFor(doc.settings.background),
    format: (v) => measure()?.format?.(v) ?? `${Math.round(v * 10) / 10} px`,
    parse: (t) => { const v = measure()?.parse?.(t); return v > 0 ? v : parseFloat(t); },
    async pickColor(anchor) {
      const value = cfg().color ?? gridApi.ink(), color = app.features.color;
      if (color?.open) {
        color.open(anchor, { value, onInput: (v) => setDraft({ color: v }), onChange: (v) => { anchor.firstChild.style.background = v; save({ color: v }); } });
        return;
      }
      const input = h('input', { type: 'color', value, style: { position: 'fixed', opacity: 0 }, oninput: () => setDraft({ color: input.value }), onchange: () => { save({ color: input.value }, true); input.remove(); } });
      anchor.append(input); input.click();
    },
  };
  function showGrid(on) {
    save({ on, vp: withVps(cfg().type) });
    if (!on) setEditing(false);
  }
  function toggleType(type) {
    if (cfg().on && cfg().type === type) showGrid(false);
    else gridApi.type(type);
  }
  const gridRow = addRow({
    id: 'grid', order: 10, label: 'Cuadrícula', get: () => cfg().on,
    set: showGrid, options: () => gridOptions(ui, gridApi), shortcuts: gridShortcuts(ui, cfg, toggleType),
  });
  function saveSnap(patch) {
    const c = cfg(), snap = { ...c.snap, on: true, ...patch };
    if (!snap.grid && !snap.align && !snap.keyPoints && !snap.autocomplete) snap.on = false;
    save({ snap, on: c.on || (!!snap.grid && snap.on) });
  }
  const snapRow = addRow({
    id: 'snap', order: 20, label: 'Ajuste', get: () => cfg().snap.on,
    set(on) { const s = cfg().snap; saveSnap({ on, grid: s.grid || (on && !s.align && !s.keyPoints) }); },
    options: () => snapOptions(ui, { cfg, saveSnap }),
  });
  const refresh = () => { gridRow.refresh(); snapRow.refresh(); };
  let known = doc.settings.grid, board = doc.settings.artboard;
  events.on('doc:change', ({ meta }) => {
    if (!meta) return;
    if (doc.settings.grid !== known) {
      const changedType = known?.type !== doc.settings.grid?.type;
      known = doc.settings.grid; sync();
      if (changedType) snapRow.refresh();
    }
    if (!!board !== !!doc.settings.artboard) gridRow.refresh();
    board = doc.settings.artboard;
  });
  events.on('doc:load', () => { draft = null; known = doc.settings.grid; setEditing(false); refresh(); });

  // ---- edición en el lienzo ------------------------------------------------
  const done = h('div.grid-done', { 'data-ui': '', hidden: true }, h('span', {}, 'Arrastra el origen, el giro o los puntos de fuga'),
    h('button.btn.primary', { type: 'button', onclick: () => gridApi.edit(false) }, 'Listo'));
  ui.layer.append(done);
  function setEditing(v) {
    if (v && !cfg().on) save({ on: true, vp: withVps(cfg().type) });
    editing = v; done.hidden = !v;
    scene.overlay('grid-handles', v ? paintHandles : null);
  }
  /** Asas en pantalla. Las que quedan fuera se acercan al borde y se arrastran igual. */
  function handles() {
    const c = cfg(), n = vanishing(c.type), out = [];
    const edge = ([x, y]) => [Math.min(view.w - 30, Math.max(30, x)), Math.min(view.h - 30, Math.max(86, y))];
    const put = (id, p, extra) => { const q = edge(p); out.push({ id, x: q[0], y: q[1], outside: Math.hypot(q[0] - p[0], q[1] - p[1]) > 1, ...extra }); };
    c.vp.slice(0, n).forEach((p, i) => put(`vp${i}`, view.toScreen(...p), { vp: i }));
    if (!n) put('origin', view.toScreen(c.x, c.y), {});
    const o = n ? null : out[out.length - 1];
    if (o) { const a = c.angle / DEG + view.rot; out.push({ id: 'angle', x: o.x + Math.cos(a) * 92, y: o.y + Math.sin(a) * 92, from: o }); }
    return out;
  }
  function paintHandles(ctx) {
    const c = cfg();
    const hz = vanishing(c.type) && horizonLine(c);
    if (hz) {
      const [x, y] = view.toScreen(hz[0], hz[1]), [x2, y2] = view.toScreen(hz[0] + hz[2], hz[1] + hz[3]), l = Math.hypot(x2 - x, y2 - y) || 1;
      const s = clipLine(x, y, (x2 - x) / l, (y2 - y) / l, { x: 0, y: 0, w: view.w, h: view.h });
      if (s) { ctx.strokeStyle = '#d9776a'; ctx.globalAlpha = 0.7; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
    }
    for (const k of handles()) {
      if (k.from) { ctx.strokeStyle = '#d9776a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(k.from.x, k.from.y); ctx.lineTo(k.x, k.y); ctx.stroke(); }
      const r = k.id === 'angle' ? 8 : 12;
      ctx.beginPath(); ctx.arc(k.x, k.y, r, 0, 7);
      ctx.fillStyle = k.outside ? '#f0b6ac' : '#ffffff'; ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 6; ctx.fill(); ctx.shadowBlur = 0;
      ctx.strokeStyle = '#d9776a'; ctx.lineWidth = 2; ctx.stroke();
      if (k.vp != null) { ctx.fillStyle = '#33201c'; ctx.font = '600 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(k.vp + 1, k.x, k.y + 0.5); }
      else if (k.id === 'origin') { ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(k.x - 6, k.y); ctx.lineTo(k.x + 6, k.y); ctx.moveTo(k.x, k.y - 6); ctx.lineTo(k.x, k.y + 6); ctx.stroke(); }
    }
  }
  app.input.intercept((ev) => {
    if (!editing) return null;
    const k = handles().map((p) => ({ ...p, d: Math.hypot(p.x - ev.sx, p.y - ev.sy) })).sort((a, b) => a.d - b.d)[0];
    if (!k || k.d > HIT_PX) return null;
    const base = cfg();
    return {
      onMove(e) {
        const dx = e.x - ev.x, dy = e.y - ev.y;
        if (k.vp != null) setDraft({ vp: base.vp.map((p, i) => (i === k.vp ? [p[0] + dx, p[1] + dy] : p)) });
        else if (k.id === 'origin') setDraft({ x: base.x + dx, y: base.y + dy });
        else {
          const [wx, wy] = view.toWorld(k.from.x, k.from.y);
          let a = Math.atan2(e.y - wy, e.x - wx) * DEG;
          const near = Math.round(a / 45) * 45;
          if (Math.abs(a - near) < 3) a = near;
          setDraft({ angle: Math.round((((a + 540) % 360) - 180) * 10) / 10 });
        }
      },
      onUp: () => { if (draft) save({}, true); },
      onCancel: () => { draft = null; scene.touchPaper(); scene.touchOverlay(); },
    };
  }, 20);

  // ---- ajuste ----------------------------------------------------------------
  function keyPointsNear(x, y, tol, exclude) {
    const { activeLayerOnly } = cfg().snap, area = inflate({ x, y, w: 0, h: 0 }, tol), out = [];
    for (const layer of activeLayerOnly ? [doc.activeLayer] : doc.layers) {
      if (!layer.visible) continue;
      for (const it of doc.list(layer.id)) if (!exclude?.has(it.id) && app.kinds.intersects(it, area)) out.push(...app.kinds.keyPoints(it));
    }
    return out;
  }
  function catchAt(p) {
    const mine = mark = { p };
    scene.overlay('grid-mark', (ctx) => {
      const [x, y] = view.toScreen(...mine.p);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; ctx.globalAlpha = 0.7; ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#d9776a'; ctx.lineWidth = 2; ctx.globalAlpha = 1; ctx.stroke();
    });
    setTimeout(() => { if (mark === mine) { mark = null; scene.overlay('grid-mark', null); } }, 450);
    return p;
  }
  const findKey = (x, y, exclude) => { const tol = SNAP_PX / view.zoom; return nearestPoint(keyPointsNear(x, y, tol, exclude), x, y, tol); };
  const stepNow = () => snapStep(cfg(), view.zoom);

  /** Punto ajustado para otros módulos. Por defecto no se engancha a lo que está seleccionado. */
  function snapPoint(x, y, { exclude = new Set(app.selection.ids) } = {}) {
    const c = cfg(), s = c.snap;
    if (!s.on) return [x, y];
    const key = s.keyPoints && findKey(x, y, exclude);
    if (key) return catchAt([...key]);
    if (s.grid && c.on) {
      const n = nearestNode(c, x, y, stepNow());
      if (Math.hypot(n[0] - x, n[1] - y) <= SNAP_PX / view.zoom) return catchAt(n);
    }
    return [x, y];
  }

  app.hooks.strokeFilters.push((ctx) => {
    const c = cfg(), s = c.snap, { start } = ctx;
    if (!s.on || app.features.guides?.captures?.(start.x, start.y)) return null;
    if (!((s.grid && c.on) || s.align || s.keyPoints || s.autocomplete)) return null;
    const px = 1 / view.zoom, key = s.keyPoints && findKey(start.x, start.y);
    if (key) catchAt(key);
    const origin = key ? Object.assign([...key], { fixed: true }) : [start.x, start.y];
    const walk = createWalk(c, origin, { step: stepNow(), px });
    const endKey = (x, y) => {
      if (!s.keyPoints && !s.autocomplete) return null;
      return findKey(x, y);
    };
    if (walk) {
      return {
        exact: true,
        point(ev) { const [x, y] = walk.move(ev.x, ev.y); return { ...ev, x, y }; },
        finish(points) {
          let pairs = walk.finish();
          const end = pairs[pairs.length - 1], first = pairs[0];
          if (pairs.length > 1) {
            const close = s.autocomplete && pairs.length > 2 && Math.hypot(end[0] - first[0], end[1] - first[1]) <= SNAP_PX * px ? first : null;
            const k = close ?? endKey(...end);
            if (k && (k[0] !== end[0] || k[1] !== end[1])) pairs = joinEnd(pairs, catchAt([...k]));
          }
          return fromPairs(pairs, points);
        },
      };
    }
    // Trazo libre con extremos enganchados.
    const dx = key ? key[0] - start.x : 0, dy = key ? key[1] - start.y : 0, span = Math.hypot(dx, dy) * 5;
    let walked = 0, lx = start.x, ly = start.y;
    return {
      point(ev) {
        if (!span) return ev;
        walked += Math.hypot(ev.x - lx, ev.y - ly); lx = ev.x; ly = ev.y;
        const w = Math.max(0, 1 - walked / span);
        return w ? { ...ev, x: ev.x + dx * w, y: ev.y + dy * w } : ev;
      },
      finish(points) {
        const n = points.length;
        if (n < 3 * STRIDE) return points;
        const k = endKey(points[n - STRIDE], points[n - STRIDE + 1]);
        return k ? pullEnd(points.slice(), catchAt([...k]), STRIDE) : points;
      },
    };
  });

  app.commands.register({
    id: 'grid.toggle', title: 'Mostrar u ocultar la cuadrícula', group: 'Precisión', keys: ['g'],
    run: () => showGrid(!cfg().on),
  });
  app.commands.register({ id: 'grid.dots', title: 'Mostrar u ocultar la hoja punteada', group: 'Precisión', keys: ['alt+g'], run: () => toggleType('dot') });
  app.commands.register({ id: 'grid.snap', title: 'Activar o quitar el ajuste', group: 'Precisión', keys: ['shift+g'], run() { const on = !cfg().snap.on; saveSnap({ on }); ui.toast(on ? 'Ajuste activado' : 'Ajuste desactivado', { ms: 1400 }); } });
  app.commands.register({ id: 'grid.edit', title: 'Editar la cuadrícula en el lienzo', group: 'Precisión', run: () => gridApi.edit(!editing) });
  app.commands.register({ id: 'grid.panel', title: 'Abrir o cerrar Precisión', group: 'Precisión', run: () => panel.toggle() });

  return { panel, addRow, snapPoint, settings: cfg, set: (patch) => { save(patch); refresh(); } };
}

/** Vértices → puntos de trazo con la presión media del original. */
function fromPairs(pairs, points) {
  let p = 0, n = 0;
  for (let i = 2; i < points.length; i += STRIDE) if (points[i] > 0) { p += points[i]; n++; }
  const pressure = n ? p / n : 0.5, t0 = points[5] ?? 0, t1 = points[points.length - 1] ?? 0, last = Math.max(1, pairs.length - 1);
  return pairs.flatMap(([x, y], i) => [x, y, pressure, points[3] ?? 0, points[4] ?? 0, t0 + ((t1 - t0) * i) / last]);
}
