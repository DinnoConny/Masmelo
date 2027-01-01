// Cajas de los elementos en un array plano, por lista de capa: buscar en una zona cuesta
// microsegundos aunque haya decenas de miles. Las listas de doc.list solo crecen por el final
// o se sustituyen por otra, así que basta con seguir su longitud.

import { union } from './geom.js';

const STEP = 512;

export function createSpatial(kinds) {
  const cache = new WeakMap();
  function entry(list) {
    let e = cache.get(list);
    if (!e) cache.set(list, (e = { n: 0, box: new Float64Array(4 * (list.length + 64)), all: null }));
    return e;
  }
  function grow(list, e, end) {
    if (e.box.length < 4 * end) { const b = new Float64Array(4 * Math.ceil(list.length * 1.5)); b.set(e.box); e.box = b; }
    for (let i = e.n; i < end; i++) {
      const b = kinds.bounds(list[i]), k = 4 * i;
      if (b.w || b.h) e.all = union(e.all, b);           // sin caja: su módulo aún no se registró
      e.box[k] = b.x; e.box[k + 1] = b.y; e.box[k + 2] = b.x + b.w; e.box[k + 3] = b.y + b.h;
    }
    e.n = end;
  }
  const scan = (list, e, r, visit) => {
    const { box, n } = e, x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
    for (let i = 0, k = 0; i < n; i++, k += 4) if (box[k] <= x1 && box[k + 2] >= x0 && box[k + 1] <= y1 && box[k + 3] >= y0) visit(list[i]);
  };
  return {
    /** Recorre en orden los elementos que tocan r. Generador: cede mientras calcula cajas nuevas. */
    *visit(list, r, fn) {
      const e = entry(list);
      while (e.n < list.length) { grow(list, e, Math.min(list.length, e.n + STEP)); yield; }
      scan(list, e, r, fn);
    },
    /** Caja de toda la lista, o null. */
    bounds(list) {
      const e = entry(list);
      grow(list, e, list.length);
      return e.all;
    },
    count(list, r) {
      const e = entry(list);
      grow(list, e, list.length);
      let n = 0;
      scan(list, e, r, () => n++);
      return n;
    },
  };
}
