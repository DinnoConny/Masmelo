// PNG por franjas y densidad de impresión en PNG y JPEG.

import { createWriter, concat, crc32, createDeflate, latin1 } from './bytes.js';

/**
 * Filas de píxeles RGBA → filas con filtro PNG (también sirven para PDF con /Predictor 15).
 * channels: [0, 1, 2] RGB, [0, 1, 2, 3] RGBA, [3] solo alfa. Recuerda la última fila entre franjas.
 */
export function createScanlines(width, channels) {
  const ch = channels.length, stride = width * ch;
  let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  return (rgba, rows) => {
    const out = new Uint8Array(rows * (stride + 1));
    for (let y = 0, o = 0; y < rows; y++, o += stride + 1) {
      for (let i = y * width * 4, j = 0; j < stride; i += 4) for (let c = 0; c < ch; c++) cur[j++] = rgba[i + channels[c]];
      let sub = 0, up = 0;
      for (let j = 0; j < stride; j++) {
        const s = (cur[j] - (j < ch ? 0 : cur[j - ch])) & 255, u = (cur[j] - prev[j]) & 255;
        sub += s < 128 ? s : 256 - s; up += u < 128 ? u : 256 - u;
      }
      if (sub < up) { out[o] = 1; for (let j = 0; j < stride; j++) out[o + 1 + j] = cur[j] - (j < ch ? 0 : cur[j - ch]); }
      else { out[o] = 2; for (let j = 0; j < stride; j++) out[o + 1 + j] = cur[j] - prev[j]; }
      [prev, cur] = [cur, prev];
    }
    return out;
  };
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
function chunk(type, data) {
  const body = concat([latin1(type), data]);
  return createWriter(data.length + 12).u32(data.length).bytes(body).u32(crc32(body)).done();
}
const density = (ppi) => { const d = Math.round(ppi / 0.0254); return chunk('pHYs', createWriter(9).u32(d).u32(d).u8(1).done()); };

/** PNG de cualquier tamaño. strips: iterable (también asíncrono) de { pixels: RGBA, rows }, de arriba abajo. */
export async function encodePng({ width, height, alpha = true, ppi, strips }) {
  const scan = createScanlines(width, alpha ? [0, 1, 2, 3] : [0, 1, 2]);
  const z = createDeflate();
  let data;
  try {
    for await (const { pixels, rows } of strips) await z.write(scan(pixels, rows));
    data = await z.close();
  } catch (err) { z.abort(); throw err; }
  const head = createWriter(13).u32(width).u32(height).u8(8).u8(alpha ? 6 : 2).u8(0).u8(0).u8(0).done();
  return new Blob([Uint8Array.from(SIGNATURE), chunk('IHDR', head), ...(ppi ? [density(ppi)] : []), ...data.map((d) => chunk('IDAT', d)), chunk('IEND', new Uint8Array())], { type: 'image/png' });
}

/** Añade la densidad a un PNG hecho por el navegador: va justo detrás de IHDR, que siempre mide 25 bytes. */
export const withPngDensity = (blob, ppi) => new Blob([blob.slice(0, 33), density(ppi), blob.slice(33)], { type: 'image/png' });

/** Escribe la densidad en la cabecera JFIF; si no la hay, la añade. */
export async function withJpegDensity(blob, ppi) {
  const head = new Uint8Array(await blob.slice(0, 20).arrayBuffer()), d = Math.round(ppi);
  const jfif = head[2] === 0xff && head[3] === 0xe0 && String.fromCharCode(...head.slice(6, 10)) === 'JFIF';
  const app0 = createWriter(18).u16(0xffe0).u16(16).ascii('JFIF\0').u8(1).u8(1).u8(1).u16(d).u16(d).u8(0).u8(0).done();
  if (!jfif) return new Blob([head.slice(0, 2), app0, blob.slice(2)], { type: 'image/jpeg' });
  head[13] = 1; head[14] = d >> 8; head[15] = d & 255; head[16] = d >> 8; head[17] = d & 255;
  return new Blob([head, blob.slice(20)], { type: 'image/jpeg' });
}

/** Datos de un JPEG para incrustarlo sin recomprimir: { width, height, components, orientation } o null. */
export function jpegInfo(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let orientation = 1;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const marker = b[i + 1], len = v.getUint16(i + 2);
    if (marker === 0xe1 && v.getUint32(i + 4) === 0x45786966) orientation = exifOrientation(v, i + 10, i + 2 + len);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: v.getUint16(i + 5), width: v.getUint16(i + 7), components: b[i + 9], orientation };
    i += 2 + len;
  }
  return null;
}
function exifOrientation(v, base, end) {
  try {
    const le = v.getUint16(base) === 0x4949, ifd = base + v.getUint32(base + 4, le), n = v.getUint16(ifd, le);
    for (let i = 0, p = ifd + 2; i < n && p + 12 <= end; i++, p += 12) if (v.getUint16(p, le) === 0x112) return v.getUint16(p + 8, le);
  } catch { /* EXIF cortado: se toma como derecho */ }
  return 1;
}
