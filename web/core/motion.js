// Movimiento de la cámara: inercia, viajes suaves y zoom de rueda. Cada paso depende del tiempo
// transcurrido, no del número de cuadros: se ve igual a 60 y a 120 Hz.

import { clamp } from './util.js';
import { MIN_ZOOM, MAX_ZOOM } from './view.js';

const GLIDE = 325;                 // ms en los que la inercia pierde el 63 % de la velocidad
const SLOWEST = 0.05, FASTEST = 9; // px/ms: por debajo no hay inercia; por encima se recorta
const WHEEL = 60;                  // ms en los que la rueda recorre el 63 % de lo que falta
const LONGEST = 100;               // un cuadro atascado no da un salto
const TAU = 2 * Math.PI;

const ease = (u) => 1 - (1 - u) ** 3;
/** Giro más corto, en (−π, π]. */
export const shortest = (a) => { const r = ((a % TAU) + TAU) % TAU; return r > Math.PI ? r - TAU : r; };

/**
 * Cámara intermedia entre a y b con avance u (0..1). El zoom avanza en escala logarítmica y el centro
 * lo acompaña: el punto que no se mueve en pantalla es el mismo todo el camino.
 */
export function between(a, b, u) {
  const k = Math.log(b.zoom / a.zoom), zoom = a.zoom * Math.exp(k * u);
  const f = Math.abs(k) < 1e-3 ? u : (1 / a.zoom - 1 / zoom) / (1 / a.zoom - 1 / b.zoom);
  return { cx: a.cx + (b.cx - a.cx) * f, cy: a.cy + (b.cy - a.cy) * f, zoom, rot: a.rot + shortest(b.rot - a.rot) * u };
}

/** animate(fn) llama a fn(ahora) en cada cuadro, antes de pintar, y devuelve cómo quitarla. */
export function createMotion({ view, events, animate, reduced = matchMedia('(prefers-reduced-motion: reduce)') }) {
  let run = null, mine = false, fresh = false;
  const waiting = [];

  function start(step, extra = {}) {
    stop();
    const me = run = { step, last: null, ...extra };
    me.off = animate((now) => {
      const dt = me.last == null ? 12 : clamp(now - me.last, 0, LONGEST);
      me.last = now; mine = true;
      let more = false;
      try { more = step(dt); } finally { mine = false; if (!more && run === me) stop(); }
    });
  }
  function stop() {
    const r = run; run = null; r?.off?.();
    if (waiting.length) queueMicrotask(() => { if (!run) for (const go of waiting.splice(0)) go(); });
  }
  const still = () => reduced.matches || document.hidden || fresh;

  /** Sigue desplazando al soltar. vx, vy: px de pantalla por ms. */
  function fling({ vx = 0, vy = 0 } = {}) {
    stop();
    const speed = Math.hypot(vx, vy);
    if (!(speed > SLOWEST) || still()) return;
    const cut = Math.min(1, FASTEST / speed);
    vx *= cut; vy *= cut;
    start((dt) => {
      const left = Math.exp(-dt / GLIDE), rest = Math.hypot(vx, vy) * left * GLIDE;
      const way = rest < 0.4 ? GLIDE : GLIDE * (1 - left);           // lo que queda ya no se ve: se recorre de una vez
      view.panBy(vx * way, vy * way);
      vx *= left; vy *= left;
      return rest >= 0.4;
    });
  }

  /** Lleva la cámara a { cx, cy, zoom, rot }; lo que falte no cambia. */
  function to(target, { ms = 280 } = {}) {
    const from = view.get(), goal = { ...from, ...target };
    goal.zoom = clamp(goal.zoom, MIN_ZOOM, MAX_ZOOM);
    const arrive = () => { mine = true; try { view.set(goal); } finally { mine = false; } };
    if (still() || !(ms > 0)) { stop(); arrive(); return; }
    let t = 0;
    start((dt) => {
      t += dt;
      if (t >= ms) { arrive(); return false; }
      view.set(between(from, goal, ease(t / ms)));
      return true;
    }, { arrive, targetZoom: goal.zoom });
  }

  /** Zoom de rueda: lo pedido se acumula y se alcanza suavemente con el punto bajo el cursor fijo. */
  function zoomBy(sx, sy, factor) {
    if (!(factor > 0)) return;
    if (still()) { stop(); view.zoomAt(sx, sy, factor); return; }
    const goal = clamp((run?.goal ?? view.zoom) * factor, MIN_ZOOM, MAX_ZOOM), pin = { sx, sy, at: view.toWorld(sx, sy) };
    if (run?.goal) { run.goal = goal; run.pin = pin; return; }
    start((dt) => {
      const { goal: z, pin: p } = run, gap = Math.log(z / view.zoom) * Math.exp(-dt / WHEEL), done = Math.abs(gap) < 5e-4;
      view.pin(...p.at, p.sx, p.sy, done ? z : z * Math.exp(-gap));
      return !done;
    }, { goal, pin });
  }

  // Otro movió la cámara (un dedo, abrir un dibujo): manda él.
  events.on('view:change', () => { if (!mine) stop(); });
  events.on('input:down', stop);
  events.on('doc:load', () => { stop(); fresh = true; requestAnimationFrame(() => { fresh = false; }); });   // un dibujo recién abierto aparece ya en su sitio
  document.addEventListener('visibilitychange', () => { if (document.hidden) { const r = run; stop(); r?.arrive?.(); } });

  return {
    fling, to, zoomBy, stop,
    get active() { return !!run; },
    /** Solo el movimiento en curso puede aportar un destino a la siguiente pulsación. */
    get targetZoom() { return run?.targetZoom ?? run?.goal ?? view.zoom; },
    /** Promesa: la cámara ya ha llegado o se ha parado. */
    idle: () => (run ? new Promise((go) => waiting.push(go)) : Promise.resolve()),
  };
}
