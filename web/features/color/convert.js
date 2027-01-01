// Conversiones de color puras. Canales RGB en 0..255, h en grados, el resto en 0..1.

import { clamp, hexToRgb, rgbToHex } from '../../core/util.js';

export { hexToRgb, rgbToHex };

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hslToRgb(h, s, l) {
  const k = (n) => (n + ((h % 360) + 360) % 360 / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
export const hexToHsl = (hex) => rgbToHsl(...hexToRgb(hex));
export const hslToHex = (h, s, l) => rgbToHex(...hslToRgb(h, s, l));

function oklchToLinear(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}
const inGamut = (rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);

/** Mayor croma que cabe en sRGB con esa luz y ese tono. */
export function maxChroma(L, h) {
  let lo = 0, hi = 0.4;
  for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (inGamut(oklchToLinear(L, mid, h))) lo = mid; else hi = mid; }
  return lo;
}
export function oklchToHex(L, C, h) {
  const rgb = oklchToLinear(L, Math.min(C, maxChroma(L, h)), h);
  return rgbToHex(...rgb.map((v) => 255 * (v <= 0.0031308 ? 12.92 * Math.max(0, v) : 1.055 * v ** (1 / 2.4) - 0.055)));
}

const toLinear = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** El texto blanco y el negro empatan a una luminancia relativa de √(1.05 × 0.05) − 0.05. */
export function labelInk(hex) {
  return luminance(hex) > Math.sqrt(1.05 * 0.05) - 0.05 ? '#000' : '#fff';
}
/** [L 0..1, C, h en grados]. */
export function hexToOklch(hex) {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

const HUES = [[12, 'rosa'], [38, 'rojo'], [72, 'naranja'], [105, 'amarillo'], [130, 'verde lima'], [165, 'verde'], [205, 'turquesa'], [272, 'azul'], [312, 'violeta'], [345, 'magenta'], [361, 'rosa']];
/** Nombre en palabras, para quien usa lector de pantalla: 'azul claro', 'marrón oscuro', 'gris'. */
export function colorName(hex) {
  const [L, C, H] = hexToOklch(hex);
  if (L > 0.985) return 'blanco';
  if (L < 0.19) return 'negro';
  const tone = L > 0.84 ? ' claro' : L < 0.45 ? ' oscuro' : '';
  if (C < 0.022) return `gris${tone}`;
  const name = H > 38 && H < 100 && L < 0.66 && C < 0.15 ? 'marrón' : HUES.find(([top]) => H < top)[1];
  return `${name}${tone}${C < 0.06 && !tone ? ' apagado' : ''}`;
}

/** Lee '#abc', 'aabbcc' o 'rgb(1, 2, 3)'. null si no es un color. */
export function parseColor(text) {
  const t = String(text).trim().toLowerCase();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (hex) return rgbToHex(...hexToRgb(hex[1]));
  const rgb = /^(?:rgb\()?\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)?$/.exec(t);
  return rgb ? rgbToHex(...rgb.slice(1).map((v) => clamp(+v, 0, 255))) : null;
}

/** Luz percibida 0..1, para decidir si encima va tinta clara u oscura. */
export const luma = (hex) => { const [r, g, b] = hexToRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
