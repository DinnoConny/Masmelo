// Formato .masmelo: un dibujo completo en un archivo, para copias y para pasarlo a otro dispositivo.
//
//   JSON en UTF-8 comprimido con gzip (empieza por 1f 8b). Si el navegador no sabe comprimir,
//   va el mismo JSON sin gzip: quien lo lea debe mirar los dos primeros bytes.
//   {
//     "format": "masmelo", "version": 1,
//     "doc":    lo que devuelve app.doc.toJSON(): { v: 1, id, name, project, createdAt, updatedAt, settings, layers, items },
//     "assets": { "<id de app.assets>": { "type": "image/png", "data": "<base64>" } }
//   }
//   Para importar: por cada asset, app.assets.put(new Blob([bytes], { type })) y comparar el id; con el
//   mismo contenido da el mismo id si los dos equipos usan SHA-256 (HTTPS). Si cambia, se sustituye en los elementos.
//   Después, app.doc.load({ ...doc, id: nuevo }). Una versión mayor que 1 no se abre.

import { createDeflate } from './bytes.js';

export const MIME = 'application/x-masmelo';

/** Ids de imagen que usa un dibujo: cualquier texto con forma de huella en elementos o ajustes. */
export function assetIds(items, settings = {}) {
  const ids = new Set();
  const visit = (v, key) => {
    if (typeof v === 'string') { if (key === 'asset' || /^(?:[0-9a-f]{32}|[0-9a-f]{64})$/.test(v)) ids.add(v); }
    else if (v && typeof v === 'object' && key !== 'points' && key !== 'm') for (const k in v) visit(v[k], k);
  };
  for (const it of items) visit(it, '');
  visit(settings, '');
  return [...ids];
}

async function base64(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** assets: [[id, Blob]] */
export async function packNative(doc, assets) {
  const parts = [`{"format":"masmelo","version":1,"doc":${JSON.stringify(doc)},"assets":{`];
  for (const [i, [id, blob]] of assets.entries()) parts.push(`${i ? ',' : ''}${JSON.stringify(id)}:{"type":${JSON.stringify(blob.type)},"data":"`, await base64(blob), '"}');
  parts.push('}}');
  const json = new Blob(parts);
  if (typeof CompressionStream === 'undefined') return new Blob([json], { type: MIME });
  const z = createDeflate('gzip');
  for (const reader = json.stream().getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    await z.write(value);
  }
  return new Blob(await z.close(), { type: MIME });
}

/** Blob → { doc, assets: Map(id → Blob) }. */
export async function unpackNative(blob) {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  const plain = head[0] === 0x1f && head[1] === 0x8b ? blob.stream().pipeThrough(new DecompressionStream('gzip')) : blob.stream();
  let data;
  try { data = JSON.parse(await new Response(plain).text()); } catch { data = null; }
  if (data?.format !== 'masmelo') throw new Error('El archivo no es un dibujo de Masmelo.');
  if (data.version > 1) throw new Error('El dibujo es de una versión más nueva de Masmelo.');
  const assets = new Map(Object.entries(data.assets ?? {}).map(([id, a]) =>
    [id, new Blob([Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0))], { type: a.type })]));
  return { doc: data.doc, assets };
}
