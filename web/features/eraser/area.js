// Resta de una cápsula a un área dibujada a mano (rellenos). Puro.
//
// Un área es una lista de contornos [[x, y], …]; puede cruzarse consigo misma. Se conserva lo
// de fuera de la cápsula y se cierra con su borde, recorrido tantas veces como vueltas daba el
// área ahí: así los extremos siempre casan y no hay casos especiales.

/** Polígono convexo, en sentido positivo, que aproxima la cápsula. phase desfasa los vértices para no repetir bordes. */
export function capsulePolygon({ ax, ay, bx, by }, r, phase = 0, sides = 36) {
  const ang = Math.atan2(by - ay, bx - ax), half = sides / 2, out = [];
  const arc = (cx, cy, from) => { for (let i = 0; i < half; i++) { const t = from + ((i + phase) / half) * Math.PI; out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); } };
  arc(bx, by, ang - Math.PI / 2); arc(ax, ay, ang + Math.PI / 2);
  return out;
}

export function signedArea(loop) {
  let s = 0;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) s += loop[j][0] * loop[i][1] - loop[i][0] * loop[j][1];
  return s / 2;
}
export function winding(loops, x, y) {
  let w = 0;
  for (const loop of loops) for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [ax, ay] = loop[j], [bx, by] = loop[i];
    if ((ay <= y) === (by <= y)) continue;
    const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
    if (by > ay ? side > 0 : side < 0) w += by > ay ? 1 : -1;
  }
  return w;
}

/** area − cápsula convexa. Devuelve null si no se tocan. */
export function subtract(loops, clip) {
  const m = clip.length;
  const normals = clip.map(([ax, ay], i) => { const [bx, by] = clip[(i + 1) % m]; return [ay - by, bx - ax]; });
  const depth = (p, i) => (p[0] - clip[i][0]) * normals[i][0] + (p[1] - clip[i][1]) * normals[i][1];   // > 0 = dentro
  const isIn = (p) => { for (let i = 0; i < m; i++) if (depth(p, i) <= 0) return false; return true; };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of clip) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const near = ([ax, ay], [bx, by]) => !((ax < x0 && bx < x0) || (ax > x1 && bx > x1) || (ay < y0 && by < y0) || (ay > y1 && by > y1));

  // Cruce del segmento a→b con el borde: [t de entrada, lado, t de salida, lado].
  function crossing(a, b) {
    let t0 = -Infinity, e0 = -1, t1 = Infinity, e1 = -1;
    for (let i = 0; i < m; i++) {
      const da = depth(a, i), db = depth(b, i);
      if (da === db) { if (da <= 0) return null; continue; }
      const t = da / (da - db);
      if (db > da) { if (t > t0) { t0 = t; e0 = i; } } else if (t < t1) { t1 = t; e1 = i; }
    }
    return t0 < t1 ? [t0, e0, t1, e1] : null;
  }

  const nodes = [], whole = [], chains = [];   // nodo: { p, at (posición en el borde), enter }
  let touched = false;
  const node = (a, b, t, edge, enter) => {
    const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], c = clip[edge], d = clip[(edge + 1) % m];
    const along = ((p[0] - c[0]) * (d[0] - c[0]) + (p[1] - c[1]) * (d[1] - c[1])) / ((d[0] - c[0]) ** 2 + (d[1] - c[1]) ** 2);
    const n = { p, at: edge + Math.max(0, Math.min(1 - 1e-12, along)), enter, out: [] };
    nodes.push(n);
    return n;
  };
  for (const loop of loops) {
    const inside = loop.map((p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1 && isIn(p));
    const start = inside.indexOf(false);
    if (start < 0) { touched = true; continue; }
    let run = { from: null, pts: [loop[start]] };
    const first = run;
    for (let k = 1; k <= loop.length; k++) {
      const i = (start + k - 1) % loop.length, j = (start + k) % loop.length, a = loop[i], b = loop[j];
      if (near(a, b)) {
        if (inside[i] !== inside[j]) {
          const c = crossing(a, b) ?? [0, 0, 1, 0];
          if (inside[j]) { run.to = node(a, b, c[1] < 0 ? 0 : Math.min(1, Math.max(0, c[0])), Math.max(0, c[1]), true); chains.push(run); run = null; }
          else run = { from: node(a, b, c[3] < 0 ? 1 : Math.min(1, Math.max(0, c[2])), Math.max(0, c[3]), false), pts: [] };
        } else if (!inside[i]) {
          const c = crossing(a, b);
          if (c && c[0] > 0 && c[2] < 1) {
            run.to = node(a, b, c[0], c[1], true); chains.push(run);
            run = { from: node(a, b, c[2], c[3], false), pts: [] };
          }
        }
      }
      if (k < loop.length && !inside[j]) run.pts.push(b);
    }
    if (run === first) whole.push(loop);
    else { first.from = run.from; first.pts = [...run.pts, ...first.pts]; }
  }

  let w = winding(loops, ...clip[0]);
  if (!nodes.length) {
    if (!w) return touched ? whole : null;
    const ring = w > 0 ? [...clip].reverse() : clip;
    return [...whole, ...Array.from({ length: Math.abs(w) }, () => ring)];
  }
  // Borde de la cápsula en sentido inverso entre cruces, con su multiplicidad.
  nodes.sort((a, b) => a.at - b.at || (a.enter ? 1 : -1));
  const corners = (a, b, wraps) => {           // vértices entre dos cruces, en sentido positivo
    const out = [], end = wraps ? b.at + m : b.at;
    for (let v = Math.floor(a.at) + 1; v <= end; v++) if (v > a.at) out.push(clip[v % m]);
    return out;
  };
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i], b = nodes[(i + 1) % nodes.length];
    w += a.enter ? -1 : 1;
    if (!w) continue;
    const path = corners(a, b, i === nodes.length - 1);
    for (let k = Math.abs(w); k > 0; k--) {
      if (w > 0) b.out.push({ to: a, pts: [...path].reverse() }); else a.out.push({ to: b, pts: path });
    }
  }
  for (const c of chains) c.from.out.push({ to: c.to, pts: c.pts });
  const result = whole;
  for (const origin of nodes) while (origin.out.length) {
    const loop = [];
    let at = origin;
    while (at.out.length) { const e = at.out.pop(); loop.push(at.p, ...e.pts); at = e.to; if (at === origin) break; }
    result.push(loop);
  }
  return result;
}

