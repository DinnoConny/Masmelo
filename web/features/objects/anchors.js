// El anclaje guarda el tramo y la fracción tocados sobre el contorno. Al girar o
// redimensionar la figura, el extremo sigue ese mismo sitio y no salta a otra cara.
import { boundsOfPoints, STRIDE, union } from '../../core/geom.js';

function outlinePorts(items) {
  const box = items.reduce((b, it) => union(b, boundsOfPoints(it.points)), null);
  if (!box) return [];
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2, ports = [];
  function offer(id, port, x, y, at) {
    const prev = ports[port];
    if (!prev || Math.hypot(x - cx, y - cy) > Math.hypot(prev.x - cx, prev.y - cy)) ports[port] = { id, port, x, y, at };
  }
  for (const { id, points: p } of items) {
    for (let i = 0; i + STRIDE < p.length; i += STRIDE) {
      const x = p[i], y = p[i + 1], dx = p[i + STRIDE] - x, dy = p[i + STRIDE + 1] - y;
      if (dx) {
        const t = (cx - x) / dx, yy = y + t * dy;
        if (t >= 0 && t <= 1) offer(id, yy < cy ? 0 : 2, cx, yy, i / STRIDE + t);
      }
      if (dy) {
        const t = (cy - y) / dy, xx = x + t * dx;
        if (t >= 0 && t <= 1) offer(id, xx < cx ? 3 : 1, xx, cy, i / STRIDE + t);
      }
    }
  }
  return ports.filter(Boolean);
}

function position(it, { port, at }, kinds) {
  if (!it || it.connector) return null;
  if (it.type === 'image' || it.type === 'text') {
    const points = kinds.outline(it);
    if (points.length < 4 || !Number.isInteger(port) || port < 0 || port > 3) return null;
    const [x, y] = points[port], [u, v] = points[(port + 1) % 4];
    return [(x + u) / 2, (y + v) / 2];
  }
  const p = it.points;
  if (!p || !Number.isFinite(at) || at < 0 || at > p.length / STRIDE - 1) return null;
  const k = Math.floor(at), t = at - k, i = k * STRIDE, j = Math.ceil(at) * STRIDE;
  return [p[i] + t * (p[j] - p[i]), p[i + 1] + t * (p[j + 1] - p[i + 1])];
}

export function createAnchors({ doc, kinds, view, events }, { endpoints, reshape }) {
  function anchors() {
    const groups = new Map(), out = [];
    for (const it of doc.all()) {
      if (it.connector || !doc.layer(it.layer)?.visible) continue;
      if (it.type === 'image' || it.type === 'text') {
        for (let port = 0; port < 4; port++) {
          const p = position(it, { port }, kinds);
          if (p) out.push({ id: it.id, port, x: p[0], y: p[1] });
        }
      } else if (it.type === 'stroke' && (it.figure || it.group) && it.points?.length >= STRIDE && !String(it.brush).startsWith('mask')) {
        const key = it.group || it.id;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(it);
      }
    }
    for (const items of groups.values()) out.push(...outlinePorts(items));
    return out;
  }

  function nearest(list, ev) {
    let best = (ev.pointerType === 'touch' ? 26 : 20) / view.zoom, match = null;
    for (const a of list) {
      const d = Math.hypot(a.x - ev.x, a.y - ev.y);
      if (d < best) { best = d; match = a; }
    }
    return match;
  }

  function drawAnchors(ctx, list, active) {
    ctx.save();
    for (const a of list) {
      const [x, y] = view.toScreen(a.x, a.y);
      if (x < -8 || x > view.w + 8 || y < -8 || y > view.h + 8) continue;
      const hot = a === active;
      ctx.fillStyle = hot ? '#c4746a' : '#fff';
      ctx.lineWidth = hot ? 2 : 1.5;
      ctx.strokeStyle = hot ? '#fff' : '#c4746a';
      ctx.beginPath(); ctx.arc(x, y, hot ? 7 : 4.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  // Índice incremental. No se recorre todo el dibujo al confirmar un trazo de lápiz.
  const links = new Map(), attached = new Map();
  const targets = (c) => [c.a?.id, c.b?.id].filter(Boolean);
  function add(it) {
    const key = it.connector?.id;
    if (!key) return;
    if (!links.has(key)) links.set(key, new Set());
    links.get(key).add(it.id);
    for (const id of targets(it.connector)) {
      if (!attached.has(id)) attached.set(id, new Set());
      attached.get(id).add(it.id);
    }
  }
  const reload = () => { links.clear(); attached.clear(); for (const it of doc.all()) add(it); };
  reload();
  events.on('doc:load', reload);
  events.on('doc:change', ({ puts, removed }) => {
    for (const it of removed) {
      const key = it.connector?.id, ids = links.get(key);
      if (ids?.delete(it.id) && !ids.size) links.delete(key);
      if (key) for (const id of targets(it.connector)) {
        const refs = attached.get(id);
        if (refs?.delete(it.id) && !refs.size) attached.delete(id);
      }
    }
    for (const it of puts) add(it);
  });

  // Misma transacción que la figura: mover, borrar, deshacer y sincronizar son atómicos.
  events.on('doc:beforecommit', ({ tx, puts, dels }) => {
    if (!links.size) return;
    const layers = tx.pending().layers;
    const removedLayer = layers !== doc.layers && doc.layers.some((l) => !layers.some((n) => n.id === l.id));
    const affected = new Set();
    function touch(id) {
      const key = doc.get(id)?.connector?.id;
      if (key) affected.add(key);
      for (const part of attached.get(id) ?? []) affected.add(doc.get(part)?.connector?.id);
    }
    if (!removedLayer) {
      for (const id of puts.keys()) touch(id);
      for (const id of dels) touch(id);
    }
    const current = (id) => {
      const it = tx.get(id);
      return removedLayer && it && !layers.some((l) => l.id === it.layer) ? null : it;
    };
    for (const group of removedLayer ? links.keys() : affected) {
      const ids = links.get(group);
      if (!ids) continue;
      const items = [...ids].map(current).filter((it) => it?.connector?.id === group);
      if (!items.length) continue;
      const pair = endpoints(items);
      if (!pair) {
        // Si se corta una parte, las restantes vuelven a ser trazos independientes.
        for (const { connector, ...it } of items) tx.put(it);
        continue;
      }
      const binds = [items[0].connector.a, items[0].connector.b];
      const changed = items.some((it) => puts.has(it.id));
      let update = false, redraw = false;
      binds.forEach((ref, i) => {
        if (!ref) return;
        const target = current(ref.id);
        if (!changed && target === doc.get(ref.id)) return;
        const p = target?.type === 'stroke' && !target.figure && !target.group ? null : position(target, ref, kinds);
        if (!p) { binds[i] = null; update = true; return; }
        if (Math.hypot(p[0] - pair[i][0], p[1] - pair[i][1]) <= 1e-7) return;
        // Mover solo el conector suelta el extremo. Mover la figura arrastra el extremo.
        if (changed && target === doc.get(ref.id)) binds[i] = null;
        else { pair[i] = p; redraw = true; }
        update = true;
      });
      if (redraw) for (const it of reshape(items, pair, ...binds)) tx.put(it);
      else if (update) for (const it of items) tx.put({ ...it, connector: { ...it.connector, a: binds[0], b: binds[1] } });
    }
  });
  return { anchors, nearest, drawAnchors };
}
