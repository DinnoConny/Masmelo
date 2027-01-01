// Dónde estás, según la dirección: «/» es la galería, «#f=<id>» una carpeta, «#trash» los
// eliminados y «#d=<id>» un dibujo. Atrás siempre sube un nivel: dibujo → galería, carpeta → su madre.

import { ALL, TRASH, inFolder } from './screen-model.js';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const drawing = (id) => ({ type: 'drawing', id });
export const isDrawing = (r) => r.type === 'drawing';
export const sameRoute = (a, b) => a.type === b.type && a.id === b.id;

export function parseRoute(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, '')), d = p.get('d'), f = p.get('f');
  return ID.test(d ?? '') ? drawing(d) : ID.test(f ?? '') ? inFolder(f) : p.has('trash') ? TRASH : ALL;
}
export const formatRoute = (r) => ({ drawing: `#d=${r.id}`, folder: `#f=${r.id}`, trash: '#trash' })[r.type] ?? '';

/**
 * parent(ruta) → la de arriba · guard() → true si Atrás solo ha cerrado una ventana
 * onRoute(ruta, info) → promesa. info: { back, fresh, … }. fresh: dibujo nuevo que aún no se ha guardado.
 * Cada entrada del historial guarda cuántas nuestras tiene debajo.
 */
export function createRouter({ win = window, parent, guard = () => false, onRoute }) {
  const { history, location } = win;
  const read = (n) => { const s = history.state; return { route: parseRoute(location.hash), n: s?.masmelo ?? n, fresh: s?.fresh ?? null }; };
  let now = read(0), expected = null;

  function put(how, route, n, fresh = null) {
    history[`${how}State`]({ masmelo: n, ...(fresh && { fresh }) }, '', location.pathname + location.search + formatRoute(route));
    now = { route, n, fresh };
  }
  const tell = (info) => onRoute(now.route, { fresh: now.fresh, ...info });

  /** Retrocede en el historial. Si el navegador no responde, se cambia la dirección en el sitio. */
  const rewind = (steps, route, info) => new Promise((done) => {
    clearTimeout(expected?.timer);
    const give = () => { expected = null; put('replace', route, Math.max(0, now.n - steps)); done(tell(info)); };
    expected = { route, info, done, timer: setTimeout(give, 600) };
    history.go(-steps);
  });

  function go(route, { replace = false, fresh = null, ...info } = {}) {
    const from = now.route;
    if (!sameRoute(route, from)) {
      if (route.type === 'all' && now.n > 0 && !replace) return rewind(now.n, route, info);
      const sideways = isDrawing(from) || (!isDrawing(route) && now.n > 0 && !sameRoute(parent(route), from));
      if (replace || sideways) put('replace', route, now.n, fresh); else put('push', route, now.n + 1, fresh);
    }
    return tell(info);
  }
  function up() {
    if (expected) return null;                       // ya se está yendo: otro toque no debe salir de la aplicación
    const to = parent(now.route);
    if (now.n > 0) return new Promise((done) => {
      clearTimeout(expected?.timer);
      expected = { up: true, done, timer: setTimeout(() => { expected = null; put('replace', to, now.n - 1); done(tell({ back: true })); }, 600) };
      history.back();
    });
    put('replace', to, 0);
    return tell({ back: true });
  }

  function onPop() {
    const before = now, wait = expected;
    now = read(before.n + 1);                       // sin estado: alguien ha escrito la dirección a mano
    if (!Number.isInteger(history.state?.masmelo)) put('replace', now.route, now.n);
    expected = null; clearTimeout(wait?.timer);
    if (wait?.route) {
      if (!sameRoute(wait.route, now.route)) put('replace', wait.route, now.n);
      return wait.done(tell(wait.info));
    }
    const back = now.n < before.n;
    if (back && guard()) { put('push', before.route, now.n + 1, before.fresh); return wait?.done(); }
    // De un dibujo no se vuelve a otro, aunque se haya llegado escribiendo la dirección.
    if (back && isDrawing(before.route) && isDrawing(now.route)) return Promise.resolve(up()).then(wait?.done);
    if (now.n === before.n - 1 && !isDrawing(before.route)) {
      const want = parent(before.route);
      if (!sameRoute(want, now.route)) {
        if (want.type === 'all' && now.n) return rewind(now.n, want, { back: true }).then(wait?.done);
        if (now.n) put('replace', want, now.n); else put('push', want, 1);
      }
    }
    const done = tell({ back });
    wait?.done(done);
  }
  win.addEventListener('popstate', onPop);

  // Quien entra por un enlace directo no tiene la galería detrás: se pone con su primer toque,
  // porque los navegadores saltan al ir atrás las entradas que nadie ha tocado.
  const ground = () => {
    win.removeEventListener('pointerup', ground, true); win.removeEventListener('keydown', ground, true);
    if (now.n || now.route.type === 'all') return;
    const { route, fresh } = now;
    put('replace', ALL, 0); put('push', route, 1, fresh);
  };
  win.addEventListener('pointerup', ground, true); win.addEventListener('keydown', ground, true);

  return {
    get route() { return now.route; },
    start: () => { put('replace', now.route, now.n, now.fresh); return tell({ first: true }); },
    go, up,
    /** Cambia la dirección sin moverse: el dibujo abierto es otro, o el nuevo ya está guardado. */
    swap: (route) => put('replace', route, now.n),
    stop: () => { win.removeEventListener('popstate', onPop); win.removeEventListener('pointerup', ground, true); win.removeEventListener('keydown', ground, true); clearTimeout(expected?.timer); },
  };
}

/** Ventana de mentira con su historial, para tener varias aplicaciones en una misma página (pruebas). */
export function memoryWindow(hash = '') {
  const stack = [{ state: null, hash }], subs = new Map();
  let at = 0;
  const entry = (state, url) => ({ state: structuredClone(state), hash: /#.*$/.exec(url)?.[0] ?? '' });
  const go = (d) => setTimeout(() => { if (d && stack[at + d]) { at += d; for (const fn of subs.get('popstate') ?? []) fn(); } });
  return {
    location: { pathname: '/', search: '', get hash() { return stack[at].hash; } },
    history: {
      get state() { return stack[at].state; }, get length() { return stack.length; },
      pushState(state, _, url) { stack.splice(++at, Infinity, entry(state, url)); }, replaceState(state, _, url) { stack[at] = entry(state, url); },
      go, back: () => go(-1), forward: () => go(1),
    },
    addEventListener: (type, fn) => subs.set(type, [...(subs.get(type) ?? []), fn]),
    removeEventListener: (type, fn) => subs.set(type, (subs.get(type) ?? []).filter((f) => f !== fn)),
  };
}
