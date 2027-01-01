// De un archivo cualquiera a una imagen lista para guardar como recurso.
import { decodePsd } from './psd.js';

const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon' };
const KEEP = new Set(['png', 'jpg', 'webp', 'gif', 'avif']);
const PNG_LIMIT = 8e6;

/** Formato según el contenido; el nombre solo decide cuando el contenido no basta. */
export function sniff(bytes, name = '', mime = '') {
  const ascii = (a, b) => String.fromCharCode(...bytes.subarray(a, b));
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
  if (ext === 'masmelo') return 'masmelo';
  if (ascii(1, 4) === 'PNG') return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(0, 3) === 'GIF') return 'gif';
  if (ascii(0, 4) === '8BPS') return 'psd';
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return 'ico';
  if (ascii(0, 1024).includes('%PDF-')) return 'pdf';
  if (ascii(4, 8) === 'ftyp') {
    const brands = ascii(8, 40);
    if (/avi[fs]/.test(brands)) return 'avif';
    if (/hei[cfx]|hevc|mif1/.test(brands)) return 'heic';
  }
  if (ascii(0, 2) === 'BM') return 'bmp';
  if (/<svg[\s>]/i.test(ascii(0, 1024)) || mime === MIME.svg || ext === 'svg') return 'svg';
  return mime.startsWith('image/') ? 'image' : 'unknown';
}
export const kindOfFile = async (file) =>
  sniff(new Uint8Array(await file.slice(0, 1024).arrayBuffer()), file.name ?? '', file.type ?? '');

/** Orientación EXIF (1..8) de un JPEG. */
export function exifOrientation(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
  let p = 2;
  while (p + 4 <= v.byteLength) {
    const marker = v.getUint16(p), len = v.getUint16(p + 2);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return 1;
    if (marker === 0xffe1 && p + 18 <= v.byteLength && v.getUint32(p + 4) === 0x45786966) {
      const t = p + 10, little = v.getUint16(t) === 0x4949;
      const ifd = t + v.getUint32(t + 4, little);
      if (ifd + 2 > v.byteLength) return 1;
      const n = v.getUint16(ifd, little);
      for (let i = 0, e = ifd + 2; i < n && e + 12 <= v.byteLength; i++, e += 12) {
        if (v.getUint16(e, little) === 0x0112) { const o = v.getUint16(e + 8, little); return o >= 1 && o <= 8 ? o : 1; }
      }
      return 1;
    }
    p += 2 + len;
  }
  return 1;
}

