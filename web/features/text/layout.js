// Composición de texto. Pura: recibe measure(texto) → { width, left, right } y métricas de la fuente a tamaño 1.

export const LINE = 1.3;
export const LEADING = [[1.1, 'Compacto'], [LINE, 'Normal'], [1.5, 'Amplio'], [2, 'Doble espacio']];
export const lineOf = (item) => LEADING.find(([value]) => value === item.leading)?.[0] ?? LINE;

export const FONTS = [
  { id: 'sans', name: 'Sencilla', stack: '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' },
  { id: 'serif', name: 'Con remates', stack: 'Georgia, "Noto Serif", "Times New Roman", serif' },
  { id: 'mono', name: 'Monoespaciada', stack: 'Consolas, "Roboto Mono", "Droid Sans Mono", Menlo, monospace' },
  { id: 'hand', name: 'Manuscrita', stack: '"Segoe Print", "Dancing Script", "Bradley Hand", "Comic Sans MS", cursive' },
  { id: 'book', name: 'Libro', stack: '"Palatino Linotype", Palatino, "Book Antiqua", "Noto Serif", serif' },
  { id: 'round', name: 'Redonda', stack: '"Trebuchet MS", "Arial Rounded MT Bold", "Noto Sans", sans-serif' },
  { id: 'narrow', name: 'Estrecha', stack: '"Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", sans-serif' },
  { id: 'poster', name: 'Cartel', stack: 'Impact, "Arial Black", "Roboto Black", sans-serif' },
];
export const stackOf = (font) => FONTS.find((f) => f.id === font)?.stack ?? (font ? `${font}, sans-serif` : FONTS[0].stack);

/** Parte un párrafo en trozos indivisibles: la palabra con los espacios que la siguen, y tras cada guion. */
const words = (text) => text.match(/[^\s-]*-+(?=\S)|\S+\s*|\s+/g) ?? [];
const segmenter = globalThis.Intl?.Segmenter && new Intl.Segmenter('es', { granularity: 'grapheme' });

// Para direcciones largas, mide prefijos crecientes y afina por bisección.
// Volver a medir todo el sufijo tras cada letra bloqueaba el pegado de párrafos.
function breakWord(word, fits, out) {
  const chars = segmenter ? Array.from(segmenter.segment(word), (g) => g.segment) : [...word];
  let i = 0;
  while (i < chars.length) {
    const part = (n) => chars.slice(i, i + n).join('');
    const remaining = chars.length - i;
    let lo = 1, hi = 2;
    while (hi <= remaining && fits(part(hi))) { lo = hi; hi *= 2; }
    hi = Math.min(hi, remaining + 1);
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (fits(part(mid))) lo = mid; else hi = mid;
    }
    if (lo === remaining) return part(lo);
    out.push(part(lo));
    i += lo;
  }
  return '';
}

/** Líneas de text con ancho máximo width (null = sin ajustar). Los espacios del final de línea no cuentan. */
export function wrap(text, width, measure) {
  const out = [];
  for (const raw of text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')) {
    if (!width) { out.push(raw); continue; }
    const fits = (s) => measure(s.trimEnd()).width <= width + 1e-6;
    let line = '';
    for (let word of words(raw)) {
      if (fits(line + word)) { line += word; continue; }
      if (line) { out.push(line.trimEnd()); line = ''; }
      line = fits(word) ? word : breakWord(word, fits, out);
    }
    out.push(line);
  }
  return out;
}

/**
 * { text, size, width, align } → { lines: [{ text, x, y (línea base), w }], w, h, lineHeight, ink: caja de la tinta }.
 * metrics = { ascent, descent } a tamaño 1. La línea base cae donde la pondría CSS con line-height LINE.
 */
export function layout(item, measure, metrics) {
  const { text, size, width = null, align = 'left' } = item;
  const scaled = (s) => { const m = measure(s); return { width: m.width * size, left: m.left * size, right: m.right * size }; };
  const lineHeight = size * lineOf(item), base = (lineHeight - (metrics.ascent + metrics.descent) * size) / 2 + metrics.ascent * size;
  const rows = wrap(text, width, scaled).map((t) => ({ text: t, m: scaled(t) }));
  const w = width || rows.reduce((max, r) => Math.max(max, r.m.width), size * 0.1), h = rows.length * lineHeight;
  const ink = { x0: 0, x1: w };
  const lines = rows.map(({ text: t, m }, i) => {
    const x = align === 'center' ? (w - m.width) / 2 : align === 'right' ? w - m.width : 0;
    if (t.trim()) { ink.x0 = Math.min(ink.x0, x - m.left); ink.x1 = Math.max(ink.x1, x + m.right); }
    return { text: t, x, y: base + i * lineHeight, w: m.width };
  });
  return { lines, w, h, lineHeight, ink: { x: ink.x0, y: 0, w: ink.x1 - ink.x0, h } };
}

/** Punto de la caja que no debe moverse al cambiar el texto, según la alineación. */
export const anchorX = (align, w) => (align === 'center' ? w / 2 : align === 'right' ? w : 0);
export const escapeXml = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
