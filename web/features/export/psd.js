// Escritor de PSD (versión 1, RGB de 8 bits) con canales PackBits.

import { createWriter, concat } from './bytes.js';

/** PackBits de una fila. Escribe en out desde o y devuelve la posición final. */
function packRow(src, from, to, out, o) {
  let i = from;
  while (i < to) {
    let run = 1;
    while (run < 128 && i + run < to && src[i + run] === src[i]) run++;
    if (run > 2) { out[o++] = 257 - run; out[o++] = src[i]; i += run; continue; }
    const start = i;
    while (i < to && i - start < 128 && !(i + 2 < to && src[i] === src[i + 1] && src[i] === src[i + 2])) i++;
    out[o++] = i - start - 1;
    for (let k = start; k < i; k++) out[o++] = src[k];
  }
  return o;
}

/** RGBA → canales comprimidos [{ id, counts: Uint16Array, data }]. ids: -1 alfa, 0 rojo, 1 verde, 2 azul. */
export function packChannels(rgba, w, h, ids = [-1, 0, 1, 2]) {
  const plane = new Uint8Array(w), scratch = new Uint8Array(w + Math.ceil(w / 128) + 2);
  return ids.map((id) => {
    const offset = id < 0 ? 3 : id, counts = new Uint16Array(h), data = createWriter(Math.max(64, h * 8));
    for (let y = 0; y < h; y++) {
      for (let x = 0, i = y * w * 4 + offset; x < w; x++, i += 4) plane[x] = rgba[i];
      const n = packRow(plane, 0, w, scratch, 0);
      counts[y] = n; data.bytes(scratch.subarray(0, n));
    }
    return { id, counts, data: data.done() };
  });
}

const channelSize = (c) => 2 + c.counts.length * 2 + c.data.length;
const countBytes = (c) => { const w = createWriter(c.counts.length * 2); for (const n of c.counts) w.u16(n); return w.done(); };

function layerRecord(l) {
  const w = createWriter(256);
  w.i32(l.y).i32(l.x).i32(l.y + l.h).i32(l.x + l.w).u16(l.channels.length);
  for (const c of l.channels) w.i16(c.id).u32(channelSize(c));
  w.ascii('8BIM').ascii('norm').u8(Math.round(l.opacity * 255)).u8(0).u8(8 | (l.visible ? 0 : 2)).u8(0);
  const extra = createWriter(128), name = [...l.name].slice(0, 120).join('');
  const short = name.normalize('NFD').replace(/[^\x20-\x7e]/g, '').slice(0, 31);
  extra.u32(0).u32(0).u8(short.length).ascii(short).pad(4);
  const units = name.length + (name.length % 2);           // longitud par: el bloque queda múltiplo de 4
  extra.ascii('8BIMluni').u32(4 + units * 2).u32(name.length);
  for (let i = 0; i < units; i++) extra.u16(i < name.length ? name.charCodeAt(i) : 0);
  const e = extra.done();
  return w.u32(e.length).bytes(e).done();
}

/**
 * { width, height, ppi, layers, composite, alpha } → Blob.
 * layers, de abajo arriba: { name, opacity 0..1, visible, x, y, w, h, channels }.
 * composite: canales [0, 1, 2] o, con alpha, [0, 1, 2, -1] de la imagen completa.
 */
export function writePsd({ width, height, ppi = 72, layers, composite, alpha = false }) {
  const head = createWriter();
  head.ascii('8BPS').u16(1).bytes(new Uint8Array(6)).u16(composite.length).u32(height).u32(width).u16(8).u16(3).u32(0);
  const fixed = Math.round(ppi * 65536);
  head.u32(28).ascii('8BIM').u16(1005).u16(0).u32(16).u32(fixed).u16(1).u16(1).u32(fixed).u16(1).u16(1);
  const records = layers.map(layerRecord), body = [];
  for (const l of layers) for (const c of l.channels) body.push(createWriter(2).u16(1).done(), countBytes(c), c.data);
  const size = [...records, ...body].reduce((n, p) => n + p.length, 2), padded = size + (size % 2);
  head.u32(4 + padded + 4).u32(padded).i16(alpha ? -layers.length : layers.length);
  const tail = createWriter(8);
  if (size % 2) tail.u8(0);
  tail.u32(0).u16(1);
  return new Blob([head.done(), ...records, ...body, tail.done(), concat(composite.map(countBytes)), ...composite.map((c) => c.data)], { type: 'image/vnd.adobe.photoshop' });
}