/** Quita puntos repetidos y restos sin cuerpo. */
export function clean(loops, tol) {
  const out = [];
  for (const loop of loops) {
    const pts = [];
    for (const p of loop) { const q = pts[pts.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > tol) pts.push(p); }
    while (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= tol) pts.pop();
    if (pts.length < 3) continue;
    let length = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) length += Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
    if (Math.abs(signedArea(pts)) > tol * length) out.push(pts);
  }
  return out;
}

/**
 * Agrupa contornos en áreas de un solo recorrido: cada agujero se une a su contorno por un
 * puente de ida y vuelta, que no deja marca al rellenar.
 */
export function regions(loops) {
  const info = loops.map((loop) => ({ loop, area: signedArea(loop), holes: [] }));
  const outers = [];
  for (const it of info) {
    const [x, y] = it.loop[0];
    const around = info.filter((o) => o !== it && o.area * it.area < 0 && Math.abs(o.area) > Math.abs(it.area) && winding([o.loop], x, y))
      .sort((a, b) => Math.abs(a.area) - Math.abs(b.area))[0];
    if (around) around.holes.push(it.loop); else outers.push(it);
  }
  return outers.map(({ loop, holes }) => {
    let ring = loop;
    const left = [...holes];
    while (left.length) {                      // siempre el más cercano: su puente no cruza a los demás
      let best = null;
      left.forEach((hole, h) => hole.forEach(([x, y], i) => {
        for (let k = 0; k < ring.length; k++) {
          const a = ring[k], b = ring[(k + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
          const t = len ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
          const d = (a[0] + dx * t - x) ** 2 + (a[1] + dy * t - y) ** 2;
          if (!best || d < best.d) best = { d, h, i, k, p: [a[0] + dx * t, a[1] + dy * t] };
        }
      }));
      const hole = left.splice(best.h, 1)[0];
      ring = [...ring.slice(0, best.k + 1), best.p, ...hole.slice(best.i), ...hole.slice(0, best.i + 1), best.p, ...ring.slice(best.k + 1)];
    }
    return ring;
  });
}

/** Desfase distinto en cada paso: dos círculos seguidos nunca comparten vértices. */
export const phaseAt = (i) => ((i * 0.61803398875) % 1) * 0.9 + 0.05;
