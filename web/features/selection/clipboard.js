// Portapapeles interno en JSON. El empaquetado es puro; el acceso al sistema está al final.

import { newId } from '../../core/util.js';
import { remapConnector } from '../../core/doc.js';

export const STORE = 'masmelo:clipboard';
const MARK = /masmelo:([0-9a-z]+)/;

/** items en orden de pintado. */
export const pack = (items, rect, id = newId()) => ({ masmelo: 1, id, rect, items });

export function parse(text) {
  try {
    const d = JSON.parse(text);
    return d?.masmelo === 1 && Array.isArray(d.items) && d.items.length && d.rect ? d : null;
  } catch { return null; }
}
/** Copias con ids y grupos nuevos. layerOf(item) decide la capa; z queda vacío para ponerlas encima. */
export function clone(items, layerOf = (it) => it.layer, makeId = newId) {
  const groups = new Map(), ids = new Map();
  const copies = items.map((it) => {
    if (it.group && !groups.has(it.group)) groups.set(it.group, makeId());
    const id = makeId();
    ids.set(it.id, id);
    return { ...it, id, group: it.group ? groups.get(it.group) : null, layer: layerOf(it), z: null, locked: false };
  });
  return copies.map((it) => remapConnector(it, ids));
}
export const markHtml = (id, src = '') => `<img alt="masmelo:${id}" src="${src}">`;
/** Id de Masmelo en unos datos pegados, o null. */
export function markOf(data) {
  const own = data?.getData?.('application/x-masmelo');
  if (own) return own;
  return MARK.exec(data?.getData?.('text/html') ?? '')?.[1] ?? null;
}

export function createClipboard({ storage = localStorage } = {}) {
  let memory = null;
  return {
    get() {
      let saved = null;
      try { saved = parse(storage.getItem(STORE)); } catch { /* almacenamiento bloqueado */ }
      // Otra pestaña pudo copiar después; si aquí no cupo, manda la memoria.
      return memory?.unsaved ? memory : saved ?? memory;
    },
    set(data) {
      memory = data;
      try { storage.setItem(STORE, JSON.stringify(data)); return true; }
      catch { memory = { ...data, unsaved: true }; try { storage.removeItem(STORE); } catch { /* */ } return false; }
    },
    /** Deja en el sistema un PNG con la marca de Masmelo. png: () => Promise<Blob>. Devuelve si pudo. */
    async toSystem(id, png) {
      if (navigator.clipboard?.write && window.ClipboardItem && document.hasFocus()) {
        try {
          const image = png();
          const html = image.then(async (b) => new Blob([markHtml(id, b.size < 1.5e6 ? await dataUrl(b) : '')], { type: 'text/html' }));
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': image, 'text/html': html })]);
          return true;
        } catch { /* sin permiso: queda la marca */ }
      }
      // Sin HTTPS solo existe el evento 'copy', que no admite imágenes.
      const onCopy = (e) => {
        e.clipboardData.setData('application/x-masmelo', id);
        e.clipboardData.setData('text/html', markHtml(id));
        e.preventDefault(); e.stopImmediatePropagation();
      };
      document.addEventListener('copy', onCopy, { capture: true, once: true });
      try { document.execCommand('copy'); } catch { /* */ }
      document.removeEventListener('copy', onCopy, { capture: true });
      return false;
    },
  };
}
const dataUrl = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
