// Vértices → contorno. Cada función escribe en un "lápiz" con la interfaz de Path2D (Path2D o texto SVG).
// Todas las piezas giran en el mismo sentido: con relleno nonzero nunca aparecen huecos al cruzarse.

const TURN = Math.PI * 2;

/** ¿El vértice i es una esquina viva? Se respeta en vez de redondearla. */
export function isCorner(V, i, unit, raw) {
  const ax = V.x[i] - V.x[i - 1], ay = V.y[i] - V.y[i - 1], bx = V.x[i + 1] - V.x[i], by = V.y[i + 1] - V.y[i];
  const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
  if (!la || !lb) return true;
  const cos = (ax * bx + ay * by) / (la * lb);
  if (cos < (raw ? 0.9 : 0.6)) return true;
  return Math.acos(Math.min(1, cos)) * Math.min(la, lb) > 9 * unit;
}

/** Línea central del tramo; los tramos seguidos encajan en los puntos medios. */
export function center(path, V, { a, b, first, last }, { unit, raw }) {
  const mx = (i) => (V.x[i] + V.x[i + 1]) / 2, my = (i) => (V.y[i] + V.y[i + 1]) / 2;
  if (first) {
    path.moveTo(V.x[0], V.y[0]);
    if (b === 0) { path.lineTo(V.x[0] + unit * 1e-3, V.y[0]); return; }
    path.lineTo(mx(0), my(0));
  } else path.moveTo(mx(a - 1), my(a - 1));
  for (let i = first ? 1 : a; i < b; i++) {
    if (isCorner(V, i, unit, raw)) { path.lineTo(V.x[i], V.y[i]); path.lineTo(mx(i), my(i)); }
    else path.quadraticCurveTo(V.x[i], V.y[i], mx(i), my(i));
  }
  if (last) path.lineTo(V.x[b], V.y[b]);
}

const circle = (path, x, y, r) => { if (r > 0) { path.moveTo(x + r, y); path.arc(x, y, r, 0, TURN); path.closePath(); } };

function side(path, pts, start) {
  const n = pts.length / 2;
  if (start) path.moveTo(pts[0], pts[1]); else path.lineTo(pts[0], pts[1]);
  for (let i = 1; i < n - 1; i++) {
    const end = i === n - 2;
    path.quadraticCurveTo(pts[2 * i], pts[2 * i + 1], end ? pts[2 * i + 2] : (pts[2 * i] + pts[2 * i + 2]) / 2, end ? pts[2 * i + 3] : (pts[2 * i + 1] + pts[2 * i + 3]) / 2);
  }
  if (n === 2) path.lineTo(pts[2], pts[3]);
}

/** Banda de ancho variable. inset encoge el radio (borde mojado); joint tapa la unión con el tramo anterior. */
export function strip(path, V, { a, b, first, last }, { unit, raw }, { inset = 0, joint = true } = {}) {
  const R = (i) => Math.max(0, V.r[i] - inset);
  if (first || joint) circle(path, V.x[a], V.y[a], R(a));
  if (a === b) return;
  const n = b - a, sx = new Float64Array(n), sy = new Float64Array(n), ok = new Uint8Array(n), smooth = new Uint8Array(n + 1);
  for (let i = 0; i < n; i++) {
    const dx = V.x[a + i + 1] - V.x[a + i], dy = V.y[a + i + 1] - V.y[a + i], l = Math.hypot(dx, dy) || 1;
    sx[i] = dx / l; sy[i] = dy / l;
  }
  const nx = new Float64Array(n + 1), ny = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const v = a + i, inner = v > 0 && v < V.x.length - 1;
    smooth[i] = inner && !isCorner(V, v, unit, raw) ? 1 : 0;
    let tx, ty;
    if (inner) { tx = V.x[v + 1] - V.x[v - 1]; ty = V.y[v + 1] - V.y[v - 1]; }
    else { const s = Math.min(i, n - 1); tx = sx[s]; ty = sy[s]; }
    const l = Math.hypot(tx, ty) || 1;
    nx[i] = ty / l; ny[i] = -tx / l;
  }
  // Un borde que retrocede (curva más cerrada que el grosor) obliga a partir la banda ahí.
  for (let i = 0; i < n; i++) {
    const v = a + i, dx = V.x[v + 1] - V.x[v], dy = V.y[v + 1] - V.y[v], ra = R(v), rb = R(v + 1);
    const ox = nx[i + 1] * rb - nx[i] * ra, oy = ny[i + 1] * rb - ny[i] * ra;
    ok[i] = (dx + ox) * sx[i] + (dy + oy) * sy[i] > 0 && (dx - ox) * sx[i] + (dy - oy) * sy[i] > 0 ? 1 : 0;
  }
  const open = (i) => i > 0 && i < n && smooth[i] && ok[i - 1] && ok[i];
  let left = [], right = [];
  const add = (i, px, py) => { const v = a + i, r = R(v); left.push(V.x[v] + px * r, V.y[v] + py * r); right.push(V.x[v] - px * r, V.y[v] - py * r); };
  const flush = () => {
    side(path, left, true);
    const back = []; for (let i = right.length - 2; i >= 0; i -= 2) back.push(right[i], right[i + 1]);
    side(path, back, false); path.closePath(); left = []; right = [];
  };
  const edge = (i, s) => (smooth[i] && ok[s] ? add(i, nx[i], ny[i]) : add(i, sy[s], -sx[s]));   // extremo del tramo
  for (let i = 0; i < n; i++) {
    if (!left.length) { if (i === 0) edge(0, 0); else add(i, sy[i], -sx[i]); }
    if (open(i + 1)) { add(i + 1, nx[i + 1], ny[i + 1]); continue; }
    if (i === n - 1) edge(n, i); else { add(i + 1, sy[i], -sx[i]); circle(path, V.x[a + i + 1], V.y[a + i + 1], R(a + i + 1)); }
    flush();
  }
  if (last) circle(path, V.x[b], V.y[b], R(b));
}

