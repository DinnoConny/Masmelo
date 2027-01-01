// Paquete ↔ archivo .json. Las imágenes viajan dentro como data URL.

import { newId } from '../../core/util.js';
import { FILE_TYPE, cleanPack, packsOf, assetsOf } from './model.js';

const toDataUrl = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
const fromDataUrl = (url) => {
  const m = /^data:(image\/[\w.+-]+);base64,([\s\S]*)$/.exec(url ?? '');
  return m ? new Blob([Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))], { type: m[1] }) : null;
};

export async function packToFile(pack, assets) {
  const images = {};
  const objects = pack.objects.map((o) => ({ id: o.id, name: o.name, tags: o.tags, box: o.box, items: o.items, updatedAt: o.updatedAt ?? 0 }));
  for (const id of assetsOf(objects)) { const b = await assets.blob(id); if (b) images[id] = await toDataUrl(b); }
  return { type: FILE_TYPE, v: 1, pack: { id: pack.id, name: pack.name, description: pack.description ?? '', createdAt: pack.createdAt ?? 0, updatedAt: pack.updatedAt ?? 0, objects }, images };
}

/** Lee un archivo de paquete (o una biblioteca entera). Devuelve los paquetes con las imágenes ya guardadas. */
export async function packsFromFile(json, assets) {
  const packs = json?.type === FILE_TYPE ? [cleanPack(json.pack)].filter(Boolean) : packsOf(json);
  const alive = packs.filter((p) => !p.deleted);
  if (!alive.length) throw new Error('El archivo no contiene un paquete de objetos');
  const renamed = new Map();
  for (const [id, url] of Object.entries(json.images ?? {})) { const b = fromDataUrl(url); if (b) renamed.set(id, (await assets.put(b)).id); }
  return alive.map((p) => ({ ...p, objects: p.objects.map((o) => ({ ...o, items: o.items.map((i) => (renamed.has(i.asset) ? { ...i, asset: renamed.get(i.asset) } : i)) })) }));
}
/** Copia con identificadores nuevos. */
export const freshCopy = (pack, patch = {}) =>
  ({ id: newId(), name: pack.name, description: pack.description ?? '', createdAt: 0, ...patch, objects: pack.objects.map((o) => ({ id: newId(), name: o.name, tags: [...o.tags], box: o.box, items: o.items, updatedAt: Date.now() })) });

export function download(name, json) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(json)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
