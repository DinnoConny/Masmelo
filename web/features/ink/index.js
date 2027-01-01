// Tinta: el tipo 'stroke', los pinceles y la herramienta 'brush'.

import { STRIDE } from '../../core/geom.js';
import { clamp, newId } from '../../core/util.js';
import { BRUSHES, LAW, specOf, isMask } from './brushes.js';
import { createRenderer } from './render.js';
import { createKind, centerline, halfWidth } from './kind.js';
import { createLive } from './live.js';
import { Sieve, decimals } from './tracer.js';
import { createPredictor } from './predict.js';
import { createEncoder } from './encode.js';

const STILL = 4;            // px que puede temblar la mano al mantener
const SMOOTH = 0.25;        // de fábrica: quita el temblor sin redondear la letra pequeña

export function install(app) {
  const { doc, view, scene, ui, prefs, brushes, tools, hooks, kinds, events } = app;
  const renderer = createRenderer({ dpr: () => scene.dpr });
  const live = createLive({ scene, renderer, view, events, prefs, stage: app.stage });
  kinds.register('stroke', createKind(renderer));
  for (const { markup, ...b } of BRUSHES) { ui.registerIcon(b.icon, markup); brushes.register(b); }
  // Una vez: las ranuras que seguían con el suavizado de la primera versión pasan al nuevo.
  if (!prefs.get('inkSmooth', false)) {
    prefs.set('inkSmooth', true);
    app.style.slots.forEach((s, i) => { if (s.smoothing === 0.35 && brushes.get(s.brush)?.defaults.smoothing === SMOOTH) app.style.setSlot(i, { smoothing: SMOOTH }); });
  }

  const activeStyle = () => {
    const s = app.style.get();
    return s.tool === 'brush' && s.brush ? s : { ...s, brush: 'pen', size: 3, opacity: 1, smoothing: SMOOTH };
  };

  // ── Colocación en capas ──────────────────────────────────────────────────
  /** Pone el trazo en la capa de su familia. */
  function place(tx, item) {
    const b = brushes.get(item.brush);
    return tx.put(item.layer || !b ? item : { ...item, layer: doc.layerFor(tx, b.family, b.familyName) });
  }
  /** Capa donde caerá un trazo nuevo, o null si habrá que crearla. */
  function target(brushId) {
    const b = brushes.get(brushId);
    if (!b || !doc.settings.autoLayers) return doc.activeLayer;
    const found = doc.layers.find((l) => l.auto === b.family && !l.locked);
    if (found) return found;
    const only = doc.layers[0];
    return doc.layers.length === 1 && !only.auto && !doc.list(only.id).length && !only.locked ? only : null;
  }
  function blocked(layer) {
    if (!layer || (!layer.locked && layer.visible)) return false;
    ui.toast(`La capa «${layer.name}» está ${layer.locked ? 'bloqueada' : 'oculta'}`, {
      action: layer.locked ? 'Desbloquear' : 'Mostrar',
      run: () => doc.commit(layer.locked ? 'Desbloquear capa' : 'Mostrar capa', (tx) => tx.layers(doc.layers.map((l) => (l.id === layer.id ? { ...l, locked: false, visible: true } : l)))),
    });
    return true;
  }

  function make({ points, ...style }) {
    const base = activeStyle(), brush = style.brush ?? (isMask(base.brush) ? 'pen' : base.brush);
    return {
      type: 'stroke', color: base.color, opacity: base.opacity, size: base.size, smoothing: base.smoothing,
      unit: 1 / view.zoom, ink: LAW, ...style, brush, points,
    };
  }

  // ── Trazo en curso ───────────────────────────────────────────────────────
  function createSession(style, start) {
    const unit = 1 / view.zoom, brush = brushes.get(style.brush);
    const ctx = { brush, style, start };
    const filters = hooks.strokeFilters.map((f) => { try { return f(ctx); } catch (err) { console.error('[filtro de trazo]', err); return null; } }).filter(Boolean);
    const exact = filters.some((f) => f.exact);              // cuadrícula y guías: esquinas vivas
    const layer = target(style.brush), spec = specOf(style.brush);
    const proto = { id: newId(), type: 'stroke', brush: style.brush, color: style.color, opacity: style.opacity, size: style.size, smoothing: exact ? 0 : style.smoothing, unit, ink: LAW };
    const sieve = new Sieve(unit), points = [];
    const mixed = !!spec.composite && !!layer;
    const session = live.begin(proto, spec, { layers: mixed ? () => [layer.id] : null, pen: start.pointerType === 'pen' });
    const respond = (p) => app.features.settings?.pressure?.(p) ?? (prefs.get('pressure', true) ? p : 0.5);
    const encode = createEncoder({ t0: start.time, digits: decimals(unit), respond, tilt: prefs.get('tilt', true) });
    const predictor = filters.length || mixed ? null : createPredictor(unit);     // con filtros la punta debe quedarse donde mandan
    let shape = null, holdTimer = 0, aheadTimer = 0, anchor = [start.sx, start.sy], moved = false, last = start, drawn = 0;

    const filtered = (ev) => filters.reduce((e, f) => f.point?.(e) ?? e, ev);
    const flatten = (pts) => { points.length = drawn; for (const v of pts) points.push(v); return points; };
    /** Puntos hasta ahora. El pendiente va al final y se retira en la siguiente entrada: no se copia el trazo en cada cuadro. */
    const all = () => (shape ? shape.points : flatten(sieve.rest));
    function take(ev, predicted) {
      const fixed = [];
      for (const e of ev.coalesced?.length ? ev.coalesced : [ev]) {
        predictor?.push(e);
        for (const v of sieve.add(encode(filtered(e)))) fixed.push(v);
      }
      flatten(fixed); drawn = points.length;
      const guess = !predictor ? [] : predicted.length ? predicted.filter((p) => p.time - ev.time <= 24).slice(0, 3) : predictor.ahead();
      const ahead = guess.flatMap((p) => encode(p, false));
      session.add(fixed, sieve.rest, ahead);
      clearTimeout(aheadTimer);
      if (ahead.length) aheadTimer = setTimeout(session.dropAhead, 40);
    }
    function hold() {
      if (!moved || shape || !prefs.get('shapeHold', true)) return;
      const pts = all().slice();
      if (pts.length < 3 * STRIDE) return;
      for (const f of hooks.holdShapes) {
        let r = null;
        try { r = f(pts, { ...ctx, event: last }); } catch (err) { console.error('[forma]', err); }
        if (!r?.points?.length) continue;
        shape = { points: r.points, adjust: r.adjust?.bind(r) };
        session.replace({ ...proto, smoothing: 0 }, r.points);
        scene.touchOverlay();
        return;
      }
    }
    const arm = () => { clearTimeout(holdTimer); holdTimer = setTimeout(hold, prefs.get('shapeHoldMs', 500)); };
    take(start, []);

    return {
      get last() { return last; }, style, ctx, points: all, filtered: filters.length > 0,
      move(ev) {
        last = ev;
        if (shape) {
          const next = shape.adjust?.(ev);
          if (next?.length) { shape.points = next; session.replace({ ...proto, smoothing: 0 }, next); }
          return;
        }
        if (Math.hypot(ev.sx - anchor[0], ev.sy - anchor[1]) > STILL) { anchor = [ev.sx, ev.sy]; moved = true; arm(); }
        take(ev, ev.predicted ?? []);
      },
      finish(ev) {
        clearTimeout(holdTimer); clearTimeout(aheadTimer);
        if (!shape && ev && Math.hypot(ev.sx - last.sx, ev.sy - last.sy) > 0.5) take({ ...ev, pressure: 0, coalesced: null }, []);
        let pts = all().slice();
        const own = pts;
        if (!shape) pts = filters.reduce((p, f) => f.finish?.(p) ?? p, pts);
        const item = { ...proto, points: pts, ...(shape ? { smoothing: 0 } : {}) }, same = pts === own && !shape;
        if (same) session.close();
        const ready = layer && (layer.auto === brush?.family || !doc.settings.autoLayers);
        if (ready) item.layer = layer.id;
        if (mixed && !same) session.end();
        doc.commit('Trazo', (tx) => {
          const saved = place(tx, item);
          if (!same) return;
          session.adopt(saved);
          if (mixed) {
            const { layers, rect } = session.pending;
            if (layers.includes(saved.layer)) scene.already([saved.id], scene.finishBlend(saved, rect) ? null : rect);
            session.end();
          }
        });
        if (!mixed) session.end({ wait: true });
      },
      cancel() { clearTimeout(holdTimer); clearTimeout(aheadTimer); session.end({ cancelled: true }); },
    };
  }

  // ── Sobre el lienzo: anillo del tamaño y medida ──────────────────────────
  let session = null, hover = null, label = null;
  function measured() {
    for (const f of hooks.strokeLabels) { try { const text = f(session.points(), session.ctx); if (text) return text; } catch (err) { console.error('[medida del trazo]', err); } }
    return null;
  }
  /** Solo se repinta la capa de controles si hay algo que mover en ella. */
  function follow() {
    const was = label;
    label = hooks.strokeLabels.length ? measured() : null;
    if (was || label || session.filtered) scene.touchOverlay();
  }
  scene.overlay('ink-ring', (ctx) => {
    if (session || !hover || hover.pointerType === 'touch' || tools.active?.id !== 'brush') return;
    const at = hover, st = activeStyle();
    const r = st.brush === 'wire' ? st.size / 2 : (st.size * view.zoom) / 2;
    if (r < 3 || st.brush === 'fill') return;
    for (const [w, color] of [[3, 'rgba(255,255,255,.7)'], [1.2, 'rgba(34,32,31,.85)']]) {
      ctx.beginPath(); ctx.arc(at.sx, at.sy, r, 0, Math.PI * 2); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke();
    }
  });
  scene.overlay('ink-label', (ctx) => {
    if (!session || !label) return;
    const text = label;
    ctx.font = '600 13px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(text).width + 20, { sx, sy } = session.last;
    const x = clamp(doc.settings.units?.showSide === 'left' ? sx - 22 - w : sx + 22, 6, view.w - w - 6), y = clamp(sy - 48, 62, view.h - 34);
    ctx.fillStyle = '#2a2a29'; ctx.beginPath(); ctx.roundRect(x, y, w, 28, 10); ctx.fill();
    ctx.fillStyle = '#f1f0ee'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 10, y + 14.5);
  });
  app.stage.addEventListener('pointerleave', () => { hover = null; scene.touchOverlay(); });
  events.on('style:change', () => scene.touchOverlay());

  tools.register({
    id: 'brush', name: 'Pincel', icon: 'brush', menu: true, description: 'Dibuja con el pincel de la rueda',
    uses: { size: true, opacity: true, smoothing: true, color: true },
    onDown(ev) {
      const st = activeStyle();
      if (isMask(st.brush) || blocked(target(st.brush))) return;
      label = null; session = createSession(st, ev); scene.touchOverlay();
    },
    onMove(ev) { if (session) { session.move(ev); hover = ev; follow(); } },
    onUp(ev) { const s = session; session = null; s?.finish(ev); scene.touchOverlay(); },
    onCancel() { const s = session; session = null; s?.cancel(); scene.touchOverlay(); },
    onHover(ev) { hover = ev; scene.touchOverlay(); },
    deactivate() { hover = null; scene.touchOverlay(); },
  });

  return {
    make, place,
    path: (item) => renderer.outlinePath(item),
    /** Semigrosor en el punto i de item.points. */
    halfWidth,
    /** Puntos con el suavizado ya aplicado; con smoothing 0 dibujan la misma línea. */
    centerline: (item) => centerline(renderer, item),
  };
}
