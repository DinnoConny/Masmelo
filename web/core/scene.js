// Pintado. De abajo arriba:
//   sheet    map, far  vistas de lejos, borrosas (overview.js)
//            next      hoja que se está pintando para otra escala o giro
//            front     hoja que se ve: losetas con su papel y los elementos confirmados (tiles.js)
//   live     trazo en curso y arrastres   (se limpia en cada cuadro que lo usa)
//   overlay  interfaz sobre el lienzo     (selección, guías; coordenadas de pantalla)
//   paper, base   copia exacta de la pantalla, oculta: para leer colores. Se pone al día en reposo.
//
// Mover la cámara solo cambia la transformación CSS de la hoja: no se pinta ni se copia nada, así
// que cuesta lo mismo con diez trazos que con diez mil. Las losetas que faltan se pintan por trozos
// de pocos ms y aparecen ya terminadas. Con el lápiz en marcha no se pinta nada que no sea suyo.

import { multiply, invert, containsRect, transformRect, inflate, union } from './geom.js';
import { createSpatial } from './spatial.js';
import { createOverview } from './overview.js';
import { createPool, createSheet, TILE } from './tiles.js';
import { clamp } from './util.js';

const PAD = 144, AHEAD = 180;      // px pintados alrededor de la pantalla y ms de movimiento que se adelantan
const KEEP = 400, SPARE = 10;      // px a partir de los que se suelta una loseta; lienzos de reserva en reposo
const MAX_PIXELS = 16e6;            // tope de píxeles por lienzo: en pantallas enormes baja la nitidez, no la fluidez
const MOVE_BUDGET = [1, 6], PATCH_BUDGET = 7, FREE_BUDGET = 11, WRITE_BUDGET = 6, REST_BUDGET = [13, 24], IDLE_BUDGET = 6;   // ms de pintado por cuadro
const INK_MIN = 3, INK_MAX = 9, INK_STEPS = 256;
const TIP_INTERVAL = 7;             // ms entre envíos anticipados al lienzo
const LATE_FRAME = 24;              // ms entre cuadros a partir de los que se pinta menos
const SYNC_MS = 10;                 // una zona que cueste más se pinta por trozos
const SYNC_MAX = 4000;
const MASK_BUFFERS = 12;          // como máximo 12 MiB de imágenes de capa, para mezclas y escritura entre capas
const REST_MS = 130, IDLE_MS = 260; // sin mover la cámara: repintar nítido; sin hacer nada: copias y vistas de lejos
const PEN_MS = 70;                  // sin movimiento del lápiz: se puede pintar
const FADE_MS = 130;
const PAPER_ONLY = new Set(['grid', 'paper', 'artboard', 'autoLayers']);   // ajustes que no cambian los elementos
const INK = ['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage', 'putImageData'];

const overlap = (a, b) => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};
/** Anota en ctx.inked si algo se pintó: un lienzo vacío no se vuelve a limpiar ni a subir a la GPU. */
function watch(ctx) {
  ctx.inked = false;
  for (const name of INK) { const plain = ctx[name]; ctx[name] = function (...a) { ctx.inked = true; return plain.apply(ctx, a); }; }
  return ctx;
}

/** Lienzo auxiliar que solo existe si hace falta y crece hasta lo que se le pida. */
function createScratch() {
  let ctx = null;
  return (w, h) => {
    ctx ??= document.createElement('canvas').getContext('2d');
    const c = ctx.canvas;
    if (c.width < w || c.height < h) { const nw = Math.max(c.width, w), nh = Math.max(c.height, h); c.width = nw; c.height = nh; }
    return ctx;
  };
}

