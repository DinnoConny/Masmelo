// Copia local de varios dibujos: archivos .masmelo dentro de un ZIP sin compresión.
// El formato .masmelo lo define features/export/native.js.

async function base64(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
/** doc + [[id, Blob]] → Blob .masmelo */
export async function pack(doc, assets) {
  const parts = [`{"format":"masmelo","version":1,"doc":${JSON.stringify(doc)},"assets":{`];
  for (const [i, [id, blob]] of assets.entries()) parts.push(`${i ? ',' : ''}${JSON.stringify(id)}:{"type":${JSON.stringify(blob.type)},"data":"`, await base64(blob), '"}');
  parts.push('}}');
  const plain = new Blob(parts);
  return 'CompressionStream' in window ? new Response(plain.stream().pipeThrough(new CompressionStream('gzip'))).blob() : plain;
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(bytes) { let c = ~0; for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; }

function record(signature, fields) {
  const out = new DataView(new ArrayBuffer(4 + fields.reduce((n, [size]) => n + size, 0)));
  out.setUint32(0, signature, true);
  let at = 4;
  for (const [size, value] of fields) { if (size === 2) out.setUint16(at, value, true); else out.setUint32(at, value, true); at += size; }
  return new Uint8Array(out.buffer);
}
/** files: [{ name, data: Blob }] → Blob ZIP */
export async function zip(files, d = new Date()) {
  const parts = [], central = [];
  let offset = 0;
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), day = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const { name, data } of files) {
    const path = new TextEncoder().encode(name), crc = crc32(new Uint8Array(await data.arrayBuffer()));
    const common = [[2, 0x0800], [2, 0], [2, time], [2, day], [4, crc], [4, data.size], [4, data.size], [2, path.length], [2, 0]];
    const local = record(0x04034b50, [[2, 20], ...common]);
    parts.push(local, path, data);
    central.push(record(0x02014b50, [[2, 20], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), path);
    offset += local.length + path.length + data.size;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  return new Blob([...parts, ...central, record(0x06054b50, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]])], { type: 'application/zip' });
}

export const safeName = (text) => text.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 80) || 'Sin título';

export function download(source, name) {
  const own = typeof source !== 'string', url = own ? URL.createObjectURL(source) : source;
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  if (own) setTimeout(() => URL.revokeObjectURL(url), 60000);
}
