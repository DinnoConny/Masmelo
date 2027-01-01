// Unidades y escala. Todo puro: longitud del mundo ↔ texto.
// 96 unidades del mundo = 1 pulgada en el papel. Con escala [a, b], a en el papel son b en la realidad.

const INCH = 96, MM = INCH / 25.4;
/** Unidades del mundo que ocupa cada unidad a escala 1:1. */
export const PER = { px: 1, pt: INCH / 72, mm: MM, cm: MM * 10, m: MM * 1000, km: MM * 1e6, in: INCH, ft: INCH * 12, yd: INCH * 36, mi: INCH * 63360 };

export const UNIT_NAMES = {
  'auto-metric': 'Métrico automático', mm: 'Milímetros', cm: 'Centímetros', m: 'Metros', km: 'Kilómetros',
  'auto-imperial': 'Imperial automático', in: 'Pulgadas', ft: 'Pies', yd: 'Yardas', mi: 'Millas', px: 'Píxeles', pt: 'Puntos',
};
export const SCALE_PRESETS = {
  metric: [[1, 1], [1, 2], [1, 5], [1, 10], [1, 20], [1, 50], [1, 100], [1, 200], [1, 500], [1, 1000]],
  imperial: [[1, 1], [1, 4], [1, 12], [1, 24], [1, 48], [1, 96], [1, 192]],
};
export const defaultUnits = () => ({
  on: false, unit: 'auto-metric', scale: [1, 1], format: 'decimal', precision: 2, showLive: true, showSide: 'right',
});
export const withDefaults = (u) => ({ ...defaultUnits(), ...(u ?? {}) });

export const isImperial = (unit) => ['auto-imperial', 'in', 'ft', 'yd', 'mi'].includes(unit);
const factor = (u) => { const [a, b] = u.scale ?? [1, 1]; return a > 0 && b > 0 ? b / a : 1; };
const usesFraction = (u) => u.format === 'fraction' && isImperial(u.unit);

const below = (v, limit) => v < limit * (1 - 1e-9);
/** Unidad concreta con la que se muestra una longitud real (en unidades del mundo). */
function pick(unit, real) {
  const v = Math.abs(real);
  if (unit === 'auto-metric') return below(v, PER.cm) ? 'mm' : below(v, PER.m) ? 'cm' : below(v, PER.km) ? 'm' : 'km';
  if (unit === 'auto-imperial') return below(v, PER.ft) ? 'in' : below(v, PER.mi) ? 'ft' : 'mi';
  return unit in PER ? unit : 'cm';
}
function pickArea(unit, real) {
  const v = Math.abs(real), sq = (k) => PER[k] ** 2;
  if (unit === 'auto-metric') return below(v, sq('cm')) ? 'mm' : below(v, sq('m')) ? 'cm' : below(v, sq('km')) ? 'm' : 'km';
  if (unit === 'auto-imperial') return below(v, sq('ft')) ? 'in' : below(v, sq('mi')) ? 'ft' : 'mi';
  return unit in PER ? unit : 'cm';
}

/** Número con coma decimal y sin ceros sobrantes. */
export function number(v, precision = 2) {
  const s = v.toFixed(Math.max(0, Math.min(8, precision)));
  const t = s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  return (t === '-0' ? '0' : t).replace('.', ',');
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
/** 4.5 → '4 1/2'. denominator: fracción más fina permitida. */
export function fraction(v, denominator) {
  const total = Math.round(Math.abs(v) * denominator), whole = Math.floor(total / denominator), rest = total % denominator;
  const sign = v < 0 && total ? '-' : '';
  if (!rest) return sign + whole;
  const g = gcd(rest, denominator);
  return `${sign}${whole ? `${whole} ` : ''}${rest / g}/${denominator / g}`;
}

/** Longitud del mundo → texto. */
export function format(length, units) {
  const u = withDefaults(units);
  if (!Number.isFinite(length)) return '–';
  const real = length * factor(u), unit = pick(u.unit, real), v = real / PER[unit];
  if (!usesFraction(u)) return `${number(v, u.precision)} ${unit}`;
  const den = 2 ** Math.max(0, Math.min(6, u.precision));
  if (unit !== 'in' && unit !== 'ft') return `${fraction(v, den)} ${unit}`;
  // Redondear en pulgadas antes de separar los pies: 11 31/32" a 1/4 es 1', nunca 12".
  const inches = Math.round(Math.abs(real / PER.in) * den) / den, sign = real < 0 && inches ? '-' : '';
  const split = unit === 'ft' || (u.unit === 'auto-imperial' && inches >= 12);
  if (!split) return `${sign}${fraction(inches, den)}"`;
  const feet = Math.floor(inches / 12), rest = inches - feet * 12;
  if (!feet) return `${sign}${fraction(rest, den)}"`;
  return rest ? `${sign}${feet}' ${fraction(rest, den)}"` : `${sign}${feet}'`;
}

/** Área del mundo → texto, siempre en decimal. */
export function formatArea(area, units) {
  const u = withDefaults(units);
  if (!Number.isFinite(area)) return '–';
  const real = area * factor(u) ** 2, unit = pickArea(u.unit, real);
  return `${number(real / PER[unit] ** 2, usesFraction(u) ? 2 : u.precision)} ${unit}²`;
}

const WORDS = {
  px: ['px', 'pixel', 'pixeles', 'pixels'], pt: ['pt', 'pts', 'punto', 'puntos'],
  mm: ['mm', 'milimetro', 'milimetros'], cm: ['cm', 'cms', 'centimetro', 'centimetros'],
  m: ['m', 'mt', 'mts', 'metro', 'metros'], km: ['km', 'kms', 'kilometro', 'kilometros'],
  in: ['in', '"', 'inch', 'inches', 'pulg', 'pulgada', 'pulgadas'], ft: ['ft', "'", 'foot', 'feet', 'pie', 'pies'],
  yd: ['yd', 'yds', 'yarda', 'yardas'], mi: ['mi', 'milla', 'millas'],
};
const UNIT_OF = new Map(Object.entries(WORDS).flatMap(([u, list]) => list.map((w) => [w, u])));
const GLYPHS = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8', '⅓': '1/3', '⅔': '2/3' };

const clean = (text) => String(text).toLowerCase().trim()
  .replace(/[½¼¾⅛⅜⅝⅞⅓⅔]/g, (c) => ` ${GLYPHS[c]}`)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[′’‘]/g, "'").replace(/''|[″”“]/g, '"').replace(/⁄/g, '/').replace(/\s+/g, ' ').trim();

