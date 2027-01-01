// Goma vectorial y borrado de trazos enteros.

import { STRIDE, boundsOfPoints, rectFromPoints, inflate, intersects, strokePoints } from '../../core/geom.js';
import { clamp, lerp, newId } from '../../core/util.js';
import { cutPoints } from './cut.js';
import { capsulePolygon, subtract, clean, regions, phaseAt } from './area.js';
import { createBar } from './bar.js';

const DEFAULT_SIZE = 12;

export function install(app) {
  const { doc, kinds, scene, view, prefs, style, tools, ui } = app;
  ui.registerIcon('slice', '<path d="M9 19 4 14a2 2 0 0 1 0-3l7-7a2 2 0 0 1 3 0l6 6a2 2 0 0 1 0 3l-6 6H9Z"/><path d="m8 7 9 9M9 19h12"/>');
  ui.registerIcon('erase-item', '<path d="M8.500 19L4.600 15.100a1.800 1.800 0 010-2.500l7.900-7.900a1.800 1.800 0 012.500 0l4.300 4.300a1.800 1.800 0 010 2.500L11.800 19zM8.700 8.600l6.800 6.800M8.500 19H20"/>');

  const activeOnly = () => !doc.settings.autoLayers || prefs.get('eraser.activeOnly', false);
  const isOwn = () => ['slice', 'erase-item'].includes(style.get().tool);
  const size = () => (isOwn() ? style.get().size : prefs.get('eraser.size', DEFAULT_SIZE));
  const setSize = (v) => { if (isOwn()) style.set({ size: v }); else prefs.set('eraser.size', v); };
  const radius = () => Math.max(size() / 2, 0.05 / view.zoom);

  const isMask = (it) => it.brush?.startsWith('mask') || app.brushes.get(it.brush)?.mask;
  function candidates(box, visit) {
    const active = doc.activeLayer.id, only = activeOnly();
    const check = (it) => { if (!it.locked && !isMask(it)) visit(it); };
    for (const layer of doc.layers) {
      if (!layer.visible || layer.locked || (only && layer.id !== active)) continue;
      scene.visit(layer.id, box, check);
    }
  }

  // --- Cursor: círculo del tamaño real de la goma.
  let cursor = null;
  const showCursor = (ev) => { cursor = ev && ev.pointerType !== 'touch' ? ev : null; scene.touchOverlay(); };
  const paintCursor = (ctx) => {
    if (!cursor) return;
    const r = Math.max(2.5, (size() / 2) * view.zoom);
    for (const [w, color] of [[3, 'rgba(255,255,255,.75)'], [1.3, '#22201f']]) {
      ctx.beginPath(); ctx.arc(cursor.sx, cursor.sy, r, 0, Math.PI * 2); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke();
    }
  };

  // --- Cortar. work: id → { item, loops? , parts: [{ item, box }] }; item original intacto hasta soltar.
  let work = null, last = null, steps = 0, needsOrder = false;
  const halfAt = (item) => {
    const own = app.features.ink?.halfWidth;
    return own ? (i) => own(item, i) : () => item.size / 2;
  };
  /**
   * Trazo equivalente cuyos trozos no cambian de forma al volver a dibujarse: suavizado ya aplicado y,
   * si el ancho dependía de la velocidad (que un trozo recalcularía desde cero), pasado a presión.
   */
  function baked(item) {
    const ink = app.features.ink, points = item.smoothing ? ink?.centerline?.(item) : null;
    let out = points ? { ...item, points, smoothing: 0 } : item;
    if (ink?.halfWidth && ['pen', 'fountain'].includes(item.brush) && app.brushes.get('dynamic')) {
      const flat = { ...item, brush: 'dynamic' }, at = (p) => ink.halfWidth({ ...flat, points: [0, 0, p, 0, 0, 0] }, 0);
      const thin = at(0), wide = at(1), widths = out.points.slice(), raw = item.points, last = raw.length / STRIDE - 1;
      // El ancho se lee en el trazo crudo, en el mismo instante: es donde se midió la velocidad.
      for (let i = 0, j = 0; i < widths.length; i += STRIDE) {
        const ms = widths[i + 5];
        while (j < last && raw[(j + 1) * STRIDE + 5] < ms) j++;
        const a = raw[j * STRIDE + 5], b = raw[Math.min(j + 1, last) * STRIDE + 5], t = b > a ? clamp((ms - a) / (b - a), 0, 1) : 0;
        const half = lerp(ink.halfWidth(item, j), ink.halfWidth(item, Math.min(j + 1, last)), t);
        widths[i + 2] = clamp((half - thin) / (wide - thin), 0, 1);
      }
      out = { ...flat, points: widths, smoothing: 0 };
    }
    return out;
  }
  const part = (item, points) => ({ item: { ...item, points }, box: boundsOfPoints(points) });

  function cutLine(entry, capsule, r, box) {
    let touched = false;
    const next = [];
    for (const p of entry.parts) {
      const pieces = intersects(inflate(p.box, entry.half), box) ? cutPoints(p.item.points, capsule, r, halfAt(p.item)) : null;
      if (pieces) { touched = true; for (const pts of pieces) next.push(part(p.item, pts)); } else next.push(p);
    }
    if (touched) entry.parts = next;
    return touched;
  }
  function cutArea(entry, capsule, r) {
    const cut = subtract(entry.loops, capsulePolygon(capsule, r * (1 + phaseAt(steps) * 0.002), phaseAt(steps)));
    if (!cut) return false;
    entry.loops = clean(cut, r * 2e-3);
    const [, , pressure] = entry.source.points;
    entry.parts = regions(entry.loops).map((ring) => part(entry.source, strokePoints(ring, pressure)));
    return true;
  }
  // La caja puede tocar la goma durante muchos pasos sin que lo haga la línea.
  // Las piezas y los contornos se sustituyen al cortar, nunca se mutan.
  const sources = new WeakMap();
  function prepare(item) {
    const source = baked(item), box = boundsOfPoints(source.points);
    const originalBox = source.points === item.points ? box : boundsOfPoints(item.points);
    const half = kinds.bounds(item).w - originalBox.w + item.size;
    if (item.brush === 'fill') {
      const ring = [];
      for (let i = 0; i < source.points.length; i += STRIDE) ring.push([source.points[i], source.points[i + 1]]);
      return { item, source, half, loops: [ring], parts: [] };
    }
    return { item, source, half, loops: null, parts: [{ item: source, box }] };
  }
  function start(item) {
    let original = sources.get(item);
    if (!original) { original = prepare(item); sources.set(item, original); }
    return { ...original };
  }
  function slice(x, y) {
    const r = radius(), capsule = { ax: last[0], ay: last[1], bx: x, by: y };
    const box = inflate(rectFromPoints(last[0], last[1], x, y), r);
    const fresh = [];
    let changed = false;
    last = [x, y]; steps++;
    candidates(box, (item) => {
      if (item.type !== 'stroke') return;
      const known = work.get(item.id), entry = known ?? start(item);
      if (!(entry.loops ? cutArea(entry, capsule, r) : cutLine(entry, capsule, r, box))) return;
      if (!known) { work.set(item.id, entry); fresh.push(item.id); }
      changed = true;
    });
    if (fresh.length) { needsOrder = true; scene.hideMore(fresh); }
    if (changed) scene.touchLive();
  }
  const inOrder = (map) => {
    const rank = new Map(doc.layers.map((l, i) => [l.id, i]));
    return new Map([...map].sort(([, a], [, b]) => rank.get(a.item.layer) - rank.get(b.item.layer) || a.item.z - b.item.z));
  };
  const paintWork = (ctx, env) => {
    if (needsOrder) { work = inOrder(work); needsOrder = false; }
    for (const { parts } of work.values()) for (const { item } of parts) {
      if (isMask(item)) continue;
      ctx.globalCompositeOperation = kinds.composite(item);
      kinds.draw(ctx, item, env);
    }
  };
  function finishSlice(keep) {
    if (!work) return;
    const done = work;
    work = null; needsOrder = false;
    scene.painter('eraser', null);
    if (keep && done.size) {
      doc.commit('Goma', (tx) => {
        // Una sola pasada por capa aunque el gesto divida miles de trazos.
        const positions = new Map();
        for (const { item, parts } of done.values()) {
          if (doc.get(item.id) !== item) continue;       // cambió desde otro dispositivo: se respeta
          tx.del(item.id);
          if (!parts.length) continue;
          let above;
          if (parts.length > 1) {
            const list = doc.list(item.layer);
            if (!positions.has(item.layer)) positions.set(item.layer, new Map(list.map((it, i) => [it.id, i])));
            above = list[positions.get(item.layer).get(item.id) + 1];
          }
          const gap = (above ? above.z - item.z : 1) / (parts.length + 1);
          parts.forEach((p, i) => {
            // Un fragmento ya no es una figura ni un conector completo.
            const { figure, connector, ...stroke } = p.item;
            tx.put({ ...stroke, id: newId(), z: item.z + gap * i });
          });
        }
      });
    }
    scene.setHidden([]);
  }
  const sweep = (ev, step) => { for (const e of ev.coalesced ?? [ev]) step(e.x, e.y); showCursor(ev); };

  // --- Borrar elementos enteros.
  let gone = null;
  function erase(x, y) {
    const r = Math.max(radius(), 3 / view.zoom), [ax, ay] = last, fresh = [];
    const n = Math.min(64, Math.ceil(Math.hypot(x - ax, y - ay) / r)) || 1;
    candidates(inflate(rectFromPoints(ax, ay, x, y), r), (item) => {
      if (gone.has(item.id)) return;
      for (let i = 0; i <= n; i++) {
        if (!kinds.hit(item, ax + ((x - ax) * i) / n, ay + ((y - ay) * i) / n, r)) continue;
        gone.add(item.id); fresh.push(item.id); break;
      }
    });
    last = [x, y];
    if (fresh.length) scene.hideMore(fresh);
  }
  function finishErase(keep) {
    if (!gone) return;
    const ids = gone;
    gone = null;
    if (keep && ids.size) doc.commit('Borrar trazo', (tx) => { for (const id of ids) tx.del(id); });
    scene.setHidden([]);
  }

  const bar = createBar(app, { activeOnly, size, setSize, isOwn });
  const shared = {
    menu: true, holdable: false, cursor: 'none', uses: { size: true, opacity: false, smoothing: false, color: false }, defaults: { size: DEFAULT_SIZE },
    onHover: showCursor,
  };
  const lifecycle = (end) => ({
    activate() { scene.overlay('eraser', paintCursor); },
    deactivate() { end(false); cursor = null; scene.overlay('eraser', null); },
  });
  tools.register({
    ...shared, ...lifecycle(finishSlice), id: 'slice', name: 'Goma', icon: 'slice',
    description: 'Borra la parte del trazo que tocas. Los fragmentos restantes se pueden editar.',
    onDown(ev) { work = new Map(); last = [ev.x, ev.y]; scene.painter('eraser', paintWork); slice(ev.x, ev.y); showCursor(ev); },
    onMove(ev) { if (work) sweep(ev, slice); },
    onUp(ev) { if (work) slice(ev.x, ev.y); finishSlice(true); },
    onCancel() { finishSlice(false); },
  });
  tools.register({
    ...shared, ...lifecycle(finishErase), id: 'erase-item', name: 'Borrar trazo', icon: 'erase-item',
    description: 'Borra entero cada trazo que tocas.',
    onDown(ev) { gone = new Set(); last = [ev.x, ev.y]; erase(ev.x, ev.y); showCursor(ev); },
    onMove(ev) { if (gone) sweep(ev, erase); },
    onUp() { finishErase(true); },
    onCancel() { finishErase(false); },
  });
  return { bar: bar.el };
}
