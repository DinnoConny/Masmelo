// Utilidades puras compartidas. Sin DOM ni estado de la aplicación.

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const round = (v, d = 2) => { const k = 10 ** d; return Math.round(v * k) / k; };

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Identificador corto: tiempo + azar. Ordenable a grandes rasgos por creación. */
export function newId() {
  const rnd = crypto.getRandomValues(new Uint8Array(8));
  let s = Date.now().toString(36);
  for (const b of rnd) s += ALPHABET[b % 36];
  return s;
}

/** Emisor de eventos. Un oyente que falla no impide que corran los demás. */
export function createEmitter() {
  const map = new Map();
  const on = (type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
    return () => map.get(type)?.delete(fn);
  };
  const emit = (type, payload) => {
    for (const fn of [...(map.get(type) ?? [])]) {
      try { fn(payload); } catch (err) { console.error(`[evento ${type}]`, err); }
    }
  };
  return { on, emit };
}

export function debounce(fn, ms) {
  let timer = 0;
  const run = (...args) => { clearTimeout(timer); timer = setTimeout(() => { timer = 0; fn(...args); }, ms); };
  run.flush = (...args) => { if (timer) { clearTimeout(timer); timer = 0; fn(...args); } };
  run.cancel = () => { clearTimeout(timer); timer = 0; };
  return run;
}

/** '#rgb' | '#rrggbb' → [r, g, b] (0..255). */
export function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r, g, b) =>
  '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
export const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