/** '1.234,5' → 1234.5 · '12,5' y '12.5' → 12.5 · '1.000.000' → 1000000 */
function decimal(s) {
  const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    const [dec, sep] = comma > dot ? [',', '.'] : ['.', ','];
    const [int, frac, extra] = s.split(dec);
    if (extra !== undefined || !/^\d{1,3}([.,]\d{3})+$/.test(int)) return NaN;
    return Number(`${int.split(sep).join('')}.${frac || 0}`);
  }
  const parts = s.split(/[.,]/);
  if (parts.length > 2) return parts.slice(1).every((p) => p.length === 3) ? Number(parts.join('')) : NaN;
  return Number(s.replace(',', '.'));
}

const TERM = /^(?:(\d+) (\d+)\/(\d+)|(\d+)\/(\d+)|(\d[\d.,]*|[.,]\d+)) ?([a-z]+|['"])?(?: ?[-+,] ?(?=\d)| |$|(?=\d))/;
/** Unidad que se sobrentiende detrás de otra: 3' 4 → pulgadas, 1 m 20 → centímetros. */
const NEXT = { ft: 'in', m: 'cm' };
const SIZE_ORDER = ['km', 'm', 'cm', 'mm', 'mi', 'yd', 'ft', 'in'];

/** Texto → longitud real en unidades del mundo, sin aplicar la escala. */
function parseReal(text, fallback) {
  let rest = clean(text), total = 0, last = null, count = 0;
  if (!rest) return NaN;
  while (rest) {
    const m = TERM.exec(rest);
    if (!m) return NaN;
    const value = m[1] != null ? +m[1] + m[2] / m[3] : m[4] != null ? m[4] / m[5] : decimal(m[6].replace(/[.,]$/, ''));
    const unit = m[7] ? UNIT_OF.get(m[7]) : count ? NEXT[last] : fallback;
    if (!unit || !Number.isFinite(value)) return NaN;
    if (count && !(SIZE_ORDER.indexOf(last) >= 0 && SIZE_ORDER.indexOf(unit) > SIZE_ORDER.indexOf(last))) return NaN;
    total += value * PER[unit]; last = unit; count++;
    rest = rest.slice(m[0].length);
  }
  return total;
}

/**
 * Texto → longitud del mundo, o NaN. Un número sin unidad va en la unidad actual; con las
 * automáticas, en la que se usa para mostrar near (longitud del mundo) o, sin ella, cm o pulgadas.
 */
export function parse(text, units, near = null) {
  const u = withDefaults(units), k = factor(u);
  const auto = u.unit.startsWith('auto-');
  const fallback = !auto ? u.unit : near ? pick(u.unit, near * k) : isImperial(u.unit) ? 'in' : 'cm';
  return parseReal(text, fallback) / k;
}

/** Texto → área del mundo, o NaN. Acepta «4 m²», «4 m2» o un número en la unidad mostrada. */
export function parseArea(text, units, near) {
  const u = withDefaults(units), k = factor(u) ** 2;
  const m = /^(\d[\d.,]*|[.,]\d+) ?([a-z]*) ?(?:²|2|\^2)?$/.exec(clean(text));
  if (!m) return NaN;
  const unit = m[2] ? UNIT_OF.get(m[2]) : pickArea(u.unit, near * k);
  return unit ? (decimal(m[1]) * PER[unit] ** 2) / k : NaN;
}

/** '1:50', '2:1', '50' (= 1:50) o '1/4" = 1\'' → [1, n]; null si no se entiende. */
export function parseScale(text) {
  const t = clean(text);
  let n = NaN;
  if (t.includes('=')) {
    const [paper, real, extra] = t.split('=').map((s) => parseReal(s.trim(), null));
    if (extra === undefined) n = real / paper;
  } else if (t.includes(':')) {
    const [a, b, extra] = t.split(':').map((s) => decimal(s.trim()));
    if (extra === undefined) n = b / a;
  } else if (/^[\d.,]+$/.test(t)) n = decimal(t);
  return Number.isFinite(n) && n > 0 ? [1, n] : null;
}
export function scaleText([a, b]) {
  const n = b / a;
  return n >= 1 ? `1:${number(n, 2)}` : `${number(1 / n, 2)}:1`;
}
/** Escala con la que una distancia del papel mide el texto dado; null si no se entiende. */
export function calibrate(worldLength, text, units) {
  const u = withDefaults(units);
  const real = parse(text, { ...u, scale: [1, 1] });
  return real > 0 && worldLength > 0 ? [1, real / worldLength] : null;
}
