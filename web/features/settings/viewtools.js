// Herramientas de cámara, lectura de zoom y giro, pantalla completa, presentación y pantalla encendida.

import { clamp } from '../../core/util.js';
import { MIN_ZOOM, MAX_ZOOM } from '../../core/view.js';
import { prettyKey } from './keys.js';

const QUARTER = Math.PI / 2;
/** Ángulo equivalente en (−180°, 180°], en grados. */
export const degrees = (rad) => { let d = ((rad * 180) / Math.PI) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return Math.abs(d) < 0.05 ? 0 : d; };
export const zoomText = (z) => { const p = z * 100; return `${p < 10 ? p.toFixed(1).replace('.', ',') : Math.round(p)} %`; };
/** «150», «150 %», «1,5x» → factor de zoom, o NaN. */
export function parseZoom(text) {
  const t = text.trim().toLowerCase().replace(',', '.'), v = parseFloat(t);
  return v > 0 ? clamp(/[x×]$/.test(t) ? v : v / 100, MIN_ZOOM, MAX_ZOOM) : NaN;
}
const STEPS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 32];
/** Siguiente escalón de zoom en la dirección dada. */
export function nextZoom(z, dir) {
  if (dir > 0) return STEPS.find((s) => s > z * 1.01) ?? Math.min(MAX_ZOOM, z * 1.5);
  return [...STEPS].reverse().find((s) => s < z / 1.01) ?? Math.max(MIN_ZOOM, z / 1.5);
}

