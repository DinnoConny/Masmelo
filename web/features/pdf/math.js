// Páginas y colocación. Puro.

export const PT = 96 / 72;      // unidades del mundo por punto de PDF

/** '1-3, 7, 10-' → [1, 2, 3, 7, 10, …]. Sin repetidos y en el orden escrito; null si no se entiende. */
export function parseRange(text, total) {
  const out = new Set();
  for (const part of text.replace(/\s*[-–]\s*/g, '-').split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!m || (!m[1] && !m[3])) return null;
    const from = m[1] ? +m[1] : 1, to = m[3] ? +m[3] : m[2] ? total : from;
    if (from < 1 || to < 1 || from > total) return null;
    const last = Math.min(to, total), step = from <= last ? 1 : -1;
    for (let n = from; n !== last + step; n += step) out.add(n);
  }
  return [...out];
}

/** [1, 2, 3, 7] → '1-3, 7' */
export function formatRange(pages) {
  const parts = [];
  for (let i = 0; i < pages.length;) {
    let j = i;
    while (pages[j + 1] === pages[j] + 1) j++;
    parts.push(j === i ? `${pages[i]}` : j === i + 1 ? `${pages[i]}, ${pages[j]}` : `${pages[i]}-${pages[j]}`);
    i = j + 1;
  }
  return parts.join(', ');
}

/**
 * Coloca cajas { w, h } en 'column', 'row' o 'grid', alineadas arriba a la izquierda de su celda.
 * Devuelve { boxes: [{ x, y, w, h }], w, h } desde 0,0.
 */
export function layoutPages(sizes, { mode = 'grid', gap = 32, columns } = {}) {
  const n = sizes.length;
  if (!n) return { boxes: [], w: 0, h: 0 };
  const cols = mode === 'column' ? 1 : mode === 'row' ? n : Math.min(n, Math.max(1, columns || Math.ceil(Math.sqrt(n))));
  const colW = Array(cols).fill(0), rowH = Array(Math.ceil(n / cols)).fill(0);
  sizes.forEach((s, i) => { const c = i % cols, r = (i - c) / cols; colW[c] = Math.max(colW[c], s.w); rowH[r] = Math.max(rowH[r], s.h); });
  const starts = (list) => { let at = 0; return list.map((v) => { const s = at; at += v + gap; return s; }); };
  const total = (list) => list.reduce((a, b) => a + b, 0) + gap * (list.length - 1);
  const xs = starts(colW), ys = starts(rowH);
  return { boxes: sizes.map((s, i) => ({ x: xs[i % cols], y: ys[Math.floor(i / cols)], w: s.w, h: s.h })), w: total(colW), h: total(rowH) };
}

/** Píxeles por punto para una resolución, sin pasar de max píxeles de lado. */
export const renderScale = (dpi, { w, h }, max = 4096) => Math.min(dpi / 72, max / Math.max(w, h));

/** Memoria aproximada en MB de las páginas ya decodificadas. */
export const memoryMB = (sizes, dpi, max) =>
  sizes.reduce((sum, s) => { const k = renderScale(dpi, s, max); return sum + s.w * k * s.h * k * 4; }, 0) / 1e6;
