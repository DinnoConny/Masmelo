// Del trazo crudo a vértices de dibujo: curva entre puntos lejanos → velocidad → remuestreo por longitud → suavizado → simplificado → tramos.
// Todo depende solo de lo ya recorrido salvo la cola, así el trazo vivo y el guardado salen del mismo cálculo.

import { STRIDE } from '../../core/geom.js';
import { Path, sane } from './path.js';

const REACH = 4.3;          // alcance del filtro, en sigmas
const CHUNK = 40;           // vértices por tramo
const RAW = ['x', 'y', 'p', 't', 'a', 'ms', 'l', 'w'];       // w: presión a medio filtrar
const SPEED = ['v', 'tb', 'lb'];
const PLAIN = 0.8;          // velocidad corriente (px/ms) cuando no se puede medir
const GRID = ['x', 'y', 'p', 't', 'a', 'ms', 'v'];
const VERTEX = ['x', 'y', 'r', 'a', 'p', 't', 'ms', 'lv', 'd'];
const SAMPLE = [...VERTEX.slice(0, 7), 'q'];         // q: radio antes de afinar las puntas
const channels = (names) => Object.fromEntries(names.map((n) => [n, []]));
const cut = (set, n) => { for (const k in set) set[k].length = n; };
const TURN = 0.05;          // giro máximo del bisel, rad por unidad
const ease = (t) => (t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Sigma del suavizado en unidades del mundo para s en 0..0,5. */
export const baseSigma = (s, unit) => 32 * Math.min(s, 0.5) ** 2 * unit;
/** A partir de 0,5 crece con la longitud hasta dejar una recta entre los extremos. */
export function sigmaFor(s, unit, length) {
  const base = baseSigma(s, unit);
  if (s <= 0.5) return base;
  return base * Math.max(1, (length * 1.3) / base) ** ((s - 0.5) * 2) ** 1.6;
}
// 2G − G²: quita el temblor sin encoger tanto las curvas como un desenfoque simple.
function kernel(sigma, h) {
  const n = Math.max(1, Math.ceil((REACH * sigma) / h)), one = [], two = [];
  let s1 = 0, s2 = 0;
  for (let i = -n; i <= n; i++) {
    const u = (i * h) / sigma, a = Math.exp(-u * u / 2), b = Math.exp(-u * u / 4);
    one.push(a); two.push(b); s1 += a; s2 += b;
  }
  return { n, w: one.map((a, i) => (2 * a) / s1 - two[i] / s2) };
}

export class Tracer {
  /** spec: { radius(p, t, v, dir, modo), level?(p, t, v), angle?(t, a), solid?: tramos sin límite,
   *  slope?: cambio máximo de radio por longitud, taper?: puntas afinadas, en tamaños }
   *  law: versión de la tinta (1 = trazos guardados con la primera) · raw: responder como un trazo sin suavizar */
  constructor(spec, { size, smoothing = 0, unit = 1, law = 2, raw = !smoothing }) {
    Object.assign(this, { spec, size, unit, law, s: Math.min(1, Math.max(0, smoothing)) });
    this.mode = { steady: true, raw }; this.seen = 0; this.prev = null;
    this.path = law > 1 && this.s > 0 ? new Path(unit) : null;
    this.firm = Math.min(0.4, 0.15 + (0.004 * size) / unit);          // con presión, el ancho puede cambiar más deprisa
    const sigma = baseSigma(this.s, unit);
    this.h = Math.max(0.7 * unit, sigma / 3);
    this.kernel = this.s > 0 && this.s <= 0.5 ? kernel(Math.max(sigma, 1e-6 * unit), this.h) : null;
    this.taper = this.s > 0 ? (spec.taper ?? 0) * size : 0;          // sin suavizar (formas) los extremos quedan enteros
    this.speed = channels(SPEED); this.raw = channels(RAW); this.grid = channels(GRID); this.samples = channels(SAMPLE); this.V = channels(VERTEX);
    this.ranges = [];
    this.cursor = 1; this.done = 0; this.anchor = 0; this.start = 0;
  }
  get count() { return this.raw.x.length; }

  ingest(x, y, p, t, a, ms) {
    const r = this.raw, i = r.x.length, u = this.unit;
    if (!i) { this.#raw(x, y, p, t, a, ms, 0, p); return; }
    const j = i - 1, ds = Math.hypot(x - r.x[j], y - r.y[j]), first = this.law === 1, da = a - r.a[j];
    const k = 1 - Math.exp(-ds / u / (first ? 5 : 3.5)), q = first ? k : 1 - Math.exp(-ds / u / 14), most = first ? 9 : (0.01 * ds) / u;   // la inclinación, sin saltos
    const dt = Math.max(-most, Math.min(most, (t - r.t[j]) * q));
    const w = first ? p : r.w[j] + (p - r.w[j]) * k;                  // dos pasos: el ancho cambia sin quiebros aunque la presión tiemble
    this.#raw(x, y, r.p[j] + (w - r.p[j]) * k, t < 0 || r.t[j] < 0 ? t : r.t[j] + dt, r.a[j] + (da - 2 * Math.PI * Math.round(da / (2 * Math.PI))) * q, ms, r.l[j] + ds, w);
  }
  /** Puntos de entrada, sin valores imposibles. Los lejanos se unen con una curva. */
  #feed(points) {
    for (let i = 0; i < points.length; i += STRIDE) {
      const v = this.prev = sane(points, i, this.prev);
      if (this.seen < 3) { this.seen++; if (v[2] !== 0.5) this.mode.steady = false; }
      if (this.path) this.path.add(v, (q) => this.ingest(...q)); else this.ingest(...v);
    }
  }
  /** Velocidad suavizada. La inicial sale de los puntos siguientes; false si aún no hay bastantes. */
  #speeds(final) {
    const { raw: r, speed: q, unit: u } = this, n = r.x.length, { v, tb, lb } = q;
    const put = (a, b, c) => { v.push(a); tb.push(b); lb.push(c); };
    if (!v.length) {
      const from = n > 2 && r.ms[1] > r.ms[0] ? 1 : 0;                 // el rato parado antes de arrancar no cuenta
      const enough = (i) => i > 1 && ((r.l[i] - r.l[from] >= 16 * u && r.ms[i] - r.ms[from] >= 6) || r.l[i] >= 160 * u);
      let s = Math.min(from + 1, n - 1);
      while (s < n - 1 && !enough(s)) s++;
      if (!final && !enough(s)) return false;
      const dt = r.ms[s] - r.ms[from];
      const first = n > 1 && (this.path || r.l[1] <= 80 * u) && dt >= 1 ? Math.min(10, (r.l[s] - r.l[from]) / u / dt) : PLAIN;
      put(first, r.ms[0], 0);
      if (from) put(first, r.ms[1], r.l[1]);
    }
    for (let i = v.length; i < n; i++) {
      const j = i - 1, dt = r.ms[i] - tb[j], dl = r.l[i] - lb[j];
      if (!this.path && r.l[i] - r.l[j] > 80 * u) put(PLAIN, r.ms[i], r.l[i]);       // puntos sueltos (formas)
      else if (dt >= 3) put(v[j] + (Math.min(10, dl / u / dt) - v[j]) * (1 - Math.exp(-dl / u / 12)), r.ms[i], r.l[i]);
      else put(v[j], tb[j], lb[j]);                                    // misma marca de tiempo: se acumula
    }
    return true;
  }
  #raw(...vals) { RAW.forEach((n, i) => this.raw[n].push(vals[i])); }

  /** Añade puntos definitivos (array plano con STRIDE). */
  push(points) {
    this.#feed(points);
    if (this.count) this.#extend(false);
  }
  finish() { this.path?.flush((q) => this.ingest(...q)); if (this.count) this.#extend(true); return this; }

  /** Calcula el final con puntos provisionales, llama a use(tramos de la cola) y deja todo como estaba. */
  preview(points, use) {
    const n = [this.count, this.grid.x.length, this.samples.x.length, this.V.x.length, this.ranges.length];
    const ints = [this.cursor, this.done, this.anchor, this.start], known = this.speed.v.length;
    const { seen, prev } = this, { steady } = this.mode, path = this.path?.save();
    this.#feed(points); this.path?.flush((q) => this.ingest(...q));
    try { if (this.count) this.#extend(true); return use(this.ranges.slice(n[4])); }
    finally {
      Object.assign(this, { seen, prev }); this.mode.steady = steady; this.path?.restore(path);
      cut(this.raw, n[0]); cut(this.speed, known); cut(this.grid, n[1]); cut(this.samples, n[2]); cut(this.V, n[3]); this.ranges.length = n[4];
      [this.cursor, this.done, this.anchor, this.start] = ints;
    }
  }

  #extend(final) {
    const r = this.raw, n = r.x.length, L = r.l[n - 1];
    if (!this.#speeds(final) || (!final && L < 2 * this.taper)) return;
    r.v = this.speed.v;
    if (this.s === 0) for (; this.done < n; this.done++) this.#sample(r.x[this.done], r.y[this.done], r, this.done, 1);
    else if (L === 0) { if (final) this.#sample(r.x[0], r.y[0], r, 0, 1); } else this.#smooth(final);
    delete r.v;
    if (!final) return;
    const last = this.samples.x.length - 1;
    if (last > this.anchor || !this.V.x.length) this.#keep(last);
    const b = this.V.x.length - 1;
    if (b > this.start || !b) this.#close(b, true);
  }

  // Puntas algo más finas; en trazos muy cortos el efecto se desvanece.
  #tip(u, L) {
    const T = this.taper;                                            // con presión, los extremos ya los afina la mano
    return T ? 1 - (this.law === 1 || this.mode.steady ? 0.42 : 0.2) * Math.min(1, L / (2 * T)) * (1 - ease(Math.min(u, L - u) / T)) : 1;
  }
  #smooth(final) {
    const { raw: r, grid: g, h } = this, n = r.x.length, L = r.l[n - 1];
    for (let k = g.x.length; k * h <= L; k++) {
      const u = k * h;
      while (this.cursor < n - 1 && r.l[this.cursor] < u) this.cursor++;
      const j = this.cursor, d = r.l[j] - r.l[j - 1], f = d ? Math.min(1, (u - r.l[j - 1]) / d) : 1;
      for (const c of GRID) g[c].push(r[c][j - 1] + (r[c][j] - r[c][j - 1]) * f);
    }
    const count = g.x.length;
    if (!final) {
      if (!this.kernel) return;
      const K = this.kernel;
      const limit = Math.min(count - K.n, Math.floor((L - this.taper) / h));
      for (; this.done < limit; this.done++) {
        const k = this.done; let x = 0, y = 0;
        for (let i = -K.n; i <= K.n; i++) {
          const q = k + i, w = K.w[i + K.n];
          x += w * (q < 0 ? 2 * g.x[0] - g.x[-q] : g.x[q]); y += w * (q < 0 ? 2 * g.y[0] - g.y[-q] : g.y[q]);
        }
        this.#sample(x, y, g, k, this.#tip(k * h, L));
      }
      return;
    }
    const ex = r.x[n - 1], ey = r.y[n - 1], sigma = sigmaFor(this.s, this.unit, L), from = this.done;
    const modes = Math.ceil((1.35 * L) / Math.max(sigma, 1e-9));
    // Cuanto más suave, menos muestras hacen falta: el coste no crece aunque se recalcule entero.
    const step = this.kernel ? 1 : Math.min(4, Math.max(1, Math.round(sigma / (2 * h)))), size = Math.ceil((count - from) / step);
    const K = this.kernel ?? (L >= REACH * sigma && modes * 2 > (2 * REACH * sigma) / h ? kernel(sigma, h) : null);
    const pos = K && L >= (K.n + 1) * h ? tailByKernel(g, K, h, L, ex, ey, from, step, size) : bySeries(g, h, L, ex, ey, sigma, modes, from, step, size);
    for (let i = 0, k = from; i < size; i++, k += step) if (k === 0 || L - k * h > 0.05 * h) this.#sample(pos[2 * i], pos[2 * i + 1], g, k, this.#tip(k * h, L));
    this.done = count;
    this.#sample(ex, ey, r, n - 1, this.#tip(L, L));
  }

  #sample(x, y, from, i, tip) {
    // Inclinación negativa = punta ya afinada (1 + t): así un trazo cortado conserva los extremos que no se tocaron.
    const S = this.samples, n = S.x.length, p = from.p[i], own = from.t[i], t = Math.max(0, own), v = from.v[i];
    if (own < 0) tip = 1 + own;
    const dir = n ? Math.atan2(y - S.y[n - 1], x - S.x[n - 1]) : null;
    S.x.push(x); S.y.push(y); S.p.push(p); S.t.push(tip < 1 ? tip - 1 : t); S.ms.push(from.ms[i]);
    let q = this.spec.radius(p, t, v, dir, this.mode) * this.size / 2;
    if (n && this.spec.slope) { const d = (this.law === 1 || this.mode.steady ? this.spec.slope : this.firm) * Math.hypot(x - S.x[n - 1], y - S.y[n - 1]); q = Math.min(S.q[n - 1] + d, Math.max(S.q[n - 1] - d, q)); }
    S.q.push(q); S.r.push(q * tip);
    let angle = this.spec.angle ? this.spec.angle(t, from.a[i]) : from.a[i];
    if (n && this.spec.angle && this.law > 1) {                      // el bisel es simétrico: gira por el lado corto y sin saltos
      const last = S.a[n - 1], most = (TURN * Math.hypot(x - S.x[n - 1], y - S.y[n - 1])) / this.unit, d = angle - last;
      angle = last + Math.max(-most, Math.min(most, d - Math.PI * Math.round(d / Math.PI)));
    }
    S.a.push(angle);
    this.v = v;
    if (!n) return this.#keep(0);
    if (n - this.anchor > 1 && !this.#flat(this.anchor, n)) this.#keep(n - 1);
  }
  // ¿Se puede unir a con b sin notar los de en medio?
  #flat(a, b) {
    if (b - a > 24) return false;
    const S = this.samples, tol = 0.05 * this.unit, dx = S.x[b] - S.x[a], dy = S.y[b] - S.y[a], len2 = dx * dx + dy * dy;
    if (this.spec.angle && Math.abs(S.a[b] - S.a[a]) > 0.06) return false;
    for (let i = a + 1; i < b; i++) {
      const f = len2 ? ((S.x[i] - S.x[a]) * dx + (S.y[i] - S.y[a]) * dy) / len2 : 0;
      if (f < 0 || f > 1) return false;
      if (Math.abs(S.x[i] - S.x[a] - f * dx) + Math.abs(S.y[i] - S.y[a] - f * dy) > tol * 1.4) return false;
      if (Math.abs(S.r[i] - S.r[a] - f * (S.r[b] - S.r[a])) > tol * 2) return false;
    }
    return true;
  }
  #keep(j) {
    const V = this.V, S = this.samples, n = V.x.length;
    this.anchor = j;
    for (const c of SAMPLE) if (c !== 'q') V[c].push(S[c][j]);
    V.d.push(n ? V.d[n - 1] + Math.hypot(S.x[j] - V.x[n - 1], S.y[j] - V.y[n - 1]) : 0);
    let lv = 0;
    if (this.spec.level) {
      const q = this.spec.level(S.p[j], Math.max(0, S.t[j]), this.v) * 5;      // 5 niveles con histéresis
      lv = n && Math.abs(q - V.lv[n - 1] - 0.5) < 0.75 ? V.lv[n - 1] : Math.min(4, Math.max(0, Math.floor(q)));
    }
    V.lv.push(lv);
    const b = n - 1;                                              // ya tiene vértice siguiente
    if (b > this.start && !this.spec.solid && (b - this.start >= CHUNK || V.lv[n] !== V.lv[b])) this.#close(b, false);
  }
  #close(b, last) {
    const a = this.start, V = this.V;
    this.ranges.push({ a, b, first: a === 0, last, level: V.lv[Math.min(a + 1, V.lv.length - 1)] });
    this.start = b;
  }
}

