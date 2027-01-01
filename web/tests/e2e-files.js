// Archivos y geometría para las pruebas de punta a punta.
import { eq } from './harness.js';

/** PNG de un color con un borde oscuro. */
export async function png(w, h, color = '#3070c0', name = 'foto.png') {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0, 0, w, h); ctx.strokeStyle = '#102030'; ctx.lineWidth = 6; ctx.strokeRect(3, 3, w - 6, h - 6);
  return new File([await new Promise((ok) => c.toBlob(ok, 'image/png'))], name, { type: 'image/png' });
}
export const head = async (blob, n) => [...new Uint8Array(await blob.slice(0, n).arrayBuffer())].map((b) => b.toString(16).padStart(2, '0')).join('');
export const text = async (blob, encoding = 'utf-8') => new TextDecoder(encoding).decode(await blob.arrayBuffer());

const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
/** Mismos elementos, salvo la capa, que cambia de id al abrir una copia. */
export function sameItems(a, b) {
  const norm = (list) => list.map(({ layer, ...it }) => sorted(it)).sort((x, y) => (x.id < y.id ? -1 : 1));
  eq(a.length, b.length, 'número de elementos:');
  const [x, y] = [norm(a), norm(b)];
  const ids = x.every((it, i) => it.id === y[i].id);
  const bare = (list) => (ids ? list : list.map(({ id, group, ...it }) => it).sort((p, q) => p.z - q.z || (p.type < q.type ? -1 : 1)));
  bare(x).forEach((it, i) => eq(it, bare(y)[i], `elemento ${i} (${it.type} ${it.brush ?? ''}):`));
}

/** Pares de elementos que se pisan más de unos píxeles. */
export function overlaps(els, rect, label) {
  const out = [];
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    const a = els[i], b = els[j];
    if (a.contains(b) || b.contains(a)) continue;
    const p = rect(a), q = rect(b), w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
    if (w > 2 && h > 2) out.push(`«${label(a)}» y «${label(b)}» se pisan ${Math.round(w)}×${Math.round(h)}`);
  }
  return out;
}
