// Prueba del lápiz: una hoja a pantalla completa que registra los eventos del navegador y los envía
// al servidor para saber por qué se pierde un trazo. No incluye ningún dibujo.

import { createRecorder, FIELDS } from './recorder.js';

const KEY = 'pen-log';
const STEPS = [
  ['Haz 5 líneas rápidas', 'Largas y de un solo gesto, como al tachar. Si salen puntos o cortes, sigue: eso es lo que se registra.'],
  ['Haz 5 líneas lentas', 'Empieza cada una muy suave y termina apretando fuerte.'],
  ['Haz 5 líneas con el lápiz inclinado', 'Cada una con una inclinación distinta, hasta casi tumbarlo, y hacia lados distintos.'],
];

export function install(app) {
  const { ui, root, commands } = app, { h } = ui;
  let close = null;

  function open() {
    if (close) return;
    ui.closePopover();
    const canvas = h('canvas.penlog-pad', { 'aria-label': 'Hoja de prueba' }), ctx = canvas.getContext('2d');
    const title = h('h2'), text = h('p.muted'), status = h('p.penlog-status', { role: 'status' });
    const next = h('button.btn', { type: 'button', onclick: () => show(step + 1) }, 'Siguiente');
    const sendButton = h('button.btn', { type: 'button', onclick: () => send() }, 'Enviar registro');
    const el = h('div.penlog', { 'data-ui': '', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Prueba del lápiz', tabIndex: -1, onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); } },
      canvas, h('div.penlog-head', {}, h('div.grow', {}, title, text, status), ui.iconButton('close', 'Cerrar', () => close())),
      h('div.penlog-foot', {}, next, sendButton));
    const rec = createRecorder((t) => t === canvas), before = document.activeElement, began = new Date().toISOString();
    let step = -1, sending = false;

    function size() {
      const k = devicePixelRatio || 1;
      canvas.width = innerWidth * k; canvas.height = innerHeight * k;
      ctx.scale(k, k); ctx.lineCap = 'round'; ctx.strokeStyle = ctx.fillStyle = '#f1f0ee';
    }
    function show(i) {
      step = i;
      [title.textContent, text.textContent] = STEPS[i];
      status.textContent = `${i + 1} de ${STEPS.length}`;
      const end = i === STEPS.length - 1;
      next.hidden = end; next.classList.toggle('primary', !end); sendButton.classList.toggle('primary', end);
      rec.mark(`paso ${i + 1}`);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
    }
    // Mismas condiciones que el lienzo: captura del puntero y toques sin acción del navegador.
    const lines = new Map();
    canvas.addEventListener('pointerdown', (e) => {
      try { canvas.setPointerCapture(e.pointerId); } catch { /* puntero sintético */ }
      lines.set(e.pointerId, [e.clientX, e.clientY]);
      ctx.beginPath(); ctx.arc(e.clientX, e.clientY, 2, 0, 7); ctx.fill();
    });
    canvas.addEventListener('pointermove', (e) => {
      const at = lines.get(e.pointerId);
      if (!at) return;
      ctx.lineWidth = 1 + 5 * (e.pressure || 0);
      ctx.beginPath(); ctx.moveTo(...at); ctx.lineTo(e.clientX, e.clientY); ctx.stroke();
      lines.set(e.pointerId, [e.clientX, e.clientY]);
    });
    for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (e) => lines.delete(e.pointerId));
    for (const t of ['touchstart', 'touchmove']) canvas.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    async function send() {
      if (sending) return;
      if (!rec.rows.some((r) => r[0] === 'pd' && r.at(-1))) { status.textContent = 'Todavía no hay nada: dibuja primero.'; return; }
      sending = true; sendButton.disabled = true; status.textContent = 'Enviando…';
      const value = {
        version: 1, began, sent: new Date().toISOString(), userAgent: navigator.userAgent, dpr: devicePixelRatio, screen: [screen.width, screen.height], window: [innerWidth, innerHeight],
        maxTouchPoints: navigator.maxTouchPoints, supports: { raw: 'onpointerrawupdate' in window, coalesced: 'getCoalescedEvents' in PointerEvent.prototype, predicted: 'getPredictedEvents' in PointerEvent.prototype, altitude: 'altitudeAngle' in PointerEvent.prototype },
        fields: FIELDS, dropped: rec.dropped, rows: rec.rows,
      };
      try {
        const res = await fetch(`/api/kv/${KEY}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value }), credentials: 'same-origin', signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(`error ${res.status}`);
        close?.();
        ui.toast('Registro enviado. Gracias.');
      } catch (err) {
        console.error('[registro del lápiz]', err);
        status.textContent = 'No se pudo enviar. Revisa la conexión y vuelve a intentarlo.';
      } finally { sending = false; sendButton.disabled = false; }
    }

    close = () => { rec.stop(); removeEventListener('resize', size); el.remove(); close = null; before?.focus?.(); };
    root.append(el); size(); addEventListener('resize', size);
    rec.start(); show(0); el.focus();
  }

  commands.register({ id: 'penlog.open', title: 'Probar el lápiz y enviar un registro', group: 'Ayuda', run: open });
  app.features.settings?.addSection?.({
    id: 'penlog', tab: 'Lápiz', order: 90, title: 'Prueba del lápiz',
    render: () => h('div.settings-stack', {}, h('p.settings-note', {}, 'Si el lápiz falla, haz unas líneas de prueba y envía el registro. Solo lleva los datos de esas líneas, ningún dibujo tuyo.'),
      h('div.settings-actions', {}, h('button.btn', { type: 'button', onclick: open }, 'Abrir la prueba'))),
  });
  if (new URLSearchParams(location.search).has('penlog')) app.events.on('app:ready', open);
  return { open, get isOpen() { return !!close; } };
}
