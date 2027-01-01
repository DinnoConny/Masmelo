// El trazo mientras se dibuja, encima del dibujo. Lo ya firme se pinta una sola vez en un lienzo grande;
// la cola, en otro pequeño que sigue a la punta y es lo único que cambia en cada cuadro: el trabajo no crece
// con el trazo. Solo se recortan trazos terminados si se acumulan a la espera de la escena.
// Al soltar, el lienzo sigue a la vista hasta que la escena tiene pintado el trazo; otro trazo usa otro lienzo.
// La acuarela va dentro de su capa con scene.setVirtual.

import { union, inflate, transformRect, multiply, invert, STRIDE } from '../../core/geom.js';
import { Tracer } from './tracer.js';

const NONE = { x: 0, y: 0, w: 0, h: 0 };
const SPARE_MS = 4000;     // lo que dura un lienzo de más tras escribir muy rápido

export function createLive({ scene, renderer, view, events, stage, prefs }) {
  const options = { desynchronized: prefs.get('lowLatency', /Android/.test(navigator.userAgent)) };
  const boards = [];                                       // uno por trazo a la vista: el que se dibuja y los que esperan su copia nítida
  const pending = new Set();
  let trim = 0;

  // Una ráfaga sobre capas densas puede dejar varios trazos esperando. Conservar
  // solo sus píxeles ocupados evita reservar una pantalla completa por cada uno.
  function keepUntilPainted(b) {
    const r = b.used;
    if (!r && b.tip.hidden) { b.free(); return; }
    if (!r || !b.tip.hidden || r.w * r.h > b.sheet.width * b.sheet.height / 4 || !boards.some((x) => x !== b && x.busy)) {
      scene.painted(b.free); return;
    }
    const crop = document.createElement('canvas'), group = b.group.cloneNode(false);
    crop.width = r.w; crop.height = r.h;
    const ctx = crop.getContext('2d');
    if (!ctx) { scene.painted(b.free); return; }
    ctx.drawImage(b.sheet, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    crop.className = 'cv-ink-tip';
    const scale = scene.dpr;
    crop.style.cssText = `width:${r.w / scale}px;height:${r.h / scale}px;transform:translate(${r.x / scale}px,${r.y / scale}px)`;
    group.append(crop); b.group.before(group);
    const snapshot = { group, view: b.view };
    pending.add(snapshot); b.free();
    scene.painted(() => { pending.delete(snapshot); group.remove(); crop.width = 0; });
  }

  function createBoard() {
    const group = document.createElement('div'), sheet = document.createElement('canvas'), tip = document.createElement('canvas');
    group.className = 'cv'; group.style.transformOrigin = '0 0';
    sheet.className = 'cv cv-ink'; tip.className = 'cv-ink-tip'; tip.hidden = true; tip.width = tip.height = 0;
    group.append(sheet, tip);                              // la opacidad va en el grupo: donde se pisan no se oscurece
    const ctx = sheet.getContext('2d', options), b = {
      group, sheet, tip, ctx, end: tip.getContext('2d', options), busy: false, owner: null, used: null, view: null,   // used: zona pintada, en px
      schedule(early = false) { if (b.owner) scene.requestInk(b.owner, early); },
      wipe() { const r = b.used; if (!r) return; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(r.x, r.y, r.w, r.h); b.used = null; },
      clear() { b.wipe(); tip.hidden = true; },
      free() {
        b.clear(); b.owner = null; b.busy = false; clearTimeout(trim);
        trim = setTimeout(() => { for (const x of boards.slice(1)) if (!x.busy) { boards.splice(boards.indexOf(x), 1); x.group.remove(); x.sheet.width = x.tip.width = 0; } }, SPARE_MS);
      },
    };
    boards.push(b);
    return b;
  }
  function takeBoard() {
    const b = boards.find((x) => !x.busy) ?? createBoard();
    b.busy = true; b.group.style.transform = '';
    stage.insertBefore(b.group, stage.querySelector('.cv-live'));       // el último trazo, encima
    return b;
  }
  createBoard(); stage.insertBefore(boards[0].group, stage.querySelector('.cv-live'));
  events.on('view:change', () => {
    for (const b of [...boards, ...pending]) {
      if (b.busy === false) continue;
      if (b.owner) b.schedule(); else if (b.view) b.group.style.transform = `matrix(${multiply(view.matrix, invert(b.view)).join()})`;    // en espera: se mueve con el dibujo
    }
  });
  /** Caja del mundo → px enteros dentro del lienzo, o null. */
  function pixels(sheet, m, box) {
    const r = transformRect(m, box), x = Math.max(0, Math.floor(r.x) - 1), y = Math.max(0, Math.floor(r.y) - 1);
    const w = Math.min(sheet.width, Math.ceil(r.x + r.w) + 1) - x, h = Math.min(sheet.height, Math.ceil(r.y + r.h) + 1) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  }

  /** proto: elemento sin puntos · layers(caja) → ids de las capas donde se ve ya mezclado; null para pintarlo encima. */
  function begin(proto, spec, { layers = null, pen = false } = {}) {
    const early = pen && ['strip', 'line', 'nib', 'dots', 'pencil'].includes(spec.mode);
    const insets = renderer.insetsOf(spec, { size: proto.size, unit: proto.unit });
    const direct = spec.mode === 'pencil', layered = spec.mode !== 'area' && spec.mode !== 'water';
    let item, tracer, g, chunks, rest, ahead, drawn, matrix = null, lastTail = null, box = null, fresh = 0, ended = false, late = 0, done = false;
    const shown = new Set();                               // capas que ya llevan el trazo provisional
    reset(proto);
    const board = layers ? null : takeBoard(), { group, sheet, tip, ctx, end } = board ?? {};
    if (board) { board.clear(); board.owner = paint; group.style.opacity = direct || !layered ? 1 : proto.opacity; }

    function reset(next) {
      item = next;
      tracer = new Tracer(spec, { size: item.size, smoothing: item.smoothing, unit: item.unit });
      g = { V: tracer.V, size: item.size, unit: item.unit, raw: tracer.s === 0, m: null, live: true };
      chunks = []; rest = []; ahead = []; matrix = null; fresh = 0;
    }
    const wrap = (range) => renderer.wrap(spec, tracer.V, g)(range);
    const sync = () => { for (let i = chunks.length; i < tracer.ranges.length; i++) { const c = wrap(tracer.ranges[i]); chunks.push(c); box = union(box, c.box); } };
    const boxOf = (list) => list.reduce((b, c) => union(b, c.box), null);

    function update() {
      if (board) { board.schedule(early); return; }
      late ||= requestAnimationFrame(() => { late = 0; if (!ended) blend(); });       // una mezcla por cuadro
    }
    /** Mezcla el trazo en sus capas. */
    function blend() {
      sync();
      const before = fresh;
      fresh = chunks.length;
      tracer.preview(rest, (ranges) => {
        const now = ranges.map((r) => wrap(r).freeze(insets)), reachNow = boxOf(now);
        let dirty = inflate(union(union(lastTail, reachNow), boxOf(chunks.slice(before))) ?? NONE, 2 * item.unit);
        lastTail = reachNow;
        const ghost = { ...item, points: [] };
        const geo = { ...g, V: { x: [tracer.V.x[0]], y: [tracer.V.y[0]] }, chunks: [...chunks, ...now], dirty };
        renderer.set(ghost, geo);
        const reach = union(box, reachNow);
        if (reach) for (const l of layers(reach)) if (!shown.has(l)) { shown.add(l); dirty = geo.dirty = inflate(reach, 2 * item.unit); }
        virtual(ghost, dirty);
        geo.dirty = null;                                  // si la escena repinta otra zona, se dibuja entero
      });
    }
    /** Una sola repintada para todas las capas: las demás solo anotan el trazo. */
    function virtual(ghost, dirty) { const ids = [...shown]; ids.forEach((l, i) => scene.setVirtual(l, ghost, i === ids.length - 1 ? dirty : null)); }

    function preview(use) {
      if (done) use([]);  // finish ya añadió la punta definitiva, incluso en los trazos de un solo punto
      else tracer.preview(ahead.length ? [...rest, ...ahead] : rest, use);
    }
    function paint() {
      if (!tracer.count && !rest.length) return;
      const m = multiply([scene.dpr, 0, 0, scene.dpr, 0, 0], view.matrix), env = { zoom: Math.hypot(m[0], m[1]), live: true, exporting: false, dpr: scene.dpr };
      const w = Math.max(1, Math.round(view.w * scene.dpr)), h = Math.max(1, Math.round(view.h * scene.dpr));
      if (sheet.width !== w || sheet.height !== h) { sheet.width = w; sheet.height = h; tip.width = tip.height = 0; board.used = null; matrix = null; }
      board.view = view.matrix; group.style.transform = '';
      if (!layered || !matrix || matrix.some((v, i) => v !== m[i])) { board.wipe(); matrix = m; drawn = 0; }
      sync();
      const margin = spec.wire ? (item.size * scene.dpr) / env.zoom : item.unit;
      preview((ranges) => {
        const now = ranges.map(wrap), origin = [tracer.V.x[0], tracer.V.y[0]];
        if (!layered) {
          const ghost = { ...item }, r = pixels(sheet, m, inflate(union(box, boxOf(now)), margin));
          renderer.set(ghost, { ...g, chunks: [...chunks, ...now] });
          if (!r) return;
          board.used = r;
          ctx.save(); ctx.setTransform(...m); renderer.draw(ctx, ghost, env); ctx.restore();
          return;
        }
        const put = (to, k) => (direct ? renderer.pencil(to, item, spec, g, [k], env, origin) : renderer.solid(to, item, spec, g, [k], spec.mode === 'soft' ? null : k.path(), env));
        if (drawn < chunks.length) {
          ctx.setTransform(...m); ctx.globalAlpha = 1;
          for (; drawn < chunks.length; drawn++) { put(ctx, chunks[drawn]); const r = pixels(sheet, m, inflate(chunks[drawn].box, margin)); if (r) board.used = union(board.used, r); }
        }
        const r = now.length ? pixels(sheet, m, inflate(boxOf(now), margin)) : null;
        tip.hidden = !r;
        if (!r) return;
        if (tip.width < r.w || tip.height < r.h) {
          tip.width = Math.max(tip.width, Math.ceil(r.w / 256) * 256); tip.height = Math.max(tip.height, Math.ceil(r.h / 256) * 256);
          tip.style.width = `${tip.width / scene.dpr}px`; tip.style.height = `${tip.height / scene.dpr}px`;
        } else { end.setTransform(1, 0, 0, 1, 0, 0); end.clearRect(0, 0, tip.width, tip.height); }
        tip.style.transform = `translate(${r.x / scene.dpr}px,${r.y / scene.dpr}px)`;
        end.setTransform(m[0], m[1], m[2], m[3], m[4] - r.x, m[5] - r.y); end.globalAlpha = 1;
        for (const k of now) put(end, k);
      });
    }

    return {
      /** fixed: puntos definitivos; pending: el último, aún provisional; predicted: solo para la vista. */
      add(fixed, pending, predicted = []) { if (fixed.length) tracer.push(fixed); rest = pending; ahead = predicted; update(); },
      /** Cambia el trazo entero (forma reconocida). */
      replace(next, points) {
        const old = union(box, lastTail);
        reset(next); box = null; lastTail = old;
        tracer.push(points.slice(0, -STRIDE)); rest = points.slice(-STRIDE); update();
      },
      dropAhead() { if (ahead.length) { ahead = []; board?.schedule(); } },
      /** Quita el trazo vivo. wait: lo ya confirmado sigue viéndose aquí hasta que la escena lo tenga pintado. */
      end({ cancelled = false, wait = false } = {}) {
        if (ended) return;
        ended = true;
        if (layers) { virtual(null, cancelled ? inflate(union(box, lastTail) ?? NONE, 2 * item.unit) : null); return; }
        scene.cancelInk(board.owner); board.owner = null;
        if (wait) keepUntilPainted(board); else board.free();
      },
      /** Cierra la línea: con los mismos puntos, los elementos guardados no recalculan nada. */
      close() {
        if (done) return;
        done = true; ahead = [];
        if (rest.length) { tracer.push(rest); rest = []; }
        tracer.finish();
        // Si llegaron muchas muestras sin un cuadro intermedio, deja el trabajo a las
        // losetas. Lo ya visible sigue en pantalla hasta que estén listas.
        if (!board) sync();
        else if (tracer.ranges.length - (drawn ?? 0) <= 2 && (layered || tracer.count <= 100)) paint();
      },
      adopt(saved) { renderer.adopt(saved, tracer, chunks); },
      /** Lo que aún no se ve en las capas donde ya está mezclado: { layers, rect }. */
      get pending() { const r = union(lastTail, boxOf(chunks.slice(fresh))); return { layers: [...shown], rect: r && inflate(r, 2 * item.unit) }; },
    };
  }
  return { begin };
}
