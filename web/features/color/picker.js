// Cuentagotas: un aro con el color tocado arriba y el actual abajo. Se elige al levantar.

import { h, icon } from '../../core/ui.js';
import { rgbToHex, luma } from './convert.js';

const RING = 44, WIDTH = 15;

/** Parche para el estilo a partir de lo tocado. Con copyStyle manda el elemento de encima. */
export function pickPatch({ sample, item, alpha, copyStyle }) {
  if (copyStyle && item?.color) {
    const patch = { color: item.color, opacity: item.opacity ?? 1 };
    if (item.type === 'stroke') Object.assign(patch, { tool: 'brush', brush: item.brush, size: item.size, smoothing: item.smoothing });
    return patch;
  }
  return alpha ? { color: sample.hex, opacity: sample.opacity } : { color: sample.hex };
}

export function installPicker(app, { onPick }) {
  const { view, scene, stage, doc, kinds, prefs, ui, style, tools } = app;
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  probe.canvas.width = probe.canvas.height = 1;
  let at = null, sample = null, pending = null, previous = null, lastSlot = 0;

  // Se copia el píxel a un canvas propio: leer directamente el de la escena lo sacaría de la GPU.
  function read(names, sx, sy) {
    probe.clearRect(0, 0, 1, 1);
    for (const name of names) {
      const c = stage.querySelector(name);
      const x = Math.floor(sx * scene.dpr), y = Math.floor(sy * scene.dpr);
      if (c && x >= 0 && y >= 0 && x < c.width && y < c.height) probe.drawImage(c, x, y, 1, 1, 0, 0, 1, 1);
    }
    return probe.getImageData(0, 0, 1, 1).data;
  }
  function sampleAt(sx, sy) {
    if (prefs.get('picker.alpha', false)) {
      const [r, g, b, a] = read(['.cv-base'], sx, sy);
      if (a > 2) return { hex: rgbToHex(r, g, b), opacity: Math.round((a / 255) * 100) / 100 };
    }
    const [r, g, b] = read(['.cv-paper', '.cv-base'], sx, sy);
    return { hex: rgbToHex(r, g, b), opacity: 1 };
  }
  function topItem(x, y) {
    for (const layer of [...doc.layers].reverse()) {
      if (!layer.visible) continue;
      const list = doc.list(layer.id);
      for (let i = list.length - 1; i >= 0; i--) if (kinds.hit(list[i], x, y, 4 / view.zoom)) return list[i];
    }
    return null;
  }

  function track(ev) { at = ev; sample = sampleAt(ev.sx, ev.sy); scene.touchOverlay(); }
  function paint(ctx) {
    if (!at || !sample) return;
    const { sx, sy } = at, current = style.get().color;
    ctx.lineWidth = WIDTH + 4; ctx.strokeStyle = 'rgba(20,20,20,.55)';
    ctx.beginPath(); ctx.arc(sx, sy, RING, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = WIDTH + 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.lineWidth = WIDTH - 1.5;
    ctx.strokeStyle = sample.hex; ctx.beginPath(); ctx.arc(sx, sy, RING, Math.PI, 0); ctx.stroke();
    ctx.strokeStyle = current; ctx.beginPath(); ctx.arc(sx, sy, RING, 0, Math.PI); ctx.stroke();
    const cross = () => { ctx.beginPath(); for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(sx + x * 4, sy + y * 4); ctx.lineTo(sx + x * 13, sy + y * 13); } ctx.stroke(); };
    ctx.lineCap = 'round';
    ctx.lineWidth = 3.5; ctx.strokeStyle = luma(sample.hex) > 0.5 ? 'rgba(255,255,255,.7)' : 'rgba(0,0,0,.5)'; cross();
    ctx.lineWidth = 1.5; ctx.strokeStyle = luma(sample.hex) > 0.5 ? '#1f1f1e' : '#fff'; cross();
  }

  // Opciones mientras la herramienta está activa.
  const option = (key, ic, text, title) => {
    const b = h('button.c-opt', { type: 'button', title, 'aria-pressed': String(prefs.get(key, false)), onclick: () => {
      const v = !prefs.get(key, false);
      prefs.set(key, v); b.setAttribute('aria-pressed', String(v));
    } }, icon(ic, 18), text);
    return b;
  };
  const bar = h('div.c-pickbar', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Cuentagotas', hidden: true },
    option('picker.alpha', 'color-alpha', 'Con opacidad', 'Toma también la opacidad, sin mezclar con el papel'),
    option('picker.style', 'color-copy-style', 'Estilo completo', 'Copia también pincel, tamaño y suavizado'),
    ui.iconButton('close', 'Cancelar', () => cancel()));
  ui.layer.append(bar);

  const settle = (value) => { const p = pending; pending = null; p?.(value); };
  function leave() {
    const back = previous; previous = null;
    if (tools.active?.id !== 'picker') return;
    if (style.get().tool === 'picker') style.select(lastSlot);
    else if (back && tools.get(back)) tools.activate(back);
    else style.sync();
  }
  function cancel() { leave(); settle(null); }

  function commit(ev) {
    track(ev);
    const got = sample;
    if (pending) { settle(got.hex); leave(); return; }
    const copyStyle = prefs.get('picker.style', false);
    const patch = pickPatch({ sample: got, item: copyStyle ? topItem(ev.x, ev.y) : null, alpha: prefs.get('picker.alpha', false), copyStyle });
    const target = style.get().tool === 'picker' ? lastSlot : style.index;
    style.setSlot(target, patch);
    leave();
    onPick(patch.color);
  }

  app.events.on('style:change', (s) => { if (s.tool !== 'picker') lastSlot = style.index; });
  if (style.get().tool !== 'picker') lastSlot = style.index;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tools.active?.id === 'picker') { e.preventDefault(); cancel(); }
  });

  tools.register({
    id: 'picker', name: 'Cuentagotas', icon: 'picker', menu: true, holdable: false,
    description: 'Toca el dibujo para tomar su color',
    uses: { size: false, opacity: false, smoothing: false, color: true },
    activate() { bar.hidden = false; scene.overlay('90-picker', paint); },
    deactivate() {
      bar.hidden = true; at = null; scene.overlay('90-picker', null);
      // Si otra herramienta toma el relevo, la petición en curso se cancela.
      if (pending) queueMicrotask(() => { if (tools.active?.id !== 'picker') settle(null); });
    },
    onHover: track, onDown: track, onMove: track, onUp: commit,
    onCancel() { at = null; scene.touchOverlay(); },
  });

  return {
    /** Activa el cuentagotas y espera un color. null si se cancela. */
    pick() {
      settle(null);
      if (tools.active?.id !== 'picker') previous = tools.active?.id ?? null;
      tools.activate('picker');
      return new Promise((resolve) => { pending = resolve; });
    },
    cancel, sampleAt, topItem,
  };
}
