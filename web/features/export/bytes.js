// Bytes: escritor que crece, CRC y compresión con CompressionStream. Sin DOM.

const encoder = new TextEncoder();
export const utf8 = (s) => encoder.encode(s);
/** Un byte por carácter; lo que no cabe en Latin-1 pasa a '?'. */
export const latin1 = (s) => Uint8Array.from(s, (c) => (c.charCodeAt(0) > 255 ? 63 : c.charCodeAt(0)));

export function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  n = 0;
  for (const p of parts) { out.set(p, n); n += p.length; }
  return out;
}

/** Escritor big-endian. */
export function createWriter(size = 1024) {
  let buf = new Uint8Array(size), view = new DataView(buf.buffer), n = 0;
  const room = (k) => {
    if (n + k <= buf.length) return;
    const next = new Uint8Array(Math.max(buf.length * 2, n + k));
    next.set(buf); buf = next; view = new DataView(buf.buffer);
  };
  const w = {
    get length() { return n; },
    u8(v) { room(1); buf[n++] = v; return w; },
    u16(v) { room(2); view.setUint16(n, v); n += 2; return w; },
    i16(v) { room(2); view.setInt16(n, v); n += 2; return w; },
    u32(v) { room(4); view.setUint32(n, v); n += 4; return w; },
    i32(v) { room(4); view.setInt32(n, v); n += 4; return w; },
    bytes(b) { room(b.length); buf.set(b, n); n += b.length; return w; },
    ascii(s) { return w.bytes(latin1(s)); },
    /** Rellena con ceros hasta un múltiplo de k. */
    pad(k) { while (n % k) w.u8(0); return w; },
    done: () => buf.slice(0, n),
  };
  return w;
}

const CRC = new Uint32Array(256).map((_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Compresor por entregas. format 'deflate' (zlib) o 'gzip'. close() devuelve los trozos comprimidos. */
export function createDeflate(format = 'deflate') {
  if (typeof CompressionStream === 'undefined') throw new Error('Este navegador no puede comprimir el archivo. Actualízalo y vuelve a intentarlo.');
  const cs = new CompressionStream(format), writer = cs.writable.getWriter();
  const chunks = [];
  const reading = (async () => {
    for (const reader = cs.readable.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) return chunks;
      chunks.push(value);
    }
  })();
  reading.catch(() => {});
  return {
    write: (bytes) => writer.write(bytes),
    close: async () => { await writer.close(); return reading; },
    abort: () => { writer.abort().catch(() => {}); },
  };
}
export async function deflate(bytes, format) {
  const d = createDeflate(format);
  const writing = d.write(bytes);
  const chunks = await d.close();
  await writing;
  return concat(chunks);
}
