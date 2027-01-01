// Trazos ajustados: del recorrido libre a una polilínea limpia. Puro, sin DOM.
import { nearestNode, directions, nodeOnLine, intersectLines, vanishing } from './lattice.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Quita puntos repetidos y los que no cambian la dirección. */
export function cleanPairs(pairs, eps = 1e-6) {
  const out = [];
  for (const p of pairs) {
    if (out.length && dist(out[out.length - 1], p) <= eps) continue;
    while (out.length > 1) {
      const a = out[out.length - 2], b = out[out.length - 1], l = dist(a, b) * dist(b, p);
      const dot = (b[0] - a[0]) * (p[0] - b[0]) + (b[1] - a[1]) * (p[1] - b[1]), crs = (b[0] - a[0]) * (p[1] - b[1]) - (b[1] - a[1]) * (p[0] - b[0]);
      if (dot > 0 && Math.abs(crs) < 1e-6 * l) out.pop(); else break;
    }
    out.push(p);
  }
  return out;
}

/** Recorre la red de nodo en nodo siguiendo al puntero. Solo redes regulares con cruces. */
export function latticeWalk(cfg, start, step, { traceback = true } = {}) {
  const dirs = directions(cfg, 0, 0, cfg.type === 'dot').flatMap(([x, y], i) => {
    const l = step * (cfg.type === 'dot' && i % 2 ? Math.SQRT2 : 1);        // diagonales entre puntos
    return [[x * l, y * l, l], [-x * l, -y * l, l]];
  });
  const nodes = [start];
  function best(x, y) {
    const n = nodes[nodes.length - 1];
    let pick = null, top = 0;
    for (const d of dirs) {
      const t = ((x - n[0]) * d[0] + (y - n[1]) * d[1]) / (d[2] * d[2]);
      // Entre candidatos gana el que deja el puntero más cerca.
      const gain = dist(n, [x, y]) - dist([n[0] + d[0], n[1] + d[1]], [x, y]);
      if (t > 0 && (!pick || gain > top)) { pick = { d, t }; top = gain; }
    }
    return pick;
  }
  function advance(x, y, need) {
    for (let guard = 0; guard < 4000; guard++) {
      const b = best(x, y);
      if (!b || b.t < need) return b;
      const n = nodes[nodes.length - 1], q = [n[0] + b.d[0], n[1] + b.d[1]], prev = nodes[nodes.length - 2];
      if (prev && dist(prev, q) < step * 0.01) { if (!traceback) return null; nodes.pop(); } else nodes.push(q);
    }
    return null;
  }
  let last = start;
  return {
    move(x, y) {
      last = [x, y];
      const b = advance(x, y, 0.62), n = nodes[nodes.length - 1];
      if (!b || b.t < 0.12) return n;
      const q = [n[0] + b.d[0], n[1] + b.d[1]], prev = nodes[nodes.length - 2];
      if (!traceback && prev && dist(prev, q) < step * 0.01) return n;
      return [n[0] + b.d[0] * b.t, n[1] + b.d[1] * b.t];
    },
    finish() { advance(...last, 0.5); return cleanPairs(nodes, step * 0.001); },
  };
}

/** Renglones: avanza libre a lo largo y salta de línea en vertical. */
export function linedWalk(cfg, start, step) {
  const a = (cfg.angle * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a), pts = [start];
  let cur = start;
  return {
    move(x, y) {
      const o = -(x - cur[0]) * uy + (y - cur[1]) * ux, t = (x - cur[0]) * ux + (y - cur[1]) * uy;
      const along = [cur[0] + ux * t, cur[1] + uy * t];
      if (Math.abs(o) > step * 0.62) {
        const k = Math.round(o / step) * step;
        cur = [along[0] - uy * k, along[1] + ux * k];
        pts.push(along, cur);
      } else cur = along;
      return cur;
    },
    finish() { return cleanPairs([...pts, cur], step * 0.001); },
  };
}

/**
 * Solo direcciones de la cuadrícula. turn: desvío (mundo) que hace falta para girar.
 * onGrid: las esquinas y el final caen en cruces de la red.
 */
