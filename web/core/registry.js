// Registros donde las funcionalidades enchufan tipos de elemento, pinceles, órdenes y preferencias.

import { intersects, inflate, union, transformRect, containsPoint } from './geom.js';

/**
 * Tipos de elemento. Un tipo es:
 * {
 *   draw(ctx, item, env)            dibuja en coordenadas del mundo (ctx ya transformado)
 *   bounds(item) → Rect             caja en el mundo, incluido el grosor
 *   transform(item, m, { size }) → item   nueva versión con la matriz aplicada; size: escalar también el grosor
 *   hit(item, x, y, tol) → bool     ¿toca el punto? tol en unidades del mundo
 *   composite?(item) → string       globalCompositeOperation (por defecto 'source-over')
 *   keyPoints?(item) → [[x, y]]     extremos, esquinas, centro: para ajustar
 *   outline?(item) → [[x, y]]       contorno o recorrido, para lazo y medidas
 *   warp?(item, fn) → item|null     deformación libre fn(x, y) → [x, y]; null si no se puede
 *   svg?(item, ctx) → string        marcado SVG en coordenadas del mundo
 * }
 * env = { zoom: píxeles de dispositivo por unidad, asset(id) → ImageBitmap|null, live: bool, exporting: bool }
 */
export function createKinds() {
  const map = new Map();
  const boundsCache = new WeakMap();
  const of = (item) => map.get(item.type);
  const empty = { x: 0, y: 0, w: 0, h: 0 };
  function bounds(item) {
    let b = boundsCache.get(item);
    if (b) return b;
    const k = of(item);
    if (!k) return empty;                              // su módulo aún no se registró: no se guarda
    try { b = k.bounds(item); } catch (err) { console.error(`[caja de ${item.type}]`, err); }
    if (!b || !Number.isFinite(b.x + b.y + b.w + b.h)) b = empty;   // un elemento dañado no puede parar el pintado
    boundsCache.set(item, b);
    return b;
  }
  return {
    register(type, kind) { map.set(type, kind); },
    get: (type) => map.get(type),
    has: (type) => map.has(type),
    bounds,
    boundsOf: (list) => { let r = null; for (const it of list) r = union(r, bounds(it)); return r; },
    draw(ctx, item, env) {
      const k = of(item);
      if (!k) return;
      ctx.save();
      try { k.draw(ctx, item, env); } catch (err) { console.error(`[dibujar ${item.type}]`, err); }
      ctx.restore();
    },
    composite: (item) => of(item)?.composite?.(item) ?? 'source-over',
    transform: (item, m, opts = { size: true }) => of(item)?.transform(item, m, opts) ?? item,
    warp: (item, fn) => of(item)?.warp?.(item, fn) ?? null,
    hit(item, x, y, tol) {
      if (!containsPoint(inflate(bounds(item), tol), x, y)) return false;
      return of(item)?.hit(item, x, y, tol) ?? false;
    },
    keyPoints(item) {
      const k = of(item);
      if (k?.keyPoints) return k.keyPoints(item);
      const b = bounds(item);
      return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [b.x + b.w / 2, b.y + b.h / 2]];
    },
    outline(item) {
      const k = of(item);
      if (k?.outline) return k.outline(item);
      const b = bounds(item);
      return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    },
    svg: (item, ctx) => of(item)?.svg?.(item, ctx) ?? '',
    intersects: (item, r) => intersects(bounds(item), r),
    transformRect,
  };
}

/**
 * Pinceles: { id, name, family, familyName, icon, mask?: bool, defaults: { size, opacity, smoothing }, presets?: number[], description }.
 * Los define features/ink; la rueda solo los lista.
 */
export function createBrushes(events) {
  const map = new Map();
  return {
    register(b) { map.set(b.id, b); events.emit('brushes:change'); },
    unregister(id) { map.delete(id); events.emit('brushes:change'); },
    get: (id) => map.get(id) ?? null,
    list: () => [...map.values()],
  };
}

