// Gesto sobre tarjetas: el ratón arrastra al moverse; dedo y lápiz, tras mantener un momento,
// para que desplazar la lista siga siendo natural. Mantener quieto abre el menú.
// Los toques los lleva tap.js.

const HOLD = 360, MENU = 620, SLOP = { mouse: 6, pen: 9, touch: 10 };

/**
 * source(el) → { el, data } | null     qué se coge al pulsar
 * ghost(data) → Element                lo que sigue al puntero
 * accepts(data, drop) → bool · onDrop(data, drop) · onMenu(src, { x, y }) · closeMenu()
 * onStart(data) · onEnd() · onHover(drop): tras pararse un momento sobre un destino · onEdge(): borde izquierdo
 */
export function createDrag(root, { source, ghost, accepts, onDrop, onMenu, closeMenu, onStart, onEnd, onHover, onEdge }) {
  let s = null;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const down = (e) => {
    if (s) { if (e.pointerId !== s.id) finish(false); return; }      // segundo dedo: se cancela
    if (e.button !== 0 || !e.isPrimary) return;
    const src = source(e.target);
    if (!src) return;
    s = { id: e.pointerId, type: e.pointerType || 'mouse', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, src, timers: [] };
    if (s.type !== 'mouse') s.timers.push(setTimeout(arm, HOLD), setTimeout(openMenu, MENU));
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
  };
  const arm = () => { s.armed = true; s.src.el.classList.add('lift'); navigator.vibrate?.(8); };
  const openMenu = () => { s.menu = true; s.src.el.classList.remove('lift'); onMenu(s.src, { x: s.x, y: s.y }); };

  const move = (e) => {
    if (e.pointerId !== s?.id) return;
    s.x = e.clientX; s.y = e.clientY;
    if (!s.ghost) {
      if (Math.hypot(s.x - s.x0, s.y - s.y0) < (SLOP[s.type] ?? 8)) return;
      if (s.type !== 'mouse' && !s.armed) return finish(false);
      start();
    }
    e.preventDefault();
  };
  function start() {
    s.timers.forEach(clearTimeout);
    if (s.menu) closeMenu();
    s.src.el.classList.remove('lift');
    s.ghost = ghost(s.src.data);
    root.append(s.ghost);
    root.classList.add('dragging');
    onStart?.(s.src.data);
    s.last = performance.now();
    tick();
  }
  function tick() {
    if (!s?.ghost) return;
    const now = performance.now(), dt = Math.min(40, now - s.last); s.last = now;
    s.ghost.style.transform = `translate3d(${s.x}px, ${s.y}px, 0)`;
    const under = document.elementFromPoint(s.x, s.y);
    target(under?.closest?.('[data-drop]'));
    const area = under?.closest?.('[data-scroll]');
    if (area) {
      const r = area.getBoundingClientRect(), edge = Math.min(72, r.height / 5);
      const v = s.y < r.top + edge ? s.y - r.top - edge : s.y > r.bottom - edge ? s.y - r.bottom + edge : 0;
      if (v) area.scrollTop += (v / edge) * dt * 0.9;
    }
    if (s.x < root.getBoundingClientRect().left + 20) onEdge?.();
    s.raf = requestAnimationFrame(tick);
  }
  function target(el) {
    const next = el && root.contains(el) && accepts(s.src.data, el.dataset.drop) ? el : null;
    if (next === s.over) return;
    s.over?.classList.remove('drop');
    clearTimeout(s.hover);
    s.over = next;
    s.ghost.classList.toggle('over', !!next);
    if (next) { next.classList.add('drop'); s.hover = setTimeout(() => onHover?.(next.dataset.drop), 650); }
  }
  const up = (e) => { if (e.pointerId === s?.id) finish(true); };
  const cancel = (e) => { if (e.pointerId === s?.id) finish(false); };

  function finish(commit) {
    const g = s;
    if (!g) return;
    s = null;
    g.timers.forEach(clearTimeout); clearTimeout(g.hover); cancelAnimationFrame(g.raf);
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel);
    g.src.el.classList.remove('lift');
    if (commit && (g.ghost || g.menu)) swallowClick();
    if (!g.ghost) return;
    root.classList.remove('dragging');
    g.over?.classList.remove('drop');
    const drop = commit ? g.over?.dataset.drop : null;
    const to = (drop ? g.over : g.src.el).getBoundingClientRect();
    const gone = () => g.ghost.remove();
    if (reduced() || !g.ghost.animate) gone();
    else {
      g.ghost.animate([{ transform: `translate3d(${g.x}px, ${g.y}px, 0)`, opacity: 1 }, { transform: `translate3d(${to.x + to.width / 2}px, ${to.y + to.height / 2}px, 0) scale(.4)`, opacity: 0 }],
        { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
      setTimeout(gone, 230);
    }
    onEnd?.();
    if (drop) onDrop(g.src.data, drop);
  }
  // El navegador puede mandar un clic al soltar: no debe abrir el dibujo.
  function swallowClick() {
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); off(); };
    const off = () => removeEventListener('click', stop, true);
    addEventListener('click', stop, true);
    setTimeout(off, 120);
  }

  root.addEventListener('pointerdown', down);
  root.addEventListener('touchmove', (e) => { if (s?.armed && e.cancelable) e.preventDefault(); }, { passive: false });
  // Si el contacto cambia de lápiz a dedo, su pointerup puede no llegar: el menú no debe abrirse solo.
  for (const t of ['touchend', 'touchcancel']) root.addEventListener(t, () => { if (s && s.type !== 'mouse' && !s.ghost) finish(s.menu); }, { passive: true });
  root.addEventListener('dragstart', (e) => e.preventDefault());
  return { get active() { return !!s?.ghost; }, get pressed() { return !!s && s.type !== 'mouse'; }, get taken() { return !!(s?.ghost || s?.menu); }, cancel: () => finish(false) };
}
