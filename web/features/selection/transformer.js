// Caja de transformación: tiradores, arrastre en vivo y resaltado de lo seleccionado.

import { applyMatrix, translation, rotation, boundsOfPairs, inflate, intersects, pointInPolygon } from '../../core/geom.js';
import {
  frameCorners, orientedFrame, transformFrame, matrixAngle, resizeMatrix, magnetAngle, normalizeAngle, snapDelta, scaleAbout,
  isConvex, isParallelogram, affineFrom, perspective, linearize, layoutHandles, pickHandle,
} from './frame.js';

const SLOP = 4;
const MAX_BITMAP = 4096;
const LINE = '#c4746a', ACCENT = '#f0b6ac', INK = '#2a2a29';
const isMask = (app, it) => app.kinds.composite(it) === 'destination-out';

export function createTransformer(app, { opts, secondFinger, onChange }) {
  const { doc, scene, view, kinds, selection, prefs } = app;
  let frame = null, pivot = null, armed = new Set(), live = null;
  let lift = null, faded = false, muted = false;      // muted: sin resaltado porque se está dibujando
  let hiddenCount = 0, lastIds = '', hint = null, rebuild = 0;
  const angles = new WeakMap();                       // recuerda el giro de la caja; deshacer recupera el objeto y su ángulo

  const editable = (it) => !it.locked && !doc.layer(it.layer)?.locked;
  const targets = () => selection.items().filter(editable);
  const center = (f = frame) => [f.cx, f.cy];
  const snapPoint = () => { const g = app.features.grid?.snapPoint; return g ? (x, y) => g(x, y) ?? [x, y] : null; };
  const length = (v) => app.features.measure?.format?.(v) ?? `${Math.round(v * 10) / 10}`;

  // --- Caja ------------------------------------------------------------------------------------

  function computeFrame(items, angle) {
    const f = orientedFrame(items.map((it) => ({ outline: Math.abs(angle) < 1e-9 ? [] : kinds.outline(it), bounds: kinds.bounds(it) })), angle);
    return f && { ...f, w: Math.max(f.w, 1e-3), h: Math.max(f.h, 1e-3) };
  }
  /** Recalcula todo tras un cambio de selección o de documento. */
  function refresh(origin = null) {
    const items = selection.items();
    if (!items.length) {
      frame = pivot = null; armed.clear(); live = null; lastIds = ''; muted = false;
      syncLift(); scene.touchOverlay(); onChange();
      return;
    }
    const ids = selection.ids.slice().sort().join(), same = ids === lastIds;
    const sig = `${items.length}:${items[items.length - 1].id}`, known = angles.get(items[0]);
    const own = items.length === 1 && items[0].m ? matrixAngle(items[0].m) : 0;
    const angle = hint != null ? hint : known?.sig === sig ? known.angle : same && origin !== 'undo' && frame ? frame.angle : own;
    if (!same) { pivot = null; armed.clear(); muted = false; }
    else if (origin === 'undo') pivot = null;
    lastIds = ids;
    frame = computeFrame(items, angle);
    angles.set(items[0], { sig, angle });
    syncLift(); scene.touchOverlay(); onChange();
  }

  // --- Resaltado y copia en el lienzo vivo -----------------------------------------------------

  const shouldFade = () => selection.size > 0 && !muted && prefs.get('highlightSelection', true);

  function setHidden(ids) {
    if (!ids.length && !hiddenCount) return;
    hiddenCount = ids.length;
    scene.setHidden(ids);
  }
  function fade(on) {
    if (on === faded) return;
    faded = on;
    scene.setLayerAlpha(on ? () => 0.3 : null, 'selection');
  }
  /** Imagen de los elementos, a la resolución de la pantalla. */
  function bitmapOf(items, { masks = false } = {}) {
    let rect = kinds.boundsOf(items);
    if (!rect) return null;
    rect = inflate(rect, 2 / view.zoom);
    const want = view.zoom * scene.dpr;
    if (Math.max(rect.w, rect.h) * want > MAX_BITMAP) {          // muy ampliado: solo lo visible y alrededores
      const v = view.visible(), near = inflate(v, Math.max(v.w, v.h) * 0.4);
      if (intersects(near, rect)) {
        const x = Math.max(rect.x, near.x), y = Math.max(rect.y, near.y);
        rect = { x, y, w: Math.min(rect.x + rect.w, near.x + near.w) - x, h: Math.min(rect.y + rect.h, near.y + near.h) - y };
      }
    }
    const scale = Math.min(want, MAX_BITMAP / Math.max(rect.w, rect.h, 1e-6));
    if (scale === want && !view.rot) {                            // casa con los píxeles de la pantalla: sin emborronar
      const [sx, sy] = view.toScreen(rect.x, rect.y), [x, y] = view.toWorld(Math.floor(sx * scene.dpr) / scene.dpr, Math.floor(sy * scene.dpr) / scene.dpr);
      rect = { x, y, w: rect.w + rect.x - x, h: rect.h + rect.y - y };
    }
    const only = new Set(items.map((it) => it.id));
    if (masks) for (const id of new Set(items.map((it) => it.layer))) for (const it of doc.list(id)) if (isMask(app, it) && intersects(kinds.bounds(it), rect)) only.add(it.id);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(rect.w * scale)); canvas.height = Math.max(1, Math.ceil(rect.h * scale));
    scene.renderTo(canvas.getContext('2d'), { rect, scale, background: false, only });
    return { canvas, rect: { ...rect, w: canvas.width / scale, h: canvas.height / scale }, scale, want };
  }
  function raise(items, options) {
    const solid = items.filter((it) => !isMask(app, it));
    lift = { items: solid, all: items, options, bitmap: solid.length ? bitmapOf(solid, options) : null };
    setHidden(solid.map((it) => it.id));
    scene.painter('selection', paintLift);
  }
  function lower() {
    if (!lift) return;
    const old = lift;
    setHidden([]);
    const drop = () => { if (lift === old) { lift = null; scene.painter('selection', null); } };
    // Con muchos elementos la base se repinta por trozos: la copia espera a que termine.
    if (doc.size < 1200) drop(); else { old.fading = true; scene.settled().then(drop); }
  }
  function syncLift() {
    if (live) return;
    if (shouldFade()) { raise(selection.items(), { masks: true }); fade(true); }
    else { lower(); fade(false); }
  }
  function paintLift(ctx) {
    if (!lift) return;
    const shown = live ?? lift.final;
    if (shown?.exact) {
      const t = performance.now();
      for (const it of shown.exact) kinds.draw(ctx, it, { zoom: view.zoom * scene.dpr, asset: app.assets.bitmap, live: true, exporting: false, background: doc.settings.background });
      if (performance.now() - t > 9) lift.slow = true;            // demasiado trabajo por cuadro: sigue con la imagen
      return;
    }
    if (shown?.sketch) {
      ctx.lineCap = ctx.lineJoin = 'round';
      for (const { item, line } of shown.sketch) {
        ctx.strokeStyle = item.color ?? LINE; ctx.globalAlpha = item.opacity ?? 1; ctx.lineWidth = Math.max(item.size ?? 1, 1 / view.zoom);
        ctx.beginPath(); line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (item.type !== 'stroke') ctx.closePath(); ctx.stroke();
      }
      return;
    }
    const b = lift.bitmap;
    if (!b) return;
    if (shown?.m) ctx.transform(...shown.m);
    ctx.drawImage(b.canvas, b.rect.x, b.rect.y, b.rect.w, b.rect.h);
  }
  app.events.on('view:change', () => {
    if (!lift || live) return;
    clearTimeout(rebuild);
    rebuild = setTimeout(() => {
      if (!lift || live || lift.fading) return;
      const r = view.zoom * scene.dpr / lift.bitmap?.want;
      if (r > 1.05 || r < 0.6 || lift.bitmap?.scale < lift.bitmap?.want || Math.max(lift.bitmap?.canvas.width, lift.bitmap?.canvas.height) > MAX_BITMAP * 0.7) { lift.bitmap = bitmapOf(lift.items, lift.options); scene.touchLive(); }
    }, 140);
  });
  app.events.on('asset:ready', () => { if (lift && !live && !lift.fading && lift.items.some((it) => it.asset)) { lift.bitmap = bitmapOf(lift.items, lift.options); scene.touchLive(); } });
  app.events.on('prefs:change', ({ key }) => { if (key === 'highlightSelection' || key === '*') syncLift(); });

  // --- Aplicar ---------------------------------------------------------------------------------

  const move = (it, m, size) => kinds.transform(it, m, { size });
  const warp = (it, fn) => {
    const out = kinds.warp(it, fn);
    if (out) return out;
    const b = kinds.bounds(it);                                 // sin deformación libre: la mejor matriz en su centro
    return kinds.transform(it, linearize(fn, b.x + b.w / 2, b.y + b.h / 2), { size: false });
  };
  function commit(label, make, angle, options) {
    const items = targets();
    if (!items.length) return;
    hint = angle;
    try { doc.commit(label, (tx) => { for (const it of items) tx.put(make(it)); }, options); }
    finally { hint = null; }
  }
  /** Aplica una matriz a la selección en un solo paso de deshacer. */
  function apply(m, { size = opts.mode() !== 'stretch', label = 'Transformar', merge = null } = {}) {
    if (!frame || !targets().length) return;
    const at = pivot, next = transformFrame(frame, m);
    commit(label, (it) => move(it, m, size), next.angle, { merge });
    if (at) pivot = applyMatrix(m, ...at);
    scene.touchOverlay();
  }

  // --- Tiradores -------------------------------------------------------------------------------

  const layout = (quad = frameCorners(frame)) => {
    const out = layoutHandles(quad.map(([x, y]) => view.toScreen(x, y)), { viewport: { w: view.w, h: view.h, top: 56 } });
    if (opts.mode() === 'locked') out.handles = out.handles.filter((it) => it.type === 'rotate');
    const p = pivot ?? center();
    // El centro de una figura es el lugar natural para moverla.
    if (app.tools.active?.id !== 'edit' && (pivot || (out.roomy && !selection.items()[0]?.figure))) out.pivot = view.toScreen(...p);
    return out;
  };
  // Los conectores se ajustan por los extremos reales, incluso cuando la flecha
  // está girada o su cabeza sobresale de la línea.
  function endpoints() {
    if (opts.mode() === 'locked') return null;
    const items = live?.exact ?? selection.items();
    if (!items[0]?.connector || !items.every(editable)) return null;
    const points = app.features.objects?.endpoints?.(items);
    return points?.map((p, index) => {
      const [x, y] = view.toScreen(...(live?.m && !live.exact ? applyMatrix(live.m, ...p) : p));
      return { type: 'endpoint', x, y, index };
    });
  }
  /** Caja en pantalla que ocupan la selección y sus tiradores. */
  function screenBox() {
    if (!frame) return null;
    const l = layout();
    return inflate(boundsOfPairs([...l.quad, ...l.handles.map((it) => [it.x, it.y])]), 8);
  }
  const active = () => !!frame && targets().length > 0;

  /** Qué hay bajo el puntero: { handle }, { pivot: true }, { inside: true } o null. */
  function probe(ev) {
    if (!active()) return null;
    const ends = endpoints(), touch = ev.pointerType === 'touch';
    if (ends) {
      const handle = pickHandle(ends, ev.sx, ev.sy, touch ? 24 : 16);
      if (handle) return { handle };
      return selection.items().some((it) => kinds.hit(it, ev.x, ev.y, (touch ? 14 : 9) / view.zoom)) ? { inside: true } : null;
    }
    const l = layout();
    const handle = pickHandle(l.handles, ev.sx, ev.sy, touch ? 24 : 15);
    if (handle) return { handle };
    if (l.pivot && Math.hypot(l.pivot[0] - ev.sx, l.pivot[1] - ev.sy) < (touch ? 16 : 10)) return { pivot: true };
    return pointInPolygon(ev.sx, ev.sy, l.quad) ? { inside: true } : null;
  }

  function drag(ev0, { update, tap, label, slop = SLOP }) {
    let started = false, items = null, cost = 0, slow = false;
    const start = () => {
      started = true; items = targets();
      live = { m: null };
      raise(items, {});
      onChange();
    };
    const show = (ev) => {
      const next = update(ev);
      if (!next) return;
      const t = performance.now();
      slow ||= !!lift.slow;
      const fits = items.length <= 120 && lift.items.every((it) => (doc.layer(it.layer)?.opacity ?? 1) === 1);
      if (next.fn) {
        if (fits && !slow) next.exact = lift.items.map((it) => warp(it, next.fn));
        else next.sketch = lift.items.map((item) => ({ item, line: kinds.outline(item).map(([x, y]) => next.fn(x, y)) }));
      } else if (!next.exact && !next.rigid && fits && !slow) next.exact = lift.items.map((it) => move(it, next.m, next.size));
      cost = cost * 0.6 + (performance.now() - t) * 0.4;
      if (cost > 6) slow = true;
      live = next;
      scene.touchLive(); scene.touchOverlay();
    };
    const stop = () => { live = null; };
    return {
      onMove(ev) {
        if (!started) { if (Math.hypot(ev.sx - ev0.sx, ev.sy - ev0.sy) < slop) return; start(); }
        show(ev);
      },
      onUp(ev) {
        if (!started) { tap?.(ev); return; }
        if (live.endpoint) {
          show(ev);
          const done = live;
          live = null; lift.final = done;
          doc.commit(label, (tx) => done.exact.forEach((it) => tx.put(it)));
          scene.touchLive(); scene.touchOverlay(); onChange();
          return;
        }
        const done = live, at = pivot;
        if (!done.m && !done.fn) { stop(); syncLift(); onChange(); return; }
        const angle = done.fn ? 0 : transformFrame(frame, done.m).angle;
        live = null; lift.final = done;                         // la copia se queda en su sitio hasta que la base esté lista
        commit(label, done.fn ? (it) => warp(it, done.fn) : (it) => move(it, done.m, done.size), angle);
        if (at) pivot = done.fn ? done.fn(...at) : applyMatrix(done.m, ...at);
        scene.touchLive(); scene.touchOverlay(); onChange();
      },
      onCancel() { if (started) { stop(); syncLift(); scene.touchLive(); scene.touchOverlay(); onChange(); } },
    };
  }

  function startEndpoint(ev0, index) {
    const objects = app.features.objects, items = targets(), anchors = objects.anchors();
    const [x, y] = objects.endpoints(items)[1 - index];
    return drag(ev0, {
      label: 'Ajustar extremo',
      update(ev) {
        const anchor = ev.alt ? null : objects.nearest(anchors, ev);
        const p = anchor ? [anchor.x, anchor.y] : snapPoint()?.(ev.x, ev.y) ?? [ev.x, ev.y];
        if (Math.hypot(p[0] - x, p[1] - y) * view.zoom < 4) return null;
        const exact = objects.moveEnd(items, index, p, anchor);
        return exact?.length ? { exact, endpoint: { anchors, anchor } } : null;
      },
    });
  }

  function startMove(ev0, tap) {
    const f = frame, keys = [...frameCorners(f), center(f)];
    const few = targets();
    if (few.length <= 8) for (const it of few) keys.push(...kinds.keyPoints(it).slice(0, 12));
    return drag(ev0, {
      label: 'Mover', tap, slop: tap && ev0.pointerType === 'pen' ? 10 : SLOP,
      update(ev) {
        let dx = ev.x - ev0.x, dy = ev.y - ev0.y;
        if (ev.shift || secondFinger(ev)) { if (Math.abs(ev.sx - ev0.sx) > Math.abs(ev.sy - ev0.sy)) [dx, dy] = alongScreen(dx, dy, 0); else [dx, dy] = alongScreen(dx, dy, 1); }
        else { const snap = snapPoint(); if (snap) [dx, dy] = snapDelta(keys, dx, dy, snap); }
        return { m: translation(dx, dy), rigid: true, size: true };
      },
    });
  }
  // Recorta un desplazamiento al eje horizontal (0) o vertical (1) de la pantalla.
  function alongScreen(dx, dy, axis) {
    const a = -view.rot + (axis * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a), d = dx * c + dy * s;
    return [d * c, d * s];
  }
  function startRotate(ev0) {
    const f = frame, [px, py] = pivot ?? center(f), a0 = Math.atan2(ev0.y - py, ev0.x - px);
    return drag(ev0, {
      label: 'Girar',
      update(ev) {
        const turn = Math.atan2(ev.y - py, ev.x - px) - a0;
        const angle = magnetAngle(f.angle + turn, { strict: ev.shift || secondFinger(ev) });
        return { m: rotation(angle - f.angle, px, py), rigid: true, size: true, text: `${Math.round((normalizeAngle(angle) * 1800) / Math.PI) / 10}°`.replace('.', ',') };
      },
    });
  }
  function startResize(ev0, handle) {
    const f = frame, [hx, hy] = handle.dir, size = opts.mode() !== 'stretch';
    const grip = applyMatrix([...rotation(f.angle).slice(0, 4), f.cx, f.cy], (hx * f.w) / 2, (hy * f.h) / 2);
    return drag(ev0, {
      label: size ? 'Escalar' : 'Estirar',
      tap: handle.type === 'corner' ? () => toggleArmed(handle.index) : null,
      update(ev) {
        let p = [grip[0] + ev.x - ev0.x, grip[1] + ev.y - ev0.y];
        const snap = snapPoint();
        if (snap) p = snap(...p);
        const ratio = ev.shift || secondFinger(ev) || (handle.type === 'corner' && opts.proportional());
        const m = resizeMatrix(f, handle.dir, ...p, { ratio, anchor: ev.alt ? pivot ?? center(f) : null, minSize: 4 / view.zoom });
        const t = transformFrame(f, m);
        return { m, size, text: `${length(t.w)} × ${length(t.h)}` };
      },
    });
  }
  function toggleArmed(i) { if (armed.has(i)) armed.delete(i); else { armed.add(i); if (armed.size > 2) armed.delete([...armed][0]); } scene.touchOverlay(); }

  function startWarp(ev0) {
    const f = frame, quad = frameCorners(f), which = new Set(armed);
    let last = null;
    return drag(ev0, {
      label: which.size === 1 ? 'Distorsionar' : 'Inclinar',
      tap: () => toggleArmed(pickHandle(layout().handles, ev0.sx, ev0.sy, 30)?.index),
      update(ev) {
        let dx = ev.x - ev0.x, dy = ev.y - ev0.y;
        const snap = snapPoint();
        if (snap) [dx, dy] = snapDelta(quad.filter((_, i) => which.has(i)), dx, dy, snap);
        const q = quad.map(([x, y], i) => (which.has(i) ? [x + dx, y + dy] : [x, y]));
        if (!isConvex(q)) return last;
        last = isParallelogram(q, 1e-6 * (f.w + f.h))
          ? { m: affineFrom(quad.slice(0, 3), q.slice(0, 3)), size: false, quad: q }
          : { fn: perspective(f, q), quad: q };
        return last;
      },
    });
  }
  function startPivot(ev0) {
    const from = pivot ?? center();
    let moved = false;
    return {
      onMove(ev) {
        if (!moved && Math.hypot(ev.sx - ev0.sx, ev.sy - ev0.sy) < SLOP) return;
        moved = true;
        let p = [from[0] + ev.x - ev0.x, from[1] + ev.y - ev0.y];
        for (const q of [center(), ...frameCorners(frame)]) if (Math.hypot(q[0] - p[0], q[1] - p[1]) * view.zoom < 9) p = q;
        pivot = p; scene.touchOverlay();
      },
      onUp() { if (!moved) { pivot = null; scene.touchOverlay(); } },
      onCancel() { pivot = from; scene.touchOverlay(); },
    };
  }

  /** Empieza un gesto sobre la caja, o null si el punto queda fuera. */
  function grab(ev, { tap } = {}) {
    const hit = probe(ev);
    if (!hit) return null;
    if (hit.pivot) return startPivot(ev);
    if (hit.inside) return startMove(ev, tap);
    if (hit.handle.type === 'endpoint') return startEndpoint(ev, hit.handle.index);
    if (hit.handle.type === 'rotate') return startRotate(ev);
    if (hit.handle.type === 'corner' && armed.has(hit.handle.index)) return startWarp(ev);
    return startResize(ev, hit.handle);
  }

  // --- Dibujo de la caja -----------------------------------------------------------------------

  function drawBox(ctx) {
    if (!frame) return;
    const ends = endpoints();
    if (ends) {
      if (live?.endpoint) app.features.objects.drawAnchors(ctx, live.endpoint.anchors, live.endpoint.anchor);
      const links = (live?.exact ?? selection.items())[0].connector;
      for (const { x, y, index } of ends) {
        const bound = index ? links.b : links.a;
        ctx.beginPath(); ctx.arc(x, y, 7, 0, 2 * Math.PI);
        ctx.fillStyle = bound ? LINE : '#fff'; ctx.fill();
        ctx.lineWidth = 1.7; ctx.strokeStyle = INK; ctx.stroke();
        if (bound) { ctx.beginPath(); ctx.arc(x, y, 2.5, 0, 2 * Math.PI); ctx.fillStyle = '#fff'; ctx.fill(); }
      }
      return;
    }
    let quad = frameCorners(frame);
    if (live?.quad) quad = live.quad; else if (live?.m) quad = quad.map(([x, y]) => applyMatrix(live.m, x, y));
    const can = active(), at = pivot;
    if (live && pivot) pivot = live.fn ? live.fn(...pivot) : live.m ? applyMatrix(live.m, ...pivot) : pivot;
    const l = layout(quad);
    if (live?.m && !at && l.pivot) l.pivot = view.toScreen(...applyMatrix(live.m, frame.cx, frame.cy));
    pivot = at;
    const poly = (pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
    const knob = l.handles.find((it) => it.type === 'rotate');
    ctx.lineJoin = 'round';
    for (const [color, width] of [['rgba(255,255,255,.75)', 3.5], [LINE, 1.5]]) {
      ctx.strokeStyle = color; ctx.lineWidth = width;
      if (!can) ctx.setLineDash([5, 5]);
      poly(l.quad); ctx.stroke(); ctx.setLineDash([]);
      if (can && knob && !live?.quad) { ctx.beginPath(); ctx.moveTo(...knob.stem); ctx.lineTo(knob.x, knob.y); ctx.stroke(); }
    }
    if (!can) return;
    if (live && lift) drawMasks(ctx);
    const dot = (x, y, r, fill) => { ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 1.7; ctx.strokeStyle = INK; ctx.stroke(); };
    for (const it of l.handles) {
      if (it.type === 'corner') dot(it.x, it.y, armed.has(it.index) ? 9 : 7, armed.has(it.index) ? LINE : '#fff');
      else if (live?.quad) continue;
      else if (it.type === 'rotate') { dot(it.x, it.y, 8.5, ACCENT); ctx.beginPath(); ctx.arc(it.x, it.y, 3.6, -0.4, 4.1); ctx.lineWidth = 1.5; ctx.stroke(); }
      else {
        const a = Math.atan2(l.quad[1][1] - l.quad[0][1], l.quad[1][0] - l.quad[0][0]) + (it.dir[0] ? Math.PI / 2 : 0);
        ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(a);
        ctx.beginPath(); ctx.roundRect(-9, -3.5, 18, 7, 3.5); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.7; ctx.strokeStyle = INK; ctx.stroke(); ctx.restore();
      }
    }
    if (l.pivot && !live?.quad) {
      const [x, y] = l.pivot;
      for (const [color, width] of [['rgba(255,255,255,.85)', 4], [INK, 1.6]]) {
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.arc(x, y, 5, 0, 2 * Math.PI);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + dx * 5, y + dy * 5); ctx.lineTo(x + dx * 9, y + dy * 9); }
        ctx.stroke();
      }
    }
    if (live?.text) chip(ctx, live.text, ...(knob && live.rigid ? [knob.x, knob.y - 30] : [l.mid[0], Math.max(...l.quad.map((p) => p[1])) + 26]));
  }
  // Las máscaras siguen en la base durante el arrastre: aquí se ve adónde van.
  function drawMasks(ctx) {
    const masks = lift.all.filter((it) => isMask(app, it));
    if (!masks.length) return;
    ctx.strokeStyle = LINE; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
    for (const it of masks) {
      ctx.beginPath();
      kinds.outline(it).forEach(([x, y], i) => { const [wx, wy] = live.fn ? live.fn(x, y) : live.m ? applyMatrix(live.m, x, y) : [x, y], p = view.toScreen(wx, wy); i ? ctx.lineTo(...p) : ctx.moveTo(...p); });
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  function chip(ctx, text, x, y) {
    ctx.font = '600 13px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(text).width + 20;
    const cx = Math.min(Math.max(x, w / 2 + 6), view.w - w / 2 - 6), cy = Math.min(Math.max(y, 76), view.h - 20);
    ctx.beginPath(); ctx.roundRect(cx - w / 2, cy - 14, w, 28, 14); ctx.fillStyle = INK; ctx.fill();
    ctx.fillStyle = '#f1f0ee'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, cx, cy + 0.5);
  }

  /** Valores exactos: cambia x, y (esquina superior izquierda de la caja), w, h o angle (grados). */
  function setValue(key, value) {
    if (!frame || !Number.isFinite(value)) return;
    const [[x0, y0]] = frameCorners(frame), merge = null;
    if (key === 'x') apply(translation(value - x0, 0), { label: 'Mover', merge });
    else if (key === 'y') apply(translation(0, value - y0), { label: 'Mover', merge });
    else if (key === 'angle') apply(rotation((value * Math.PI) / 180 - frame.angle, ...(pivot ?? center())), { label: 'Girar', merge });
    else if (value > 0) {
      const s = value / (key === 'w' ? frame.w : frame.h), both = opts.proportional();
      apply(scaleAbout(frame, key === 'w' || both ? s : 1, key === 'h' || both ? s : 1, x0, y0), { label: 'Escalar', merge });
    }
  }

  return {
    refresh, grab, probe, startMove, apply, screenBox, drawBox, setValue, editable, targets, syncLift, commit,
    bitmapOf,
    /** Ejecuta fn de modo que la nueva selección herede el giro de la caja. */
    keepAngle(fn) { hint = frame?.angle ?? null; try { return fn(); } finally { hint = null; } },
    get frame() { return frame; }, get pivot() { return pivot; }, get armed() { return [...armed]; },
    get dragging() { return !!live; },
    set pivot(p) { pivot = p; },
    mute() { if (!muted) { muted = true; syncLift(); } },
    values() {
      if (!frame) return null;
      const [[x, y]] = frameCorners(frame);
      return { x, y, w: frame.w, h: frame.h, angle: (frame.angle * 180) / Math.PI };
    },
    flip: (axis) => frame && apply(scaleAbout(frame, axis === 'h' ? -1 : 1, axis === 'v' ? -1 : 1, frame.cx, frame.cy), { label: axis === 'h' ? 'Voltear en horizontal' : 'Voltear en vertical', size: false }),
  };
}