const UNITS = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
const length = (text) => {
  const m = /^\s*([\d.]+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(text ?? '');
  const v = m ? parseFloat(m[1]) * (UNITS[m[2].toLowerCase()] ?? NaN) : NaN;
  return v > 0 ? v : null;
};
/**
 * SVG de confianza nula → { width, height, markup(w, h) } sin scripts, HTML incrustado ni
 * enlaces externos. Solo se usa como origen de un <img>, donde tampoco se ejecuta nada.
 */
export function cleanSvg(text) {
  if (/<!ENTITY/i.test(text)) throw new Error('El SVG contiene declaraciones de entidades');
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || doc.querySelector('parsererror')) throw new Error('El SVG no es válido');
  const unsafeStyle = (s) => /@import|url\((?!\s*["']?#)/i.test(s);
  for (const el of [...root.querySelectorAll('*')]) {
    if (/^(script|foreignobject|iframe|object|embed|animate.*|set|discard)$/i.test(el.localName)
      || (el.localName === 'style' && unsafeStyle(el.textContent))) el.remove();
  }
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      const external = a.localName === 'href' && !/^\s*(#|data:image\/(png|jpeg|gif|webp|avif);base64,)/i.test(a.value);
      if (/^on/i.test(a.localName) || external || unsafeStyle(a.value)) el.removeAttributeNode(a);
    }
  }
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const vb = box.length === 4 && box[2] > 0 && box[3] > 0 ? box : null;
  let w = length(root.getAttribute('width')), h = length(root.getAttribute('height'));
  if (vb) { const r = vb[2] / vb[3]; if (w && !h) h = w / r; else if (h && !w) w = h * r; else if (!w) { w = vb[2]; h = vb[3]; } }
  w ??= 300; h ??= 150;
  if (![w, h].every((v) => Number.isFinite(v) && v >= 0.001 && v <= 1e7)) throw new Error('Las dimensiones del SVG no son válidas');
  if (!vb) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  return {
    width: w, height: h,
    markup(pw, ph) {
      root.setAttribute('width', pw); root.setAttribute('height', ph);
      const xml = new XMLSerializer().serializeToString(root);
      // Un icono copiado desde HTML puede no traer el espacio de nombres que necesita el archivo.
      return root.namespaceURI ? xml : xml.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
    },
  };
}

/** Aísla la variante más nítida del ICO. El navegador sigue decodificando tanto PNG como DIB. */
async function iconFrame(file) {
  const invalid = () => new Error('El archivo ICO está incompleto o no es válido');
  if (file.size < 22) throw invalid();
  const head = new DataView(await file.slice(0, 6).arrayBuffer()), count = head.getUint16(4, true);
  const end = 6 + count * 16;
  if (!count || end > file.size) throw invalid();
  const v = new DataView(await file.slice(0, end).arrayBuffer());
  let best = null;
  for (let p = 6; p < end; p += 16) {
    const width = v.getUint8(p) || 256, height = v.getUint8(p + 1) || 256;
    const size = v.getUint32(p + 8, true), start = v.getUint32(p + 12, true);
    if (start < end || size < 8 || start + size > file.size) continue;
    const score = width * height * 65536 + v.getUint16(p + 6, true);
    if (!best || score > best.score) best = { p, start, size, score };
  }
  if (!best) throw invalid();
  const { p, start, size } = best, frame = new Uint8Array(22);
  frame.set([0, 0, 1, 0, 1, 0]);
  frame.set(new Uint8Array(v.buffer, p, 16), 6);
  new DataView(frame.buffer).setUint32(18, 22, true);
  return new Blob([frame, file.slice(start, start + size)], { type: MIME.ico });
}

// Por <img> y no createImageBitmap: aplica la orientación EXIF, abre SVG y dice si falla.
async function loadImage(blob) {
  const url = URL.createObjectURL(blob), img = new Image();
  try {
    await new Promise((done, fail) => { img.onload = done; img.onerror = () => fail(new Error('El navegador no puede leer esta imagen')); img.src = url; });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
  return img;
}
export function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}
/** Reduce a max píxeles de lado. Va por mitades: Firefox no suaviza las reducciones grandes. */
function shrink(source, w, h, max) {
  const k = Math.min(1, max / Math.max(w, h)), tw = Math.round(w * k), th = Math.round(h * k);
  while (w > tw * 2 && h > th * 2) {
    const half = canvasOf(w / 2, h / 2);
    half.drawImage(source, 0, 0, half.canvas.width, half.canvas.height);
    source = half.canvas; w = half.canvas.width; h = half.canvas.height;
  }
  const ctx = canvasOf(tw, th);
  ctx.drawImage(source, 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx.canvas;
}
const toBlob = (canvas, type, quality) => new Promise((done, fail) =>
  canvas.toBlob((b) => (b ? done(b) : fail(new Error('No hay memoria para esta imagen'))), type, quality));
/** Codifica sin pérdida salvo que pese demasiado o el original ya fuera JPEG. */
export async function encode(canvas, { jpeg = false } = {}) {
  if (jpeg) return toBlob(canvas, 'image/jpeg', 0.94);
  const png = await toBlob(canvas, 'image/png');
  if (png.size <= PNG_LIMIT) return png;
  const webp = await toBlob(canvas, 'image/webp', 0.95);
  return webp.size < png.size ? webp : png;
}

/**
 * Prepara un archivo: { blob, width, height }. El tamaño es el del original ya orientado,
 * aunque el blob se haya reducido a max píxeles de lado.
 */
export async function prepare(file, { max = 4096 } = {}) {
  const format = await kindOfFile(file);
  if (format === 'heic') throw new Error('HEIC no se puede abrir aquí; expórtala como JPG');
  if (!['image', 'psd'].includes(format) && !MIME[format]) throw new Error('Formato de imagen no admitido');

  if (format === 'psd') {
    const { width, height, data } = decodePsd(await file.arrayBuffer());
    const ctx = canvasOf(width, height);
    ctx.putImageData(new ImageData(data, width, height), 0, 0);
    return { blob: await encode(Math.max(width, height) > max ? shrink(ctx.canvas, width, height, max) : ctx.canvas), width, height };
  }
  if (format === 'svg') {
    const svg = cleanSvg(await file.text());
    const long = Math.max(svg.width, svg.height), k = Math.min(Math.max(2, 1024 / long), max / long);
    const w = Math.max(1, Math.round(svg.width * k)), h = Math.max(1, Math.round(svg.height * k));
    const img = await loadImage(new Blob([svg.markup(w, h)], { type: MIME.svg }));
    return { blob: await encode(shrink(img, w, h, max)), width: svg.width, height: svg.height };
  }
  const img = await loadImage(format === 'ico' ? await iconFrame(file) : file), width = img.naturalWidth, height = img.naturalHeight;
  if (!width || !height) throw new Error('La imagen está vacía');
  const turned = format === 'jpg' && exifOrientation(new Uint8Array(await file.slice(0, 262144).arrayBuffer())) !== 1;
  if (KEEP.has(format) && !turned && Math.max(width, height) <= max) {
    return { blob: file.type === MIME[format] && !(file instanceof File) ? file : new Blob([file], { type: MIME[format] }), width, height };
  }
  return { blob: await encode(shrink(img, width, height, max), { jpeg: format === 'jpg' }), width, height };
}