export function alignWalk(cfg, start, { turn, turns = true, traceback = true, onGrid = false, step = 1 }) {
  const corners = [start], trail = [start];
  let dir = null, reach = 0, pos = start, last = start;
  const anchor = () => corners[corners.length - 1];
  const fix = (p, d) => (onGrid ? nodeOnLine(cfg, p, d, step) : p);
  function pickDir(from, vx, vy, skip = null) {
    let best = null, top = 0;
    for (const d of directions(cfg, ...from)) {
      if (skip && Math.abs(d[0] * skip[1] - d[1] * skip[0]) < 0.12) continue;
      const t = vx * d[0] + vy * d[1];
      if (Math.abs(t) > top) { top = Math.abs(t); best = t < 0 ? [-d[0], -d[1]] : d; }
    }
    return best;
  }
  return {
    move(x, y) {
      last = [x, y]; trail.push(last);
      while (trail.length > 2 && dist(trail[1], last) > turn) trail.shift();
      const a = anchor(), vx = x - a[0], vy = y - a[1];
      if (!dir || !turns || (Math.hypot(vx, vy) < turn * 2.5 && reach < turn * 2.5)) {
        if (Math.hypot(vx, vy) < turn * 0.5) return (pos = a);
        dir = pickDir(a, vx, vy) ?? dir; reach = 0;
        if (!dir) return (pos = a);
      }
      let t = Math.max(0, vx * dir[0] + vy * dir[1]);
      const off = Math.abs(vx * dir[1] - vy * dir[0]);
      if (turns && off > turn) {
        const w = [x - trail[0][0], y - trail[0][1]], next = pickDir(last, ...w, dir);
        const along = Math.abs(w[0] * dir[0] + w[1] * dir[1]), side = next && Math.abs(w[0] * next[0] + w[1] * next[1]);
        const c = next && side > along && intersectLines(...a, ...dir, x, y, ...next);
        if (c) {
          let ct = (c[0] - a[0]) * dir[0] + (c[1] - a[1]) * dir[1];
          if (ct > -turn) {
            const corner = ct <= 0 ? a : fix(c, dir);
            if (dist(corner, a) > turn * 0.5) corners.push(corner);
            const b = anchor();
            dir = pickDir(b, x - b[0], y - b[1]) ?? next;
            reach = t = Math.max(0, (x - b[0]) * dir[0] + (y - b[1]) * dir[1]);
            return (pos = [b[0] + dir[0] * t, b[1] + dir[1] * t]);
          }
        }
      }
      if (traceback) reach = t; else t = reach = Math.max(reach, t);
      return (pos = [a[0] + dir[0] * t, a[1] + dir[1] * t]);
    },
    finish() {
      const a = anchor(), end = dir ? fix(pos, dir) : pos;
      return cleanPairs(dist(a, end) > turn * 0.4 || corners.length < 2 ? [...corners, end] : corners, turn * 0.001);
    },
  };
}

/** Elige el recorrido según los ajustes. px: unidades del mundo por píxel de pantalla. */
export function createWalk(cfg, start, { step, px }) {
  const s = cfg.snap, grid = s.grid && cfg.on;
  const from = grid && !start.fixed ? nearestNode(cfg, ...start, step) : [start[0], start[1]];
  const opts = { turn: 14 * px, turns: s.turns, traceback: s.traceback, step };
  if (grid && !s.align && !vanishing(cfg.type)) return cfg.type === 'lined' ? linedWalk(cfg, from, step) : latticeWalk(cfg, from, step, opts);
  if (grid || s.align) return alignWalk(cfg, from, { ...opts, onGrid: grid && cfg.type !== 'lined' });
  return null;
}

/** Lleva el final de una polilínea a k sin torcer el último tramo cuando hay una esquina que mover. */
export function joinEnd(pairs, k) {
  const n = pairs.length, out = pairs.slice();
  if (n < 2) return [...out, k];
  if (n > 2) {
    const [a, b, c] = out.slice(-3), q = intersectLines(...a, b[0] - a[0], b[1] - a[1], ...k, c[0] - b[0], c[1] - b[1]);
    if (q && dist(q, b) <= dist(k, c) * 3 + 1e-9) out[n - 2] = q;
  }
  out[n - 1] = k;
  return cleanPairs(out);
}

/** Corre un extremo de un trazo libre hasta k repartiendo el desvío por la zona cercana. Muta y devuelve pts. */
export function pullEnd(pts, k, stride) {
  const n = pts.length / stride, e = (n - 1) * stride, dx = k[0] - pts[e], dy = k[1] - pts[e + 1], span = Math.hypot(dx, dy) * 5;
  if (!span) return pts;
  let walked = 0, px = pts[e], py = pts[e + 1];
  for (let i = e; i >= 0; i -= stride) {
    const x = pts[i], y = pts[i + 1];
    walked += Math.hypot(x - px, y - py); px = x; py = y;
    const w = 1 - walked / span;
    if (w <= 0) break;
    pts[i] = x + dx * w; pts[i + 1] = y + dy * w;
  }
  return pts;
}

/** Candidato más cercano dentro de la tolerancia, o null. */
export function nearestPoint(list, x, y, tol) {
  let best = null, bd = tol;
  for (const p of list) { const d = Math.hypot(p[0] - x, p[1] - y); if (d <= bd) { bd = d; best = p; } }
  return best;
}
