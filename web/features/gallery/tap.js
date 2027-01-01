// Toques con lápiz o dedo. Un lápiz tiembla al apoyarse y el navegador lo toma por un
// desplazamiento: anula el puntero y no hay clic. Además, en Firefox para Android el mismo contacto
// puede cambiar de lápiz a dedo a mitad. Aquí manda la distancia recorrida, con punteros y con touch.

const SLOP = 16, LONG = 600, ECHO = 700;

/** blocked() → true si el contacto ya es otra cosa (arrastre o menú). onTap(): se ha reconocido un toque. */
export function createTap(root, { blocked = () => false, onTap } = {}) {
  let t = null, echo = null, own = false;
  const far = (x, y) => { if (t && Math.hypot(x - t.x, y - t.y) > SLOP) t = null; };

  function begin(target, x, y) {
    const button = target.closest?.('button'), scroller = target.closest?.('[data-scroll]');
    t = button && !button.disabled ? { button, x, y, at: performance.now(), scroller, top: scroller?.scrollTop ?? 0 } : null;
  }
  function end(x, y) {
    far(x, y);
    const g = t; t = null;
    if (!g || performance.now() - g.at > LONG || Math.abs((g.scroller?.scrollTop ?? 0) - g.top) > SLOP || !g.button.isConnected || blocked()) return;
    echo = { x, y, until: performance.now() + ECHO };
    onTap?.();
    own = true;
    g.button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, detail: 1, clientX: x, clientY: y }));
    own = false;
  }
  const echoing = () => echo && performance.now() < echo.until;

  const contact = (e) => e.pointerType !== 'mouse' && e.isPrimary;
  root.addEventListener('pointerdown', (e) => { if (contact(e) && !e.button) begin(e.target, e.clientX, e.clientY); }, true);
  root.addEventListener('pointermove', (e) => { if (contact(e)) far(e.clientX, e.clientY); }, true);
  root.addEventListener('pointerup', (e) => { if (contact(e)) end(e.clientX, e.clientY); }, true);
  root.addEventListener('touchstart', (e) => {
    const p = e.changedTouches[0];
    if (e.touches.length > 1) t = null; else if (!t) begin(e.target, p.clientX, p.clientY);
  }, { capture: true, passive: true });
  root.addEventListener('touchmove', (e) => { const p = e.changedTouches[0]; far(p.clientX, p.clientY); }, { capture: true, passive: true });
  root.addEventListener('touchend', (e) => {
    const p = e.changedTouches[0];
    if (t) end(p.clientX, p.clientY);
    if (echoing() && e.cancelable) e.preventDefault();       // el clic ya se ha dado
  }, { capture: true, passive: false });
  // Si aun así llega el clic del navegador, caería sobre lo que acaba de aparecer debajo.
  window.addEventListener('click', (e) => {
    if (own || !echoing() || Math.hypot(e.clientX - echo.x, e.clientY - echo.y) > 40) return;
    echo = null; e.stopPropagation(); e.preventDefault();
  }, true);
}
