// Lector de PSD y PSB: solo la imagen acoplada que guarda Photoshop («maximizar compatibilidad»).
// RGB o escala de grises de 8 bits, sin comprimir o con PackBits.

const MAX_PIXELS = 120e6;

/** ArrayBuffer → { width, height, data: Uint8ClampedArray RGBA }. Lanza un Error legible si no se puede. */
export function decodePsd(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  const need = (at) => { if (at > bytes.length) throw new Error('El PSD está incompleto'); };
  need(26);
  if (view.getUint32(0) !== 0x38425053) throw new Error('No es un archivo PSD');
  const version = view.getUint16(4), channels = view.getUint16(12);
  const height = view.getUint32(14), width = view.getUint32(18);
  const depth = view.getUint16(22), mode = view.getUint16(24);
  const big = version === 2;
  if (version !== 1 && !big) throw new Error('Versión de PSD desconocida');
  if (depth !== 8) throw new Error(`El PSD es de ${depth} bits; solo se admiten 8`);
  if (mode !== 3 && mode !== 1) throw new Error('El PSD debe estar en RGB o escala de grises');
  const colors = mode === 3 ? 3 : 1;
  if (channels < colors) throw new Error('Al PSD le faltan canales');
  if (!width || !height || width * height > MAX_PIXELS) throw new Error('El PSD es demasiado grande');

  let p = 26;
  for (let i = 0; i < 2; i++) { need(p + 4); p += 4 + view.getUint32(p); }     // paleta y recursos
  const size = (at) => { need(at + (big ? 8 : 4)); return big ? Number(view.getBigUint64(at)) : view.getUint32(at); };
  const word = big ? 8 : 4, sectionLength = size(p);
  // Un número de capas negativo indica que el primer canal extra es la transparencia del conjunto.
  let transparent = false;
  if (sectionLength > word + 2 && size(p + word) >= 2) { need(p + 2 * word + 2); transparent = view.getInt16(p + 2 * word) < 0; }
  p += word + sectionLength;
  need(p + 2);
  const compression = view.getUint16(p); p += 2;
  if (compression > 1) throw new Error('Compresión de PSD no admitida');

  const count = width * height, hasAlpha = transparent && channels > colors;
  const data = new Uint8ClampedArray(count * 4);
  if (!hasAlpha) for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const wanted = colors + (hasAlpha ? 1 : 0);
  const targets = (c) => (c === colors ? [3] : mode === 1 ? [0, 1, 2] : [c]);

  const lengthSize = big ? 4 : 2;
  let lengths = p;
  if (compression === 1) { p += channels * height * lengthSize; need(p); }
  const row = new Uint8Array(width);
  for (let c = 0; c < wanted; c++) {
    const into = targets(c);
    for (let y = 0; y < height; y++) {
      let src = row, from = 0;
      if (compression === 1) {
        const len = big ? view.getUint32(lengths) : view.getUint16(lengths);
        lengths += lengthSize;
        need(p + len);
        unpackBits(bytes, p, p + len, row);
        p += len;
      } else { need(p + width); src = bytes; from = p; p += width; }
      for (const k of into) for (let x = 0, o = y * width * 4 + k; x < width; x++, o += 4) data[o] = src[from + x];
    }
  }
  if (hasAlpha) unmatte(data);
  return { width, height, data };
}

/** PackBits de una fila. Lo que falte queda a 0. */
export function unpackBits(src, from, to, out) {
  let o = 0;
  out.fill(0);
  while (from < to && o < out.length) {
    const n = src[from++];
    if (n < 128) { for (let i = 0; i <= n && from < to && o < out.length; i++) out[o++] = src[from++]; }
    else if (n > 128) { const v = src[from++], end = Math.min(out.length, o + 257 - n); while (o < end) out[o++] = v; }
  }
  return out;
}

// Photoshop guarda el conjunto mezclado con blanco: se deshace para recuperar el color real del borde.
function unmatte(d) {
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 0 || a === 255) continue;
    for (let k = 0; k < 3; k++) d[i + k] = 255 - ((255 - d[i + k]) * 255) / a;
  }
}