function tailByKernel(g, K, h, L, ex, ey, from, step, many) {
  const count = g.x.length, N = K.n, size = count - from + 2 * N, out = new Float64Array(2 * many), px = new Float64Array(size), py = new Float64Array(size);
  const at = (c, k) => (k < 0 ? 2 * c[0] - c[-k] : c[k]);
  for (let i = 0; i < size; i++) {
    const k = from - N + i;
    if (k < count) { px[i] = at(g.x, k); py[i] = at(g.y, k); continue; }
    const u = (2 * L - k * h) / h, j = Math.min(count - 1, Math.floor(u)), f = u - j;   // reflejo respecto al final
    const nx = j + 1 < count ? g.x[j + 1] : ex, ny = j + 1 < count ? g.y[j + 1] : ey;
    const ff = j + 1 < count ? f : f / Math.max(1e-9, L / h - j);
    px[i] = 2 * ex - (g.x[j] + (nx - g.x[j]) * ff); py[i] = 2 * ey - (g.y[j] + (ny - g.y[j]) * ff);
  }
  for (let j = 0; j < many; j++) {
    const k = j * step; let x = 0, y = 0;
    for (let i = 0; i <= 2 * N; i++) { x += K.w[i] * px[k + i]; y += K.w[i] * py[k + i]; }
    out[2 * j] = x; out[2 * j + 1] = y;
  }
  return out;
}
/** Recta entre extremos + serie de senos atenuada: con sigma grande queda la recta exacta. */
function bySeries(g, h, L, ex, ey, sigma, modes, from, step, many) {
  const n = g.x.length, out = new Float64Array(2 * many), x0 = g.x[0], y0 = g.y[0], kx = (ex - x0) / L, ky = (ey - y0) / L;
  for (let i = 0; i < many; i++) { const u = (from + i * step) * h; out[2 * i] = x0 + kx * u; out[2 * i + 1] = y0 + ky * u; }
  // Los coeficientes se sacan de medias por celda, con celdas muy menores que sigma.
  const q = Math.max(1, Math.floor(sigma / (5 * h))), cells = Math.ceil(n / q), rx = new Float64Array(cells), ry = new Float64Array(cells);
  for (let k = 0; k < n; k++) {
    const c = Math.floor(k / q), u = k * h, w = k === n - 1 ? (h + L - u) / 2 : h;
    rx[c] += (g.x[k] - x0 - kx * u) * w; ry[c] += (g.y[k] - y0 - ky * u) * w;
  }
  const top = Math.min(modes, Math.floor(L / h) + 1), mid = ((q - 1) / 2) * h;
  for (let m = 1; m <= top; m++) {
    const f = (Math.PI * m) / L, e = Math.exp(-((f * sigma) ** 2) / 2), gain = 1 - (1 - e) ** 2;
    if (gain < 1e-4) break;
    let sx = 0, sy = 0, sn = Math.sin(f * mid), cs = Math.cos(f * mid), c = Math.cos(f * q * h), s = Math.sin(f * q * h);
    for (let i = 0; i < cells; i++) { sx += rx[i] * sn; sy += ry[i] * sn; const t = sn * c + cs * s; cs = cs * c - sn * s; sn = t; }
    sx *= (2 * gain) / L; sy *= (2 * gain) / L;
    sn = Math.sin(f * from * h); cs = Math.cos(f * from * h); c = Math.cos(f * step * h); s = Math.sin(f * step * h);
    for (let i = 0; i < many; i++) { out[2 * i] += sx * sn; out[2 * i + 1] += sy * sn; const t = sn * c + cs * s; cs = cs * c - sn * s; sn = t; }
  }
  return out;
}