const nibAt = (V, i, out) => {
  const c = Math.cos(V.a[i]), s = Math.sin(V.a[i]), r = V.r[i], t = r * 0.24;
  for (const [u, w] of [[1, 0.6], [0.94, 1], [-0.94, 1], [-1, 0.6], [-1, -0.6], [-0.94, -1], [0.94, -1], [1, -0.6]]) out.push([V.x[i] + c * u * r - s * w * t, V.y[i] + s * u * r + c * w * t]);
};
function hull(path, pts) {
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const half = (list) => {
    const h = [];
    for (const p of list) {
      while (h.length > 1 && (h[h.length - 1][0] - h[h.length - 2][0]) * (p[1] - h[h.length - 2][1]) - (h[h.length - 1][1] - h[h.length - 2][1]) * (p[0] - h[h.length - 2][0]) <= 0) h.pop();
      h.push(p);
    }
    h.pop(); return h;
  };
  const ring = [...half(pts), ...half(pts.reverse())];
  ring.forEach((p, i) => (i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])));
  path.closePath();
}
/** Barrido de una punta biselada. */
export function nib(path, V, { a, b }) {
  for (let i = a; i < Math.max(b, a + 1); i++) { const pts = []; nibAt(V, i, pts); if (b > a) nibAt(V, i + 1, pts); hull(path, pts); }
}

/** Puntos a distancia fija sobre la línea: [x, y, r, …]. */
export function beads(V, { a, b, last }, gap) {
  const out = [];
  if (a === b) return [V.x[a], V.y[a], V.r[a]];
  let k = Math.ceil(V.d[a] / gap - 1e-9);
  for (let i = a; i < b; i++) {
    const len = V.d[i + 1] - V.d[i];
    for (; k * gap < V.d[i + 1] || (last && i === b - 1 && k * gap <= V.d[i + 1]); k++) {
      const f = len ? (k * gap - V.d[i]) / len : 0;
      out.push(V.x[i] + (V.x[i + 1] - V.x[i]) * f, V.y[i] + (V.y[i + 1] - V.y[i]) * f, V.r[i] + (V.r[i + 1] - V.r[i]) * f);
    }
  }
  return out;
}
export const dots = (path, list) => { for (let i = 0; i < list.length; i += 3) circle(path, list[i], list[i + 1], list[i + 2]); };

/** Zona encerrada por el trazo. */
export function area(path, V, range, opts) {
  if (range.b < 2) { strip(path, V, range, opts); return; }
  center(path, V, { ...range, first: true, last: true }, opts); path.closePath();
}

/** Lápiz que escribe datos de trazado SVG. */
export class SvgPath {
  constructor(digits = 2) { this.out = []; this.n = (v) => String(+v.toFixed(digits)); }
  moveTo(x, y) { this.out.push(`M${this.n(x)} ${this.n(y)}`); }
  lineTo(x, y) { this.out.push(`L${this.n(x)} ${this.n(y)}`); }
  quadraticCurveTo(a, b, x, y) { this.out.push(`Q${this.n(a)} ${this.n(b)} ${this.n(x)} ${this.n(y)}`); }
  arc(x, y, r) { const q = this.n(r); this.out.push(`A${q} ${q} 0 1 1 ${this.n(x - r)} ${this.n(y)}A${q} ${q} 0 1 1 ${this.n(x + r)} ${this.n(y)}`); }
  closePath() { this.out.push('Z'); }
  toString() { return this.out.join(''); }
}