export function installViewTools(app) {
  const { ui, view, tools, style, prefs, events, commands, root, stage, doc } = app;
  const { h } = ui;
  ui.registerIcon('exit-fullscreen', '<path d="M9 4.500V9H4.500M19.500 9H15V4.500M15 19.500V15h4.500M4.500 15H9v4.500"/>');
  const middle = () => [view.w / 2, view.h / 2];

  // --- herramientas ---
  let s = null;
  const base = {
    menu: true, holdable: false, uses: {},
    activate() { stage.style.cursor = this.cursor; }, deactivate() { stage.style.cursor = ''; s = null; },
    onUp() { s = null; }, onCancel() { s = null; },
  };
  tools.register({
    ...base, id: 'pan', name: 'Mover el lienzo', icon: 'pan', cursor: 'grab', description: 'Arrastra para desplazar la vista',
    onDown(e) { s = { x: e.sx, y: e.sy }; },
    onMove(e) { if (s) { view.panBy(e.sx - s.x, e.sy - s.y); s = { x: e.sx, y: e.sy }; } },
  });
  tools.register({
    ...base, id: 'zoom', name: 'Zoom', icon: 'zoom', cursor: 'zoom-in', description: 'Arrastra arriba o a la derecha para acercar',
    onDown(e) { s = { x: e.sx, y: e.sy, wx: e.x, wy: e.y, zoom: view.zoom, moved: false }; },
    onMove(e) {
      if (!s) return;
      const dx = e.sx - s.x, dy = e.sy - s.y;
      if (!s.moved && Math.hypot(dx, dy) < 5) return;
      s.moved = true;
      view.pin(s.wx, s.wy, s.x, s.y, s.zoom * Math.exp((dx - dy) * 0.007));
    },
    onUp(e) { if (s && !s.moved) view.zoomAt(e.sx, e.sy, e.alt || e.shift ? 0.5 : 2); s = null; },
  });
  tools.register({
    ...base, id: 'rotate', name: 'Girar el lienzo', icon: 'rotate', cursor: 'grab', description: 'Arrastra alrededor del centro para girar la vista',
    onDown(e) { const [cx, cy] = middle(); s = { a: Math.atan2(e.sy - cy, e.sx - cx), rot: view.rot }; },
    onMove(e) {
      if (!s) return;
      const [cx, cy] = middle();
      if (Math.hypot(e.sx - cx, e.sy - cy) < 12) return;
      let rot = s.rot + Math.atan2(e.sy - cy, e.sx - cx) - s.a;
      if (e.shift) rot = Math.round(rot / (Math.PI / 12)) * (Math.PI / 12);
      else if (prefs.get('snapRotation', true)) { const q = Math.round(rot / QUARTER) * QUARTER; if (Math.abs(rot - q) < 0.05) rot = q; }
      view.rotateAt(cx, cy, rot - view.rot);
    },
  });
  // Repetir la tecla vuelve a la herramienta de la rueda.
  const toggleTool = (id) => () => (tools.active?.id === id ? style.sync() : tools.activate(id));
  // Viaje suave alrededor del centro. Pulsar otra vez a mitad de camino cuenta desde el destino.
  const travel = (target) => app.motion.to(target, { ms: 200 });
  const zoomStep = (dir) => () => travel({ zoom: nextZoom(app.motion.targetZoom, dir) });
  const turnTo = (rad) => view.rotateAt(...middle(), rad - view.rot);
  const group = 'Vista';
  commands.register({ id: 'tool.pan', title: 'Mover el lienzo', group, keys: ['h'], run: toggleTool('pan') });
  commands.register({ id: 'tool.zoom', title: 'Herramienta de zoom', group, keys: ['z'], run: toggleTool('zoom') });
  commands.register({ id: 'tool.rotate', title: 'Girar el lienzo', group, keys: ['r'], run: toggleTool('rotate') });
  commands.register({ id: 'view.in', title: 'Acercar', group, keys: ['ctrl++', 'ctrl+=', 'ctrl+shift++'], run: zoomStep(1) });
  commands.register({ id: 'view.out', title: 'Alejar', group, keys: ['ctrl+-'], run: zoomStep(-1) });
  commands.register({ id: 'view.upright', title: 'Enderezar la vista', group, run: () => travel({ rot: 0 }) });

  // --- lectura en la barra ---
  const zoomLabel = h('span'), rotLabel = h('small');
  const readout = h('button.view-readout', { type: 'button', title: 'Zoom y giro', 'aria-haspopup': 'dialog', onclick: () => openReadout() }, zoomLabel, rotLabel);
  ui.bar('end', readout, 40);
  const sync = () => {
    zoomLabel.textContent = zoomText(view.zoom);
    const d = Math.round(degrees(view.rot));
    rotLabel.textContent = d ? `${d}°` : ''; rotLabel.hidden = !d;
  };
  events.on('view:change', sync); sync();

  const keyText = (id) => { const c = commands.get(id), k = c && commands.keysOf(c)[0]; return k ? prettyKey(k) : ''; };
  function openReadout() {
    const field = h('input.field', { inputMode: 'decimal', value: zoomText(view.zoom), 'aria-label': 'Zoom' });
    const setZoom = (zoom) => travel({ zoom });
    const apply = () => { const z = parseZoom(field.value); if (Number.isFinite(z)) setZoom(z); field.value = zoomText(app.motion.targetZoom); };
    field.addEventListener('change', apply);
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { apply(); field.select(); } });
    const spin = ui.slider({
      label: 'Giro', min: -180, max: 180, step: 1, value: Math.round(degrees(view.rot)),
      format: (v) => `${Math.round(v)}°`, parse: (t) => parseFloat(t), oninput: (v) => turnTo((v * Math.PI) / 180),
    });
    const off = events.on('view:change', () => { if (document.activeElement !== field) field.value = zoomText(view.zoom); spin.setValue(Math.round(degrees(view.rot))); });
    const item = (ic, text, id) => h('button.menu-item', { type: 'button', onclick: () => commands.run(id) }, ui.icon(ic, 18), h('span.grow', {}, text), keyText(id) && h('kbd', {}, keyText(id)));
    ui.popover(readout, h('div.menu.view-menu', { role: 'group', 'aria-label': 'Zoom y giro' },
      h('div.view-zoom', {}, ui.iconButton('minus', 'Alejar', zoomStep(-1)), field, ui.iconButton('plus', 'Acercar', zoomStep(1))),
      h('div.view-presets', {}, [0.25, 0.5, 1, 2, 4].map((z) => h('button', { type: 'button', onclick: () => setZoom(z) }, `${z * 100} %`))),
      h('div.view-spin', {}, spin), h('hr'),
      item('zoom', 'Ver todo el dibujo', 'view.fit'),
      doc.settings.artboard && item('fullscreen', 'Ver la mesa de trabajo', 'artboard.fit'),
      item('rotate', 'Restablecer zoom y giro', 'view.reset')), { onClose: off });
  }

  // --- pantalla completa ---
  const canFull = !!document.documentElement.requestFullscreen && document.fullscreenEnabled !== false;
  const enterFull = async () => { try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { ui.toast('El navegador no permitió la pantalla completa'); } };
  const leaveFull = async () => { try { await document.exitFullscreen(); } catch { /* ya había salido */ } };
  const toggleFull = () => (document.fullscreenElement ? leaveFull() : enterFull());
  const fullButton = ui.iconButton('fullscreen', 'Pantalla completa', toggleFull);
  if (canFull) ui.bar('end', fullButton, 80);
  commands.register({ id: 'fullscreen', title: 'Pantalla completa', group, keys: ['f'], when: () => canFull, run: toggleFull });

  // --- presentación ---
  let show = null;
  const halo = h('div.present-halo', { hidden: true });
  const leave = h('button.present-exit', { type: 'button', 'data-ui': '', title: 'Salir de la presentación', 'aria-label': 'Salir de la presentación', hidden: true, onclick: () => stopPresent() }, ui.icon('close'));
  root.append(halo, leave);
  const follow = (e) => {
    if (!show || !prefs.get('presentHalo', true)) return;
    const r = root.getBoundingClientRect();
    halo.hidden = false;
    halo.style.left = `${e.clientX - r.left}px`; halo.style.top = `${e.clientY - r.top}px`;
    halo.classList.toggle('down', e.buttons > 0);
    clearTimeout(show.timer); show.timer = setTimeout(() => { halo.hidden = true; }, e.type === 'pointerup' && e.pointerType === 'touch' ? 250 : 1600);
  };
  const MOVES = ['pointerdown', 'pointermove', 'pointerup'];
  function present() {
    if (show) { stopPresent(); return; }
    ui.closePopover();
    show = { timer: 0, view: view.get(), hadFull: !!document.fullscreenElement };
    root.classList.add('ui-hidden', 'presenting'); leave.hidden = false;
    for (const t of MOVES) stage.addEventListener(t, follow, true);
    if (canFull && !show.hadFull && navigator.userActivation?.isActive !== false) enterFull();
    if (doc.settings.artboard) view.fit(doc.settings.artboard, 0);
  }
  function stopPresent() {
    if (!show) return;
    const before = show; show = null;
    clearTimeout(before.timer);
    for (const t of MOVES) stage.removeEventListener(t, follow, true);
    halo.hidden = leave.hidden = true;
    root.classList.remove('ui-hidden', 'presenting');
    if (doc.settings.artboard) view.set(before.view);
    if (!before.hadFull && document.fullscreenElement) leaveFull();
  }
  // Al entrar en pantalla completa cambia el tamaño: la página se vuelve a encajar.
  new ResizeObserver(() => { if (show && doc.settings.artboard) requestAnimationFrame(() => show && view.fit(doc.settings.artboard, 0)); }).observe(stage);
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    fullButton.replaceChildren(ui.icon(on ? 'exit-fullscreen' : 'fullscreen'));
    fullButton.setAttribute('aria-pressed', String(on));
    if (!on && show && !show.hadFull) stopPresent();
  });
  window.addEventListener('keydown', (e) => { if (show && e.key === 'Escape') { e.preventDefault(); stopPresent(); } });
  // Volver a mostrar la interfaz (cuatro dedos, tabulador) también termina la presentación.
  new MutationObserver(() => { if (show && !root.classList.contains('ui-hidden')) stopPresent(); }).observe(root, { attributes: true, attributeFilter: ['class'] });
  commands.register({ id: 'present', title: 'Modo presentación', group, keys: ['shift+f'], run: present });

  // --- pantalla encendida mientras se dibuja ---
  let lock = null, asking = false, idle = 0;
  const sleep = () => { lock?.release().catch(() => {}); lock = null; };
  async function awake() {
    if (!navigator.wakeLock || !prefs.get('wakeLock', true)) return;
    clearTimeout(idle); idle = setTimeout(sleep, 4 * 60000);
    if (lock || asking || document.hidden) return;
    asking = true;
    try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch { /* batería baja o sin permiso */ }
    asking = false;
  }
  events.on('input:down', awake);
  events.on('prefs:change', ({ key }) => { if (key === 'wakeLock' && !prefs.get('wakeLock', true)) sleep(); });

  return { present, stopPresent, toggleFull, canFull, openReadout, get presenting() { return !!show; } };
}