/**
 * Órdenes: { id, title, group, keys?: ['ctrl+z'], when?: () => bool, run(arg) }.
 * Las teclas del usuario (prefs.keys[id]) mandan sobre las de fábrica.
 */
export function createCommands({ prefs, events }) {
  const map = new Map();
  const join = (ctrl, alt, shift, k) => [ctrl && 'ctrl', alt && 'alt', shift && 'shift', k].filter(Boolean).join('+');
  // Con tecla muerta o alfabeto no latino, la letra sale de la posición física.
  const keyName = (e) => {
    const k = e.key ?? '', code = /^(?:Key|Digit)(.)$/.exec(e.code ?? '')?.[1];
    return k === ' ' ? 'space' : (k === 'Dead' || (k.length === 1 && k > '\u024f')) && code ? code.toLowerCase() : k.toLowerCase();
  };
  const normalize = (e) => join(e.ctrlKey || e.metaKey, e.altKey, e.shiftKey, keyName(e));
  /** La combinación exacta y, para signos que en algunos teclados piden Mayús o AltGr, sin esas teclas. */
  function combosOf(e) {
    const k = keyName(e), ctrl = e.ctrlKey || e.metaKey, all = [normalize(e)];
    if (k.length !== 1 || k.toLowerCase() !== k.toUpperCase()) return all;
    if (e.shiftKey) all.push(join(ctrl, e.altKey, false, k));
    if (e.getModifierState?.('AltGraph') || (ctrl && e.altKey)) all.push(join(false, false, false, k));
    return all;
  }
  const keysOf = (c) => prefs.get('keys', {})[c.id] ?? c.keys ?? [];
  const run = (id, arg) => {
    const c = map.get(id);
    if (!c || (c.when && !c.when())) return false;
    try { c.run(arg); } catch (err) { console.error(`[orden ${id}]`, err); }
    return true;
  };
  const PRESSED = /^(?:range|checkbox|radio|button|submit|reset|color|file|image)$/;
  /** ¿Se está escribiendo ahí? Deslizadores y casillas no cuentan: los atajos siguen vivos tras tocarlos. */
  const typing = (t) => t instanceof HTMLElement && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && !PRESSED.test(t.type)));
  /** Teclas que el control con el foco necesita para manejarse. */
  function owned(e) {
    const t = e.target;
    if (!(t instanceof HTMLElement) || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (t.tagName === 'INPUT') return /^(?:Arrow|Home|End|Page| |Enter)/.test(e.key);
    return !!t.closest('[data-ui]') && t.matches(':focus-visible') && /^(?:Arrow|Home|End|Tab| |Enter)/.test(e.key);
  }
  window.addEventListener('keydown', (e) => {
    if (!e.key || e.isComposing || e.defaultPrevented || typing(e.target) || owned(e) || document.querySelector('dialog[open]')) return;
    for (const combo of combosOf(e)) for (const c of map.values()) {
      if (keysOf(c).includes(combo) && (!c.when || c.when())) { e.preventDefault(); run(c.id); return; }
    }
  });
  return {
    register(c) { map.set(c.id, c); events.emit('commands:change'); },
    get: (id) => map.get(id) ?? null,
    list: () => [...map.values()],
    keysOf, run, normalize, typing,
  };
}

/** Preferencias del dispositivo (localStorage). Evento 'prefs:change' { key, value }. */
export function createPrefs(events, storageKey = 'masmelo:prefs') {
  let data = {};
  try { data = JSON.parse(localStorage.getItem(storageKey) ?? '{}'); } catch { /* primera vez o almacenamiento bloqueado */ }
  const save = () => { try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch { /* sin espacio */ } };
  return {
    get: (key, fallback) => (key in data ? data[key] : fallback),
    set(key, value) { data[key] = value; save(); events.emit('prefs:change', { key, value }); },
    all: () => ({ ...data }),
    replace(next) { data = { ...next }; save(); events.emit('prefs:change', { key: '*', value: data }); },
  };
}
