// Hojas de losetas: el dibujo pintado con una cámara fija, en cuadrados que se colocan con CSS.
// Desplazar solo pide las losetas que asoman y un trazo nuevo solo toca las suyas: nunca se copia
// ni se vuelve a subir a la GPU un lienzo del tamaño de la pantalla.

export const TILE = 512;                 // px de dispositivo
const MAX_CELLS = 4096;

/** Lienzos de loseta reutilizables. onLost: el sistema quitó la memoria gráfica y han vuelto vacíos. */
export function createPool(onLost) {
  const spare = [];
  return {
    take() {
      const ctx = spare.pop();
      if (ctx) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, TILE, TILE); return ctx; }
      const c = document.createElement('canvas');
      c.width = c.height = TILE; c.style.cssText = `position:absolute;inset:0;width:${TILE}px;height:${TILE}px`;
      c.addEventListener('contextrestored', onLost);
      return c.getContext('2d');
    },
    give(ctx) { if (ctx) { ctx.canvas.remove(); spare.push(ctx); } },
    /** Suelta la memoria de los que sobran. */
    trim(keep) { while (spare.length > keep) { const { canvas } = spare.pop(); canvas.width = canvas.height = 0; } },
    get size() { return spare.length; },
  };
}

/** m: mundo → px de la hoja. La loseta (x, y) empieza en el px (x · TILE, y · TILE). */
export function createSheet(host, m, pool) {
  const el = document.createElement('div'), tiles = new Map();
  el.className = 'cv'; el.style.cssText = 'inset:auto;left:0;top:0;width:0;height:0;transform-origin:0 0';
  host.append(el);
  const cells = (r) => ({ x0: Math.floor(r.x / TILE), y0: Math.floor(r.y / TILE), x1: Math.ceil((r.x + r.w) / TILE) - 1, y1: Math.ceil((r.y + r.h) / TILE) - 1 });
  function free(t) { tiles.delete(t.key); t.el.remove(); pool.give(t.ctx); pool.give(t.ground); pool.give(t.fresh); t.ctx = t.ground = t.fresh = t.adds = null; t.dirty = false; t.gone = true; }
  return {
    m, el, tiles, stale: false,
    /**
     * Loseta: { ctx: lo que se ve, null si aún no hay · ground: su papel · fresh: versión nueva sin enseñar ·
     *           dirty: hay que pintarla de nuevo · late: zona del mundo que cambió mientras se pintaba }
     */
    tile(x, y) {
      const key = `${x} ${y}`;
      let t = tiles.get(key);
      if (!t) {
        const box = document.createElement('div');
        box.style.cssText = `position:absolute;left:${x * TILE}px;top:${y * TILE}px;width:${TILE}px;height:${TILE}px;transform:scale(var(--bleed,1));visibility:hidden`;
        el.append(box);
        t = { key, x, y, el: box, ctx: null, ground: null, fresh: null, dirty: false, late: null, gone: false, m: [m[0], m[1], m[2], m[3], m[4] - x * TILE, m[5] - y * TILE] };
        tiles.set(key, t);
      }
      return t;
    },
    has: (x, y) => !!tiles.get(`${x} ${y}`)?.ctx,
    /** La loseta sin pintar más cercana al centro de r (px de la hoja), o null. inside(x, y): filtro opcional. */
    missing(r, inside) {
      const { x0, y0, x1, y1 } = cells(r), cx = (r.x + r.w / 2) / TILE - 0.5, cy = (r.y + r.h / 2) / TILE - 0.5;
      // Muy alejado de la cámara de la hoja harían falta millones: no la cubre, y no hay que recorrerlas.
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) return [Math.round(cx), Math.round(cy)];
      let best = null, near = Infinity;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        if (d < near && !this.has(x, y) && (!inside || inside(x, y))) { near = d; best = [x, y]; }
      }
      return best;
    },
    show(t, ctx) {
      if (ctx !== t.ctx) { pool.give(t.ctx); t.ctx = ctx; t.el.append(ctx.canvas); }
      t.el.style.visibility = '';
    },
    /** Suelta las losetas que no tocan r. */
    keep(r) { const c = cells(r); for (const t of [...tiles.values()]) if (t.x < c.x0 || t.x > c.x1 || t.y < c.y0 || t.y > c.y1) free(t); },
    drop() { for (const t of [...tiles.values()]) free(t); el.remove(); },
  };
}