/** Simplifica al capturar: descarta casi duplicados y puntos sobre la recta. Estado = último fijo + pendiente. */
export class Sieve {
  constructor(unit) { this.unit = unit; this.kept = null; this.pending = null; }
  /** Devuelve los puntos que pasan a ser definitivos. El primero espera a moverse: apoyar y apretar engorda el punto. */
  add(p) {
    const u = this.unit, a = this.kept, b = this.pending;
    if (!b) { this.pending = p; return []; }
    if (Math.hypot(p[0] - b[0], p[1] - b[1]) < 0.3 * u) { if (p[2] > b[2]) this.pending = [b[0], b[1], p[2], b[3], b[4], b[5]]; return []; }
    if (a) {
      const dx = p[0] - a[0], dy = p[1] - a[1], len = Math.hypot(dx, dy);
      if (len < 14 * u && len > 0) {
        const f = ((b[0] - a[0]) * dx + (b[1] - a[1]) * dy) / (len * len);
        const off = Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) / len;
        const even = (i, tol) => Math.abs(a[i] + (p[i] - a[i]) * f - b[i]) < tol;
        if (f > 0 && f < 1 && off < 0.07 * u && even(2, 0.02) && even(3, 0.03) && even(4, 0.06) && even(5, 5)) { this.pending = p; return []; }
      }
    }
    this.kept = b; this.pending = p;
    return b;
  }
  get rest() { return this.pending ?? []; }
}
export const decimals = (unit) => Math.min(6, Math.max(0, Math.ceil(-Math.log10(unit * 0.02))));