export function createScene({ stage, doc, kinds, view, events, assets, prefs }) {
  const make = (name, parent, opts) => {
    const c = document.createElement('canvas');
    c.className = `cv cv-${name}`;
    parent.append(c);
    return c.getContext('2d', opts);
  };
  const host = document.createElement('div');
  host.className = 'cv cv-sheet'; host.style.isolation = 'isolate';
  stage.append(host);
  const jobScratch = createScratch(), nowScratch = createScratch(), farScratch = createScratch(), spatial = createSpatial(kinds);
  const overview = createOverview({
    parent: host, view, scale: () => dpr,
    paint: (ctx, o) => paint(ctx, { ...o, env: envFor(o.m), scratch: farScratch }),
    ground: (ctx, m, region, k) => paintUnderlays(ctx, m, region, k),
    draw: drawItem,
    bounds: () => doc.layers.reduce((r, l) => (l.visible ? union(r, spatial.bounds(doc.list(l.id))) : r), null),
  });
  const pool = createPool(() => { front?.drop(); front = null; overview.clear(); redraw(); });
  let front = null, next = null, fade = null;   // fade: { sheet, anim }, la hoja anterior desvaneciéndose
  const paper = make('paper', stage), base = make('base', stage);
  paper.canvas.style.visibility = base.canvas.style.visibility = 'hidden';
  const live = watch(make('live', stage, { desynchronized: prefs.get('lowLatency', /Android/.test(navigator.userAgent)) }));
  const overlay = watch(make('overlay', stage));
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  let dpr = 0, raf = 0, idleTimer = 0;
  let moving = false, changed = false, quiet = 0;    // cámara en movimiento, cambió en este cuadro, cuadros sin cambiar
  let task = null;                    // { sheet, tile, gen }: loseta que se está pintando
  let cost = 0.02;                    // ms por elemento, medido al pintar
  let idle = false, snapping = false, papered = false;      // papered: el papel de las losetas está al día
  let needPlace = true, needLive = true, needOverlay = true, mirror = 'all';   // mirror: null, 'all' o zona en px de pantalla
  let penAt = -1e9, wroteAt = -1e9, budget = MOVE_BUDGET[1], lastFrame = 0, pace = 16;   // pace: ms entre cuadros
  let last = null, speed = [0, 0], growth = 0;       // última cámara, px de dispositivo por ms y sentido del zoom
  let hidden = new Set(), pendingHide = null, seen = doc.meta;
  const layerAlpha = new Map();       // quién atenúa → fn(layer)
  const virtual = new Map();          // layerId → elemento provisional pintado encima de su capa
  const maskTiles = new Map();        // loseta → capas estables durante una mezcla o escritura
  let maskSession = null;
  function releaseMask() {
    maskSession = null;
    for (const layers of maskTiles.values()) for (const ctx of layers.values()) pool.give(ctx);
    maskTiles.clear();
  }
  function remember(tile, layers) {
    maskSession.clean.delete(tile);
    let used = layers.size;
    for (const cached of maskTiles.values()) used += cached.size;
    // La hoja nueva se pinta del centro hacia fuera. El margen no desplaza
    // las copias centrales. Una escritura real sí puede reemplazarlas.
    if (!tile.ctx && used > MASK_BUFFERS) return;
    for (const [old, cached] of maskTiles) {
      if (used <= MASK_BUFFERS) break;
      for (const ctx of cached.values()) pool.give(ctx);
      used -= cached.size;
      maskTiles.delete(old);
    }
    maskTiles.set(tile, layers);
  }
  function beginMask(writing = null, preparing = false) {
    // Antes del primer trazo de una capa vacía, la imagen visible ya contiene las otras.
    const first = !preparing && writing && doc.list(writing).length === 1;
    const layers = doc.layers.filter((l) => l.visible && doc.list(l.id).length && !(first && l.id === writing));
    if (layers.length > MASK_BUFFERS) return;
    const single = !preparing && (!writing || first) && layers.length === 1 && (layers[0].opacity ?? 1) === 1 && !layerAlpha.size && !front.stale;
    const clean = new Set();
    if (single) for (const t of front.tiles.values()) if (t.ctx && !t.fresh && !t.dirty && !t.adds) clean.add(t);
    maskSession = { layer: layers[0]?.id, clean, writing, offsets: new WeakMap(), start: writing ? doc.list(writing).length : 0 };
  }
  const waiting = [];                 // avisos para cuando lo confirmado ya se vea
  let known = null;                   // { ids, rect }: elementos que ya están pintados salvo en rect
  const painters = new Map(), overlays = new Map(), underlays = new Map(), tickers = new Set();

  /** ¿Hay un trazo en marcha? Arrastrar la cámara no cuenta. */
  const drawing = () => { const t = performance.now(); return t - penAt < PEN_MS && t - (last?.t ?? -1e9) > PEN_MS; };
  const deviceMatrix = () => multiply([dpr, 0, 0, dpr, 0, 0], view.matrix);
  const envFor = (m, extra = {}) =>
    ({ zoom: Math.hypot(m[0], m[1]), asset: assets.bitmap, live: false, exporting: false, background: doc.settings.background, ...extra });

  /** Pinta un elemento cediendo el control si es largo. */
  function* drawItem(ctx, item, m) {
    ctx.save(); ctx.setTransform(...m);
    try { yield* drawSteps(ctx, item, envFor(m, { sliced: true })); } finally { ctx.restore(); }
  }
  const schedule = () => { raf ||= requestAnimationFrame(frame); };
  // La punta comparte el cuadro con la escena si esta ya estaba esperando.
  // Cuando solo cambia la tinta se ahorra todo el recorrido de las losetas.
  const ink = new Set();
  let inkFrame = 0, inkTimer = 0, inkAt = -Infinity, nextTip = -Infinity, sentEarly = false;
  function flushInk() {
    if (inkTimer) { clearTimeout(inkTimer); inkTimer = 0; }
    if (inkFrame) { cancelAnimationFrame(inkFrame); inkFrame = 0; }
    const start = performance.now();
    for (const paint of [...ink]) {
      if (!ink.delete(paint)) continue;
      try { paint(); } catch (err) { console.error('[tinta]', err); }
    }
    // Si pintar cuesta mucho, dejar dos veces ese tiempo libre antes de
    // adelantar otra punta. El cuadro normal nunca espera por este límite.
    nextTip = start + Math.max(TIP_INTERVAL, 3 * (performance.now() - start));
  }
  function requestInk(paint, early = false) {
    if (ink.has(paint)) return;
    inkAt = performance.now();
    ink.add(paint);
    // Agrupa las muestras de la misma ráfaga sin esperar al siguiente refresco.
    // Si el cuadro llega antes, consume la cola y cancela el temporizador.
    if (early && !inkTimer) inkTimer = setTimeout(() => { sentEarly = true; flushInk(); }, Math.max(0, nextTip - inkAt));
    if (!raf && !inkFrame) inkFrame = requestAnimationFrame(flushInk);
  }

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (dpr && (!w || !h)) return;    // lienzo oculto: se conserva lo pintado
    const ratio = Math.min(window.devicePixelRatio || 1, prefs.get('maxDpr', 2.5), Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
    if (ratio === dpr && view.w === (w || 1) && view.h === (h || 1)) return;
    dpr = ratio;
    for (const ctx of [paper, base, live, overlay]) {
      ctx.canvas.width = Math.max(1, Math.round(w * dpr)); ctx.canvas.height = Math.max(1, Math.round(h * dpr));
    }
    needPlace = needLive = needOverlay = true; mirror = 'all';
    view.resize(w || 1, h || 1);
    frame(); syncMirror();            // en el acto: cambiar el tamaño vacía los canvas y se vería un parpadeo
  }

  /**
   * Pinta las capas en target. Generador: cede el control tras cada elemento.
   * opts: { m, env, region (mundo), clip (px) , layers?, only?: Set, scratch, useView }
   */
  function* paint(target, { m, env, region, clip, layers = doc.layers, only = null, scratch, useView = true, capture, cached, session, scanned }) {
    for (const layer of layers) {
      if (!layer.visible) continue;
      let alpha = layer.opacity ?? 1;
      if (useView) for (const fn of layerAlpha.values()) alpha *= fn(layer);
      if (!(alpha > 0)) continue;
      const ghost = useView ? virtual.get(layer.id) : null, items = [];
      let isolate = alpha < 1 || !!capture || !!cached;
      const take = (it) => { items.push(it); isolate ||= kinds.composite(it) !== 'source-over'; };
      // Cada copia conserva hasta qué trazo de la capa llegó. Solo se añade
      // lo posterior, incluso si se siguió escribiendo durante el pintado.
      const active = session?.writing === layer.id;
      if (!cached || active) {
        const list = doc.list(layer.id);
        const pending = cached ? list.slice(session.offsets.get(cached) ?? 0) : list;
        yield* spatial.visit(pending, region, (it) => {
          if ((!only || only.has(it.id)) && !(useView && hidden.has(it.id)) && it.id !== ghost?.id) take(it);
        });
        scanned?.add(layer.id);
        if (capture && active) session.offsets.set(capture, list.length);
      }
      if (!items.length && !ghost && !cached?.has(layer.id)) continue;
      if (ghost) isolate ||= kinds.composite(ghost) !== 'source-over';
      // El auxiliar solo abarca clip: su origen es la esquina de clip.
      const ctx = isolate ? scratch(clip.w, clip.h) : target, ox = isolate ? clip.x : 0, oy = isolate ? clip.y : 0;
      ctx.save();
      try {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (isolate) ctx.clearRect(0, 0, clip.w, clip.h);
        ctx.beginPath(); ctx.rect(clip.x - ox, clip.y - oy, clip.w, clip.h); ctx.clip();
        const original = cached?.get(layer.id);
        if (original) ctx.drawImage(original.canvas, clip.x, clip.y, clip.w, clip.h, 0, 0, clip.w, clip.h);
        ctx.setTransform(m[0], m[1], m[2], m[3], m[4] - ox, m[5] - oy);
        for (const it of items) {
          ctx.globalCompositeOperation = kinds.composite(it);
          yield* drawSteps(ctx, it, env);
          yield;
        }
        if (capture && items.length) {
          const copy = pool.take();
          copy.drawImage(ctx.canvas, 0, 0);
          capture.set(layer.id, copy);
        }
        if (ghost) {
          ctx.globalCompositeOperation = kinds.composite(ghost);
          yield* drawSteps(ctx, ghost, env);
          yield;
        }
      } finally { ctx.restore(); }
      if (isolate) {
        target.save();
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.globalAlpha = alpha;
        target.drawImage(ctx.canvas, 0, 0, clip.w, clip.h, clip.x, clip.y, clip.w, clip.h);
        target.restore();
      }
    }
  }
  /** Un elemento largo se pinta por pasos: su tipo tiene steps(), un generador. */
  function* drawSteps(ctx, item, env) {
    const kind = env.sliced && kinds.get(item.type);
    if (!kind?.steps) { kinds.draw(ctx, item, env); return; }
    ctx.save();
    try { yield* kind.steps(ctx, item, env); } catch (err) { console.error(`[dibujar ${item.type}]`, err); } finally { ctx.restore(); }
  }
  const drain = (gen) => { let n = 0; while (!gen.next().done) n++; return n; };
  const learn = (ms, n) => { if (n > 20) cost += (ms / n - cost) * 0.3; };

  // ── Hojas ────────────────────────────────────────────────────────────────
  const SELF = { x: 0, y: 0, w: TILE, h: TILE };
  const sameScale = (a, b) => { const tol = 1e-9 * Math.hypot(a[0], a[1]); return [0, 1, 2, 3].every((i) => Math.abs(a[i] - b[i]) <= tol); };
  const even = (v) => Math.abs(v - Math.round(v)) < 0.01;
  /** ¿Casa la hoja con los píxeles de la pantalla? */
  const exact = (sheet, m = deviceMatrix()) => !!sheet && sameScale(m, sheet.m) && even(m[4] - sheet.m[4]) && even(m[5] - sheet.m[5]);
  /** Pantalla en px de la hoja, con margen; moviéndose, más por donde va a asomar. */
  function screenIn(sheet, margin = 0) {
    const r = multiply(sheet.m, invert(deviceMatrix())), { width: w, height: h } = base.canvas;
    const [vx, vy] = margin && moving ? speed.map((v) => clamp(v * AHEAD, -TILE, TILE)) : [0, 0];
    return transformRect(r, { x: Math.min(0, -vx) - margin, y: Math.min(0, -vy) - margin, w: w + Math.abs(vx) + 2 * margin, h: h + Math.abs(vy) + 2 * margin });
  }
  /** Loseta sin pintar más cercana al centro de la pantalla, o null. Un roce por redondeo no cuenta. */
  function missing(sheet, margin = 0) {
    const back = multiply(deviceMatrix(), invert(sheet.m)), { width: w, height: h } = base.canvas, r = inflate(screenIn(sheet, margin), -0.02);
    // Con giro, la caja de la pantalla abarca esquinas que no se ven.
    const inside = Math.abs(back[1]) < 1e-6 ? null : (x, y) => overlap(transformRect(back, { x: x * TILE, y: y * TILE, w: TILE, h: TILE }), inflate({ x: 0, y: 0, w, h }, margin && margin + Math.hypot(...speed) * AHEAD));
    return sheet.missing(r, inside);
  }
  const covers = (sheet) => !missing(sheet);
  const dirtyTile = () => { if (front) for (const t of front.tiles.values()) if (t.dirty || (t.ctx && t.adds)) return t; return null; };
  /** ¿Falta algo que se vea? */
  const unseen = () => !front || front.stale || !!next || !exact(front) || !covers(front) || [...front.tiles.values()].some((t) => t.dirty || (t.ctx && (t.fresh || t.adds)));

  /** ¿Hace falta otra hoja? Moviéndose vale la que hay, algo ampliada o reducida; en reposo debe ser exacta. */
  function decide() {
    if (!dpr) return;
    const m = deviceMatrix(), { width: w, height: h } = base.canvas;
    const ratio = (sheet) => Math.hypot(m[0], m[1]) / Math.hypot(sheet.m[0], sheet.m[1]);
    let want = null;
    if (!front || front.stale) want = m;
    else if (!moving) want = exact(front, m) ? null : m;
    else if (ratio(front) > 1.6 || ratio(front) < 0.74) {
      const k = growth < 0 ? 0.78 : 1;                               // alejándose: algo más de lo que se ve
      want = multiply([k, 0, 0, k, (w / 2) * (1 - k), (h / 2) * (1 - k)], m);
    }
    if (next) {
      const k = ratio(next), fine = want && (moving ? k < 2.2 && k > 0.4 : exact(next, m));
      if (fine) return;
      next.drop(); next = null;
    }
    if (!want) return;
    next = createSheet(host, want, pool);
    if (front) host.insertBefore(next.el, front.el);                 // debajo: asoma por donde front no llega
    needPlace = true;
  }
  /** Siguiente loseta: lo que cambió, lo que se ve y, al final, el margen. */
  function pick(pen) {
    const changedTile = dirtyTile();
    if (changedTile) return { sheet: front, tile: changedTile };
    if (front) reveal(front);
    if (pen && front) return null;
    for (const [sheet, margin] of [[next, 0], [front, 0], [front, PAD]]) {
      if (!sheet || (sheet === front && (next || front.stale))) continue;
      const at = missing(sheet, margin);
      if (at) return { sheet, tile: sheet.tile(...at) };
      if (sheet === next) { swap(); return pick(pen); }
    }
    return null;
  }
  function swap() {
    const was = front;
    front = next; next = null; needPlace = true; mirror = 'all';
    if (!was) return;
    endFade();
    const r = multiply(front.m, invert(was.m)), blurry = Math.abs(Math.hypot(r[0], r[1]) - 1) > 0.02 || Math.abs(r[1]) > 0.01;
    // De borroso a nítido: la hoja anterior, opaca, se desvanece encima.
    if (!blurry || moving || was.stale || calm.matches || document.hidden || !was.el.animate) { was.drop(); return; }
    const anim = was.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' }), mine = fade = { sheet: was, anim };
    anim.onfinish = () => { if (fade === mine) { endFade(); schedule(); } };
  }
  function endFade() { if (fade) { const f = fade; fade = null; f.anim.cancel(); f.sheet.drop(); } }

  function* paintTile(tile) {
    const region = transformRect(invert(tile.m), SELF);
    if (!tile.dirty && tile.ctx && tile.adds) {                       // solo hay que añadir encima, en orden
      if (!tile.fresh) { tile.patch = true; tile.fresh = pool.take(); tile.fresh.drawImage(tile.ctx.canvas, 0, 0); yield; }
      while (tile.adds) {
        const item = tile.adds.shift();
        if (!tile.adds.length) tile.adds = null;
        yield* drawItem(tile.fresh, item, tile.m);
      }
      return;
    }
    pool.give(tile.fresh);
    tile.fresh = pool.take(); tile.dirty = tile.patch = tile.redo = false; tile.late = tile.adds = null;
    tile.scanned = new Set();
    if (!tile.ground) paintGround(tile);
    yield;
    // Si hay tinta densa por encima, aprovechar la primera pintura de la hoja
    // para separar las capas antes de que empiece la escritura.
    if (!tile.ctx && !maskSession && !moving && !virtual.size && doc.size >= 1000 && doc.layers.length <= MASK_BUFFERS) {
      const active = doc.activeLayer;
      if (doc.list(active.id).length && doc.layers.slice(doc.layers.indexOf(active) + 1).some((l) => l.visible && doc.list(l.id).length)) {
        beginMask(active.id, true);
      }
    }
    const session = maskSession;
    const capture = session && (tile.ctx || session.writing) && !maskTiles.has(tile) ? new Map() : null;
    try {
      yield* paint(tile.fresh, { m: tile.m, env: envFor(tile.m, { sliced: true }), region, clip: SELF, scratch: jobScratch, capture, session, scanned: tile.scanned });
      if (capture && session === maskSession && (capture.size || tile.ctx)) remember(tile, capture);
    } finally {
      if (capture && maskTiles.get(tile) !== capture) for (const ctx of capture.values()) pool.give(ctx);
    }
  }
  function show(sheet, tile) {
    const { fresh, late, redo } = tile;
    const whole = !tile.patch;
    tile.fresh = tile.late = tile.scanned = null; tile.patch = tile.redo = false; sheet.show(tile, fresh);
    if (late) { if (redo || (!maskTiles.has(tile) && isHeavy(late))) tile.dirty = true; else retouch(tile, late); }
    if (whole && overlap(screenIn(sheet), { x: tile.x * TILE, y: tile.y * TILE, w: TILE, h: TILE })) mirror = 'all';
    needPlace = true;
  }
  /** Lo que se repinta a la vista aparece de una vez: sin losetas viejas al lado de nuevas. */
  function reveal(sheet) { for (const t of sheet.tiles.values()) if (t.ctx && t.fresh) show(sheet, t); tell(); }
  const tell = () => { for (const fn of waiting.splice(0)) fn(); };
  function dropTask() {
    const { gen, tile } = task;
    task = null; gen.return();
    if (!tile.gone) { pool.give(tile.fresh); tile.fresh = null; }
  }
  /** Avanza el pintado hasta agotar ms. → false si no queda nada que pintar. */
  function slice(ms, pen, tipReady) {
    const t0 = performance.now(), writing = pen && t0 - inkAt < PEN_MS;
    // Tras la punta, aprovechar parte del intervalo entre cuadros. Si se atrasan,
    // reducir el tope con la misma señal que regula el movimiento de cámara.
    const inkMs = Math.max(INK_MIN, Math.min(tipReady ? 0.72 * pace : 0.55 * pace, (tipReady ? 12 : INK_MAX) * budget / MOVE_BUDGET[1]));
    const end = t0 + (writing ? inkMs : ms);
    let n = 0;
    do {
      if (task && !task.tile.gone && pen && !task.tile.ctx && !dirtyTile()) return true;          // espera a que pare el lápiz
      if (task && (task.tile.gone || (!task.tile.ctx && dirtyTile()))) dropTask();
      if (!task) {
        task = pick(pen);
        if (!task) return false;
        task.gen = paintTile(task.tile);
      }
      let done = true;
      try { done = task.gen.next().done; n++; } catch (err) { console.error('[pintado]', err); }
      if (done) { const { sheet, tile } = task; task = null; if (!tile.ctx) show(sheet, tile); }
      // El navegador puede encolar miles de operaciones gráficas en pocos ms.
      // Con la punta en movimiento limita también el trabajo enviado a la GPU.
      if (writing && n >= INK_STEPS) break;
    } while (!fade && performance.now() < end);
    learn(performance.now() - t0, n);
    return true;
  }

  const clipIn = (m, rect) => {
    const r = inflate(transformRect(m, rect), 3), x = Math.floor(r.x), y = Math.floor(r.y);
    return overlap(SELF, { x, y, w: Math.ceil(r.x + r.w) - x, h: Math.ceil(r.y + r.h) - y });
  };
  const wipe = (ctx, r) => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(r.x, r.y, r.w, r.h); };
  /** Repinta en el acto una zona del mundo en una loseta. */
  function retouch(tile, worldRect) {
    const clip = clipIn(tile.m, worldRect);
    if (!clip || !tile.ctx) return 0;
    wipe(tile.ctx, clip);
    return drain(paint(tile.ctx, { m: tile.m, env: envFor(tile.m), region: transformRect(invert(tile.m), clip), clip, scratch: nowScratch, cached: maskTiles.get(tile), session: maskSession }));
  }
  function countIn(region) {
    let n = 0;
    for (const layer of doc.layers) if (layer.visible) n += spatial.count(doc.list(layer.id), region);
    return n;
  }
  const isHeavy = (region) => { const n = countIn(region); return n > (maskSession ? 128 : SYNC_MAX) || n * cost > SYNC_MS; };
  /** Repinta una zona del mundo. Si es cara, las losetas se pintan aparte, por trozos. */
  function repaint(worldRect, slow = false) {
    if (!worldRect) return;
    endFade(); overview.touch(worldRect); busy(); touchMirror(worldRect); schedule();
    for (const sheet of [front, next]) {
      const hit = sheet ? [...sheet.tiles.values()].filter((t) => clipIn(t.m, worldRect)) : [];
      if (!hit.length) continue;
      const heavy = slow || (hit.some((t) => !maskTiles.has(t) && !maskSession?.clean.has(t)) && isHeavy(worldRect)), t0 = performance.now();
      let n = 0;
      for (const t of hit) {
        if (t.fresh) t.late = union(t.late, worldRect);
        if (!t.ctx) continue;
        if (maskSession?.clean.delete(t) && !t.fresh && !t.adds && !t.dirty) {
          // Una sola capa opaca: la loseta ya es la imagen original que necesitamos.
          const copy = pool.take();
          copy.drawImage(t.ctx.canvas, 0, 0);
          remember(t, new Map([[maskSession.layer, copy]]));
        }
        if ((!heavy || maskTiles.has(t)) && !t.adds) n += retouch(t, worldRect); else if (!t.fresh || t.adds) t.dirty = true;
      }
      learn(performance.now() - t0, n);
    }
  }

  // Un trazo nuevo encima de todo se dibuja sin borrar nada.
  function appendFast(item) {
    if (!front || layerAlpha.size || virtual.size || hidden.has(item.id) || kinds.composite(item) !== 'source-over') return false;
    const top = doc.layers.findLast((l) => l.visible && doc.list(l.id).length);
    if (!top || top.id !== item.layer || (top.opacity ?? 1) < 1 || doc.list(top.id).at(-1) !== item) return false;
    const box = kinds.bounds(item);
    endFade(); busy(); touchMirror(box);
    for (const sheet of [front, next]) for (const t of sheet?.tiles.values() ?? []) {
      if (!clipIn(t.m, box)) continue;
      // Si aún no se recorrió la capa, la lista ya incluye el trazo. En caso
      // contrario se añade al final, sin descartar el trabajo en curso.
      if (t.ctx && t.fresh && t.scanned && !t.late && !t.dirty) {
        if (t.scanned.has(item.layer)) (t.adds ??= []).push(item);
      } else if (t.ctx && (!t.fresh || t.patch)) (t.adds ??= []).push(item);
      else if (t.fresh) { t.late = union(t.late, box); t.redo = true; }
    }
    overview.append(item, box); schedule();
    return true;
  }

  // ── Fondo ────────────────────────────────────────────────────────────────
  function guarded(ctx, fn, m, k = dpr) {
    ctx.save(); ctx.setTransform(...m);
    try { fn(ctx, envFor(m, { live: true, dpr: k })); } catch (err) { console.error('[pintor]', err); }
    ctx.restore();
  }
  /** k: píxeles del lienzo por px CSS con la cámara de ahora. */
  const paintUnderlays = (ctx, m, region, k = dpr) => view.during(region, () => { for (const fn of underlays.values()) guarded(ctx, fn, m, k); });
  /** Un color liso lo pone el navegador: el lienzo del papel no gasta memoria. */
  const isFlat = () => {
    const { background, paper: texture, grid } = doc.settings;
    return background !== 'transparent' && !grid?.on && (!texture || texture === 'plain') && [...underlays.keys()].every((id) => ['00-background', '10-paper', '20-grid'].includes(id));
  };
  function paintGround(tile) {
    if (isFlat()) { tile.el.style.backgroundColor = doc.settings.background; pool.give(tile.ground); tile.ground = null; return; }
    tile.el.style.backgroundColor = '';
    if (tile.ground) wipe(tile.ground, SELF); else { tile.ground = pool.take(); tile.el.prepend(tile.ground.canvas); }
    paintUnderlays(tile.ground, tile.m, transformRect(invert(tile.m), SELF));
  }

  // ── Colocación ───────────────────────────────────────────────────────────
  /** Hoja → pantalla, en px de dispositivo. Sin ampliar ni girar, casa con los píxeles. */
  function onScreen(m) {
    const r = multiply(deviceMatrix(), invert(m));
    return Math.abs(r[0] - 1) < 1e-6 && Math.abs(r[1]) < 1e-6 ? [1, 0, 0, 1, Math.round(r[4]), Math.round(r[5])] : r;
  }
  const placed = new WeakMap();
  /** Coloca un elemento medido en px de dispositivo. */
  function put(el, m) {
    const r = onScreen(m), css = `matrix(${r.map((v) => v / dpr).join()})`;
    if (placed.get(el) !== css) { placed.set(el, css); el.style.transform = css; }
    return r;
  }
  function place() {
    for (const sheet of [front, next, fade?.sheet]) {
      if (!sheet) continue;
      const turned = Math.abs(put(sheet.el, sheet.m)[1]) > 1e-6;
      // Girada, el borde suavizado de cada loseta dejaría ver una rendija: se solapan un píxel.
      if (sheet.turned !== turned) { sheet.turned = turned; sheet.el.style.setProperty('--bleed', turned ? 1 + 1 / TILE : 1); }
    }
    // Las vistas de lejos solo entran cuando la hoja no llega a cubrir la pantalla.
    const bare = !!front && !covers(front);
    for (const t of overview.tiers) { t.el.style.visibility = bare ? '' : 'hidden'; if (bare) put(t.el, t.m); }
  }

  // ── Copia para leer ──────────────────────────────────────────────────────
  function touchMirror(worldRect) { if (mirror !== 'all') mirror = union(mirror, inflate(transformRect(deviceMatrix(), worldRect), 4)); }
  /** rows: filas como mucho en esta llamada; lo que falte queda en mirror para el siguiente cuadro. */
  function syncMirror(rows = Infinity) {
    if (!mirror) return;
    const all = { x: 0, y: 0, w: base.canvas.width, h: base.canvas.height };
    if (mirror === 'all') {
      wipe(paper, all); for (const fn of underlays.values()) guarded(paper, fn, deviceMatrix());
      mirror = all;
      if (rows < all.h) return;
    }
    const part = overlap(all, { x: Math.floor(mirror.x), y: Math.floor(mirror.y), w: Math.ceil(mirror.w) + 1, h: Math.ceil(mirror.h) + 1 });
    mirror = null;
    if (!part) return;
    if (part.h > rows) { mirror = { x: part.x, y: part.y + rows, w: part.w - 1, h: part.h - rows - 1 }; part.h = rows; }
    base.save(); wipe(base, part);
    base.beginPath(); base.rect(part.x, part.y, part.w, part.h); base.clip();
    const r = front && onScreen(front.m);
    if (r) for (const t of front.tiles.values()) {
      if (!t.ctx || !overlap(part, transformRect(r, { x: t.x * TILE, y: t.y * TILE, w: TILE, h: TILE }))) continue;
      base.setTransform(...r); base.drawImage(t.ctx.canvas, t.x * TILE, t.y * TILE);
    }
    base.restore();
  }

  // ── Cuadro ───────────────────────────────────────────────────────────────
  function drawOver(ctx, list, m) {
    if (ctx.inked) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.inked = false; }
    for (const fn of list.values()) guarded(ctx, fn, m);
    ctx.canvas.style.visibility = ctx.inked ? '' : 'hidden';                   // vacío, no cuesta nada al componer
  }
  function frame(now = 0) {
    cancelAnimationFrame(raf); raf = 0;
    const tipReady = sentEarly && !ink.size;
    sentEarly = false;
    if (ink.size) flushInk();
    if (pendingHide) { const area = pendingHide; pendingHide = null; repaint(area); }
    if (changed) { changed = false; quiet = 0; } else if (moving && ++quiet > 1 && performance.now() - last.t > REST_MS) rest();
    if (now) {
      const gap = now - lastFrame;
      lastFrame = now;
      // Si los cuadros llegan tarde se pinta menos; si sobran, más.
      if (gap < 200) { budget = clamp(gap > LATE_FRAME ? budget * 0.6 : budget + 0.2, ...MOVE_BUDGET); pace += (gap - pace) * 0.3; }
      for (const fn of [...tickers]) fn(now);
    }
    decide();
    const pen = drawing(), more = (!fade || !!dirtyTile()) && slice(dirtyTile() ? (pen ? PATCH_BUDGET : FREE_BUDGET) : moving ? budget : performance.now() - wroteAt < 500 ? WRITE_BUDGET : clamp(0.7 * pace, ...REST_BUDGET), pen && !!front, tipReady);
    if (idle && !more && !fade && !moving && !pen) {
      if (mirror) syncMirror(TILE); else if (!(idle = overview.step(performance.now() + IDLE_BUDGET))) pool.trim(SPARE);
    }
    if (!papered) { papered = true; stage.style.backgroundColor = doc.settings.background === 'transparent' ? '#fff' : doc.settings.background; for (const s of [front, next]) s?.tiles.forEach(paintGround); }
    if (needPlace) { needPlace = false; front?.keep(screenIn(front, KEEP)); place(); }
    if (needLive) { needLive = false; drawOver(live, painters, deviceMatrix()); }
    if (needOverlay) { needOverlay = false; drawOver(overlay, overlays, [dpr, 0, 0, dpr, 0, 0]); }
    if (more || next || fade || idle || moving || tickers.size || (pen && unseen())) schedule();
  }
  /** Algo cambió: lo que se hace en reposo espera. */
  function busy() {
    idle = false; clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { idle = true; schedule(); }, IDLE_MS);
  }
  function rest() {
    moving = false; speed = [0, 0]; growth = 0;
    const m = deviceMatrix();
    if (front && !front.stale && sameScale(m, front.m)) {
      // La cámara se queda en un píxel entero (se mueve menos de medio): lo pintado ya es exacto.
      const dx = m[4] - front.m[4], dy = m[5] - front.m[5], ex = Math.round(dx) - dx, ey = Math.round(dy) - dy;
      if (Math.max(Math.abs(ex), Math.abs(ey)) > 1e-4) { snapping = true; try { view.panBy(ex / dpr, ey / dpr); } finally { snapping = false; } }
    }
    busy(); schedule();
  }
  function track() {
    const m = deviceMatrix(), t = performance.now();
    if (last) {
      const dt = t - last.t, k = Math.hypot(m[0], m[1]) / Math.hypot(last.m[0], last.m[1]);
      if (dt < 4) return;                                        // varios avisos seguidos: cuenta el conjunto
      const mix = dt > 100 ? 1 : 0.5;
      if (sameScale(m, last.m) && dt < 300) speed = speed.map((v, i) => v + ((m[4 + i] - last.m[4 + i]) / dt - v) * mix); else speed = [0, 0];
      growth = Math.abs(k - 1) < 1e-6 ? growth * 0.8 : Math.log(k);
    }
    last = { m, t };
  }

  const registry = (map, touch) => (id, fn) => {
    if (fn) map.set(id, fn); else map.delete(id);
    touch();
    return () => { if (map.get(id) === fn) { map.delete(id); touch(); } };
  };
  const touchLive = () => { needLive = true; schedule(); };
  const touchOverlay = () => { needOverlay = true; schedule(); };
  const touchPaper = () => { papered = false; mirror = 'all'; overview.age(); busy(); schedule(); };
  const touchAll = () => { needLive = needOverlay = true; touchPaper(); };
  // El trabajo en marcha termina antes: con cambios seguidos (deslizadores) siempre se ve avanzar.
  const redraw = () => { releaseMask(); for (const s of [front, next]) if (s) s.stale = true; touchAll(); };
  // El orden de los fondos lo da su id: '00-background', '10-paper', '20-grid'.
  const underlay = registry(underlays, touchPaper);
  function sortUnderlays() { const all = [...underlays].sort(([a], [b]) => (a < b ? -1 : 1)); underlays.clear(); for (const [id, fn] of all) underlays.set(id, fn); }

  /** ¿Cambia el meta cómo se ven los elementos que ya estaban? */
  function looksChanged(was, now) {
    if (was.settings !== now.settings) for (const k in { ...was.settings, ...now.settings }) if (!PAPER_ONLY.has(k) && was.settings[k] !== now.settings[k]) return true;
    if (was.layers === now.layers) return false;
    const look = (list, other) => list.filter((l) => other.some((o) => o.id === l.id)).map((l) => `${l.id} ${l.visible} ${l.opacity}`).join();
    return look(was.layers, now.layers) !== look(now.layers, was.layers);
  }

  events.on('view:change', () => {
    if (maskSession?.writing) releaseMask();
    if (!snapping) { endFade(); track(); moving = changed = true; busy(); }
    needPlace = needLive = needOverlay = true; mirror = 'all'; schedule();
  });
  events.on('doc:load', () => {
    endFade(); front?.drop(); next?.drop(); front = next = null; seen = doc.meta;   // nunca el dibujo anterior con la cámara nueva
    overview.clear(); known = pendingHide = null; tell(); redraw();
  });
  events.on('asset:ready', (id) => {
    releaseMask();
    let dirty = null;
    for (const it of doc.all()) if (it.asset === id || it.alpha === id) dirty = union(dirty, kinds.bounds(it));
    repaint(dirty); touchPaper();
  });
  events.on('doc:change', ({ puts, dels, removed, meta, dirty }) => {
    const added = !meta && !dels.length && !removed.length && puts.length === 1 ? puts[0] : null;
    const writing = added?.type === 'stroke' && doc.list(added.layer).at(-1) === added ? added.layer : null;
    if (!writing || maskSession?.writing !== writing || doc.list(writing).length - maskSession.start >= 128) releaseMask();
    const was = seen, done = known;
    known = null;
    if (done && !meta && !dels.length && !removed.length && puts.length === done.ids.length && puts.every((it) => done.ids.includes(it.id))) { seen = doc.meta; repaint(done.rect); touchOverlay(); return; }
    seen = doc.meta;
    if (meta) { touchAll(); if (looksChanged(was, seen)) return redraw(); }
    if (puts.length === 1 && !dels.length && !removed.length && appendFast(puts[0])) return;
    // Si la tinta queda debajo de otra capa, solo cambia la capa donde se escribe.
    // La copia se renueva cada 128 altas para acotar el trabajo por loseta.
    if (writing && front && !maskSession && !virtual.size && doc.size >= 128) beginMask(writing);
    repaint(dirty, puts.some((it) => kinds.get(it.type)?.long?.(it)));
    touchOverlay();
  });
  new ResizeObserver(resize).observe(stage);
  // Pasar la ventana a otra pantalla cambia la densidad sin cambiar el tamaño en px CSS.
  (function watchDensity() {
    matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', () => { watchDensity(); resize(); }, { once: true });
  })();
  // Android puede quitar la memoria gráfica en segundo plano: al volver, los canvas están vacíos.
  for (const ctx of [paper, base, live, overlay]) {
    ctx.canvas.addEventListener('contextrestored', redraw);
  }
  // En segundo plano se suelta lo que se puede rehacer: con poca memoria, Android cierra antes la pestaña que más gasta.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { busy(); schedule(); return; }
    releaseMask(); tell(); endFade(); overview.clear(); pool.trim(0); front?.keep(screenIn(front));
  });
  for (const type of ['pointerdown', 'pointermove']) stage.addEventListener(type, (e) => { if (e.buttons || e.pressure > 0) penAt = wroteAt = performance.now(); }, { capture: true, passive: true });
  for (const type of ['pointerup', 'pointercancel']) stage.addEventListener(type, () => { penAt = -1e9; }, { capture: true, passive: true });
  resize();

  return {
    get dpr() { return dpr; },
    resize, redraw, repaint: (rect) => repaint(rect),
    requestInk,
    cancelInk(paint) {
      ink.delete(paint);
      if (!ink.size) {
        clearTimeout(inkTimer); cancelAnimationFrame(inkFrame);
        inkTimer = inkFrame = 0; inkAt = nextTip = -Infinity; sentEarly = false;
      }
    },
    /** Pintor en coordenadas del MUNDO sobre el canvas vivo. fn(ctx, env). fn null = quitar. */
    painter: registry(painters, touchLive),
    /** Pintor en coordenadas de PANTALLA (px CSS) para controles sobre el lienzo. */
    overlay: registry(overlays, touchOverlay),
    /** Pintor de fondo en coordenadas del MUNDO: papel y cuadrícula. Se pintan por orden de id. */
    underlay(id, fn) { const off = underlay(id, fn); sortUnderlays(); return off; },
    touchLive, touchOverlay, touchPaper,
    /** Recorre las cajas que tocan rect, en el orden de la capa, sin copiar la lista. */
    visit(layerId, rect, fn) { drain(spatial.visit(doc.list(layerId), rect, fn)); },
    /** La goma añade elementos ocultos durante un arrastre. Se recompone una sola vez por cuadro. */
    hideMore(ids) {
      releaseMask();
      for (const id of ids) {
        if (hidden.has(id)) continue;
        hidden.add(id);
        const it = doc.get(id);
        if (it) pendingHide = union(pendingHide, kinds.bounds(it));
      }
      if (pendingHide) schedule();
    },
    /** Oculta elementos en la base (se están arrastrando o editando). */
    setHidden(ids) {
      releaseMask();
      const before = hidden, diff = [];
      hidden = new Set(ids);
      for (const id of before) if (!hidden.has(id)) diff.push(id);
      for (const id of hidden) if (!before.has(id)) diff.push(id);
      const area = union(pendingHide, unionOf(diff));
      pendingHide = null; repaint(area);
    },
    /** Atenúa capas: fn(layer) → 0..1, o null. Cada módulo usa su key; los activos se multiplican. */
    setLayerAlpha(fn, key = 'layers') {
      if (!fn && !layerAlpha.has(key)) return;
      if (fn) layerAlpha.set(key, fn); else layerAlpha.delete(key);
      redraw();
    },
    /** Elemento provisional pintado como último de su capa (máscaras en vivo). dirty: zona a repintar. */
    setVirtual(layerId, item, dirty) {
      if (!item) {
        virtual.delete(layerId);
        if (!virtual.size) releaseMask();
      } else {
        if (maskSession?.writing) releaseMask();
        if (!virtual.size && front && doc.size >= 64 && ['destination-out', 'multiply'].includes(kinds.composite(item)) && !doc.get(item.id)) beginMask();
        virtual.set(layerId, item);
      }
      repaint(dirty);
    },
    /** Termina la acuarela sobre la copia original antes de soltarla. */
    finishBlend(item, rect) {
      if (!maskSession || !virtual.has(item.layer) || !rect) return false;
      virtual.set(item.layer, item);
      repaint(rect);
      return true;
    },
    /** Estos elementos, que se van a confirmar ya, están pintados por setVirtual salvo en rect (mundo o null). */
    already(ids, rect) { known = { ids, rect }; },
    /** fn() una vez, en el cuadro en que todo lo confirmado queda a la vista. */
    painted(fn) { waiting.push(fn); if (document.hidden || (front && !dirtyTile() && ![...front.tiles.values()].some((t) => t.ctx && t.fresh))) tell(); else schedule(); },
    /**
     * Pinta el dibujo en otro contexto (exportar, miniaturas).
     * { rect (mundo), scale (px por unidad), background: bool, underlays: bool | ids, layers?, only?: Set }
     * matrix (mundo → px) sustituye a rect y scale: vistas giradas.
     */
    renderTo(ctx, { rect, scale, matrix, background = true, underlays: under = false, layers, only }) {
      const m = matrix ?? [scale, 0, 0, scale, -rect.x * scale, -rect.y * scale];
      const clip = { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height }, region = transformRect(invert(m), clip);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (background && doc.settings.background !== 'transparent') { ctx.fillStyle = doc.settings.background; ctx.fillRect(0, 0, clip.w, clip.h); }
      const env = envFor(m, { exporting: true, dpr: 1, rect: matrix ? region : rect });
      for (const [id, fn] of underlays) if (under === true || (under && under.includes(id))) { ctx.save(); ctx.setTransform(...m); fn(ctx, env); ctx.restore(); }
      drain(paint(ctx, { m, env, region, clip, layers, only, scratch: createScratch(), useView: false }));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    },
    /** fn(ahora) en cada cuadro, antes de pintar: lo que mueva se ve en ese mismo cuadro. → cómo quitarla */
    animate(fn) { tickers.add(fn); schedule(); return () => tickers.delete(fn); },
    /** Espera a que no quede nada a medias en pantalla y deja al día las copias .cv-paper y .cv-base. */
    async settled() {
      if (moving && !tickers.size) rest();                         // en un viaje de cámara se espera a que llegue
      do { await new Promise((r) => requestAnimationFrame(r)); } while (tickers.size || moving || unseen() || needLive || !papered);
      syncMirror();
    },
  };
  function unionOf(ids) { let r = null; for (const id of ids) { const it = doc.get(id); if (it) r = union(r, kinds.bounds(it)); } return r; }
}
