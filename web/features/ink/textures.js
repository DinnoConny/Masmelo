// Texturas en caché: grano de papel y sello de aerógrafo. Deterministas: la misma semilla en todos los dispositivos.

import { hexToRgb } from '../../core/util.js';

const N = 256, FLOOR = 0.16;      // FLOOR: rastro mínimo en los valles, para no cortar líneas finas
export const COVER = { soft: [0.36, 0.5, 0.64, 0.78, 0.9], hard: [0.34, 0.46, 0.58, 0.7, 0.82] };

/** Mapa de alturas del papel que se repite sin costuras, con valores repartidos de 0 a 1. */
export function heightField(kind, n = N) {
  let seed = kind === 'soft' ? 7919 : 104729;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const sum = new Float32Array(n * n);
  for (const [r, w] of kind === 'soft' ? [[0, 0.7], [1, 1], [4, 0.3]] : [[0, 1], [1, 0.6], [5, 0.2]]) {
    let f = Float32Array.from({ length: n * n }, rnd);
    for (let pass = 0; pass < (r ? 2 : 0); pass++) f = blur(f, n, r);
    let m = 0, d = 0;
    for (const v of f) m += v; m /= f.length;
    for (const v of f) d += (v - m) ** 2; d = Math.sqrt(d / f.length) || 1;
    for (let i = 0; i < f.length; i++) sum[i] += (w * (f[i] - m)) / d;
  }
  const order = Uint32Array.from(sum.keys()).sort((a, b) => sum[a] - sum[b]), out = new Float32Array(n * n);
  order.forEach((at, i) => { out[at] = i / (n * n); });
  return out;
}
function blur(f, n, r) {
  const a = new Float32Array(n * n), b = new Float32Array(n * n), w = 2 * r + 1;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0; for (let i = -r; i <= r; i++) s += f[y * n + ((x + i + n) % n)]; a[y * n + x] = s / w; }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0; for (let i = -r; i <= r; i++) s += a[((y + i + n) % n) * n + x]; b[y * n + x] = s / w; }
  return b;
}

export function createTextures() {
  const fields = {}, tiles = new Map(), stamps = new Map();
  const remember = (map, key, make, max) => {
    let v = map.get(key);
    if (v) { map.delete(key); map.set(key, v); return v; }
    v = make(); map.set(key, v);
    if (map.size > max) map.delete(map.keys().next().value);
    return v;
  };
  const canvas = (n) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };

  /** Patrón del grano teñido. lod 0..2: versión reducida para verlo de lejos sin parpadeo. */
  function grain(kind, level, lod, color) {
    return remember(tiles, `${kind}${level}${lod}${color}`, () => {
      const f = fields[kind] ??= heightField(kind), step = 1 << lod, n = N / step, c = canvas(n), ctx = c.getContext('2d');
      const img = ctx.createImageData(n, n), [r, g, b] = hexToRgb(color), cover = COVER[kind][level], soft = kind === 'soft' ? 0.16 : 0.12;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        let a = 0;
        for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) {
          const t = Math.min(1, Math.max(0, (cover + soft - f[(y * step + j) * N + x * step + i]) / (2 * soft)));
          a += t * t * (3 - 2 * t);
        }
        img.data.set([r, g, b, Math.round((FLOOR + ((1 - FLOOR) * a) / (step * step)) * 255)], (y * n + x) * 4);
      }
      ctx.putImageData(img, 0, 0);
      return ctx.createPattern(c, 'repeat');
    }, 72);
  }
  /** Sello redondo difuminado: la suma de sellos seguidos llega casi al color pleno en el eje. */
  function stamp(color) {
    return remember(stamps, color, () => {
      const c = canvas(128), ctx = c.getContext('2d'), g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64), [r, gg, b] = hexToRgb(color);
      for (let i = 0; i <= 16; i++) { const q = i / 16; g.addColorStop(q, `rgba(${r},${gg},${b},${(0.7 * (1 - q * q) ** 2).toFixed(4)})`); }
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      return c;
    }, 24);
  }
  return { grain, stamp };
}
export const STAMP_GAP = 0.25;     // separación entre sellos, en radios
