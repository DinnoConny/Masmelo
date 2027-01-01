// Rueda de color alrededor de la de herramientas, que sigue a la vista y en uso. Sin caja ni disco: un arco
// de opciones, la carta que gira o los arcos HSL y RGB, sobre el dibujo algo aclarado.

import { h, icon } from '../../core/ui.js';
import { clamp, rgba, hexToRgb, rgbToHex } from '../../core/util.js';
import { parseColor, hexToHsl, hslToHex, luma, colorName } from './convert.js';
import { VIVID, FIRST, buildChart, renderChart, findColor, nearest, centreOf, outer } from './chart.js';
import { unitFor, optionsRadius, visible, facing, cornerFor } from './place.js';
import { createChartView } from './chart-view.js';
import { createArcs } from './arcs.js';
import { createCard } from './card.js';
import { isPen, landsAtTip, SLIM, sizeOf } from '../../core/contact.js';
import { press } from './press.js';
import * as ops from './palettes.js';

const DEG = Math.PI / 180, CLOSE_MS = 130, PALM_MS = 500;
const HSL = [{ name: 'Tono', max: 360, unit: '°' }, { name: 'Saturación', max: 100, unit: '%' }, { name: 'Luz', max: 100, unit: '%' }];
const RGB = [{ name: 'Rojo', max: 255, unit: '' }, { name: 'Verde', max: 255, unit: '' }, { name: 'Azul', max: 255, unit: '' }];
const steps = (n, fn) => Array.from({ length: n + 1 }, (_, i) => [i / n, fn(i / n)]);

const cells = buildChart(), REACH = outer(cells);
let sheet = null, redraw = 0;
const idle = (fn) => (window.requestIdleCallback ?? ((f) => setTimeout(f, 300)))(fn);
/** Imagen de la carta. Se guarda; a otra medida se estira la que hay y se rehace en un rato libre. */
export function chartSheet(unit, paper, ready) {
  const dpr = clamp(window.devicePixelRatio || 1, 1, 2), make = () => { sheet = { unit, dpr, paper, ...renderChart(cells, unit, dpr, paper) }; };
  if (!sheet || sheet.paper !== paper) { ++redraw; make(); }
  else if (sheet.dpr !== dpr || Math.abs(sheet.unit - unit) > 1) { const mine = ++redraw; idle(() => { if (mine === redraw) { make(); ready?.(sheet); } }); }
  return sheet;
}

export function createColorWheel(app, store, picker) {
  const { ui, style, prefs, events, root } = app;
  let live = null, penAt = -Infinity, hover = false, tipX = 0, tipY = 0;
  function noteTip(e) {
    if (!isPen(e)) return;
    hover = e.type === 'pointermove' && !e.buttons && !(e.pressure > 0);
    penAt = e.timeStamp; tipX = e.clientX; tipY = e.clientY;
  }
  const round = () => (app.features.wheel?.mode ?? 'wheel') === 'wheel';
  const toolWheel = () => (round() ? app.features.wheel?.center?.() ?? null : null);
  const paperColor = () => /^#/.test(app.doc.settings.background ?? '') ? app.doc.settings.background : '#ffffff';
  const warm = () => idle(() => { if (!sheet) chartSheet(unitFor(toolWheel()?.inner, innerWidth, innerHeight), paperColor()); });

  function open(target, { value, opacity, onInput, onChange, mode } = {}) {
    const bound = value == null && !onInput && !onChange;
    if (bound) { value = style.get().color; opacity = style.get().opacity; }
    const isEl = target instanceof Element, anchor = app.features.wheel?.anchor?.();
    const onWheel = !round() ? null : target?.inner != null ? target : target == null || target === anchor ? toolWheel() : null;
    const dialog = (isEl && target.closest('dialog')) || [...root.querySelectorAll('dialog[open]')].at(-1);
    const covered = !!dialog || (isEl && !!target.closest('.settings'));       // el dibujo está tapado: sin cuentagotas
    const host = dialog || (covered ? root : ui.layer);
    const box = isEl ? target.getBoundingClientRect() : target ? { left: target.x, right: target.x, top: target.y, bottom: target.y } : { left: 0, right: 0, top: 0, bottom: 0 };
    let centre = onWheel ?? { ...cornerFor(box, innerWidth, innerHeight, covered ? 0 : 56, covered ? null : toolWheel()), inner: 0 };
    ui.closePopover(); close(true);

    const before = { hex: parseColor(value ?? '') ?? '#22201f', opacity }, focused = document.activeElement;
    let hex = before.hex, alpha = opacity, hsl = hexToHsl(hex), raf = 0, view = null, now = null, card = null, unit = 0;
    const paper = paperColor(), dark = luma(paper) < 0.55;

    // ---- valor ----
    const send = () => { raf = 0; if (bound) style.set(alpha == null ? { color: hex } : { color: hex, opacity: alpha }); onInput?.(hex, alpha); };
    const later = () => { raf ||= requestAnimationFrame(send); };
    const flush = () => { if (raf) { cancelAnimationFrame(raf); send(); } };
    function change(next, nextHsl) {
      hex = next;
      const fresh = hexToHsl(hex);
      // Un gris o un extremo no tiene tono propio: se conserva el que había.
      hsl = nextHsl ?? [fresh[1] < 0.005 ? hsl[0] : fresh[0], fresh[2] <= 0.002 || fresh[2] >= 0.998 ? hsl[1] : fresh[1], fresh[2]];
      paint(); later();
    }
    const commit = () => { flush(); said.textContent = [findColor(cells, hex)?.code, colorName(hex), hex].filter(Boolean).join(', '); onChange?.(hex, alpha); };
    const choose = (c) => { change(c); commit(); };

    // ---- piezas ----
    const surface = h('div.cw-surface'), said = h('span.cw-said', { 'aria-live': 'polite' }), stageEl = h('div.cw-stage'), at = h('div.cw-at', {}, stageEl);
    const option = (id, title, face, onclick) => h('button.cw-option', { type: 'button', title, 'aria-label': title, dataset: { mode: id }, onclick }, face.startsWith('color-') || face === 'picker' ? icon(face, 22) : face);
    const options = [
      option('saved', 'Recientes y paletas', 'color-star', () => toggleCard()),
      option('chart', 'Carta de color', 'Carta', () => setMode('chart')), option('hsl', 'Tono, saturación y luz', 'HSL', () => setMode('hsl')), option('rgb', 'Rojo, verde y azul', 'RGB', () => setMode('rgb')),
      !covered && option('picker', 'Tomar un color del dibujo', 'picker', pickFromCanvas),
    ].filter(Boolean);
    const bar = h('div.cw-options', { role: 'group', 'aria-label': 'Modo de color' }, options);
    bar.addEventListener('mousedown', (e) => e.preventDefault());
    at.append(bar);
    // Sobre la rueda de herramientas el centro es su punto de color; en otro caso, uno propio.
    const dot = onWheel ? null : press(h('button.cw-dot-own', { type: 'button', title: 'Cerrar. Mantén pulsado para volver al color de antes', 'aria-label': 'Cerrar el color' }, h('i')), { tap: () => close(), hold: () => { alpha = before.opacity; choose(before.hex); } });
    if (dot) at.append(dot);
    const el = h('div.cw', { 'data-ui': '', role: 'dialog', 'aria-label': 'Color', class: `${dark ? 'on-dark' : ''} ${covered ? 'over' : ''}`, style: { '--cw-veil': rgba(paper, dark ? 0.62 : 0.58) } }, surface, h('div.cw-clip', {}, at), said);
    const front = h('div.cw-front', { 'data-ui': '', class: dark ? 'on-dark' : '' });

    async function pickFromCanvas() {
      close();
      const c = await picker.pick();
      if (!c) return;
      if (bound) style.set({ color: c });
      onInput?.(c, alpha); onChange?.(c, alpha); store.remember(c);
    }

    // ---- favoritos ----
    const favourites = () => (store.active()?.colors ?? []).map((c) => c && findColor(cells, c)).filter(Boolean);
    /** Mantener pulsada una celda la guarda en la paleta favorita, o la quita si ya estaba. */
    function favour(cell) {
      const p = store.active(), old = store.palettes(), i = p?.colors.indexOf(cell.hex) ?? -1, free = p?.colors.indexOf(null) ?? -1;
      if (i >= 0) store.setPalettes(ops.setColor(old, p.id, i, null));
      else if (free >= 0) store.setPalettes(ops.setColor(old, p.id, free, cell.hex));
      else { const id = store.newId(); store.setPalettes(ops.add(old, id, 'Favoritos', [cell.hex], 0)); store.setActive(id); }
      ui.toast(i >= 0 ? `${cell.code} ya no está en «${p.name}»` : `${cell.code} guardado en «${store.active().name}»`, { ms: 3000, action: 'Deshacer', run: () => { store.setPalettes(old); if (p) store.setActive(p.id); renew(); } });
      renew();
    }
    function renew() { if (live !== self) return; card?.render(); paint(); }
    function toggleCard(on = !card) {
      if (on === !!card) return;
      const star = options[0];
      star.setAttribute('aria-pressed', String(on));
      if (!on) { card.el.remove(); card = null; return; }
      card = createCard({ hex: () => hex, alpha: () => alpha ?? 1, choose, commit, setAlpha: (v) => { alpha = v; paint(); later(); }, changed: () => paint(), toast: ui.toast }, store, { before: before.hex, opacity: alpha != null && !(bound && onWheel) });
      front.append(card.el);
      const b = star.getBoundingClientRect(), all = options.map((o) => o.getBoundingClientRect()), w = card.el.offsetWidth;
      const x = centre.x <= innerWidth / 2 ? Math.max(...all.map((o) => o.right)) + 6 : Math.min(...all.map((o) => o.left)) - w - 6, fits = x >= 8 && x + w <= innerWidth - 8;
      card.el.classList.toggle('low', !fits);                          // sin sitio al lado, al otro extremo de la pantalla
      const end = Math.max(8, innerHeight - card.el.offsetHeight - 8);
      card.el.style.left = `${fits ? x : Math.max(8, (innerWidth - w) / 2)}px`;
      card.el.style.top = `${fits ? clamp(b.top - 8, 8, end) : centre.y < innerHeight / 2 ? end : 8}px`;
      card.paint();
    }

    // ---- modos ----
    const shown = (r, a) => { const x = centre.x + r * Math.cos(a), y = centre.y + r * Math.sin(a); return x > 18 && y > 18 && x < innerWidth - 18 && y < innerHeight - 18; };
    /** Gira lo justo para que una celda que no se ve quede a la vista. */
    function face(cell, smooth) {
      const { r, a } = centreOf(cell);
      if (shown(r * unit, a + view.turn)) return;
      const to = facing(centre, r * unit, innerWidth, innerHeight) - a;
      if (smooth) view.spinTo(to); else view.turn = to;
    }
    const builders = {
      chart() {
        const v = createChartView({
          cells, surface, centre: () => centre,
          tap(cell, r) {
            if (cell) { choose(cell.hex); face(cell, true); }
            else if (r > VIVID[0] - 0.1 && r < FIRST + 0.1) return;      // fallar por poco entre los anillos no cierra
            else if (card) toggleCard(false); else close();
          },
          hold: favour,
        });
        v.sync = () => { v.mark(findColor(cells, hex), favourites()); };
        v.layout = () => v.setSheet(chartSheet(unit, paper, (s) => { if (live === self && view === v) v.setSheet(s, unit); }), unit);
        v.start = () => { v.turn = prefs.get('color.turn', 0); face(findColor(cells, hex) ?? nearest(cells, hex)); };
        return v;
      },
      hsl: () => arcs(HSL, (i, v) => { const n = [...hsl]; n[i] = i ? v / 100 : Math.min(v, 359.9); change(hslToHex(...n), n); }, () => {
        const [H, S, L] = hsl;
        return [{ value: H, tint: hslToHex(H, 1, 0.5), stops: steps(24, (t) => hslToHex(t * 360, 1, 0.5)) }, { value: S * 100, stops: steps(8, (t) => hslToHex(H, t, clamp(L, 0.2, 0.8))) }, { value: L * 100, stops: steps(12, (t) => hslToHex(H, S, t)) }];
      }, () => {
        const [top, bottom, s] = ends(2.74 * unit), [t2, b2, s2] = ends(3.62 * unit), m = (t2 + b2) / 2, gap = Math.min(0.13, Math.abs(b2 - t2) * 0.1) * s2;
        return [{ r: 2.74 * unit, a0: top, a1: bottom }, { r: 3.62 * unit, a0: m - gap, a1: t2 }, { r: 3.62 * unit, a0: b2, a1: m + gap }];
      }),
      rgb: () => arcs(RGB, (i, v) => { const c = hexToRgb(hex); c[i] = v; change(rgbToHex(...c)); }, () =>
        hexToRgb(hex).map((v, i) => { const at = (t) => rgbToHex(...[0, 1, 2].map((k) => (k === i ? t * 255 : 0))); return { value: v, tint: at(Math.max(0.25, v / 255)), stops: steps(4, at) }; }), () => {
        const r = 2.86 * unit, [top, bottom] = ends(r), third = (top - bottom) / 3, gap = third * 0.13;
        return [0, 1, 2].map((i) => ({ r, a0: bottom + third * i + gap, a1: bottom + third * (i + 1) - gap }));
      }),
    };
    /** Extremos del tramo visible de radio r, el más alto en pantalla primero. */
    function ends(r) {
      const [m, w] = visible(centre, r, innerWidth, innerHeight, 34, 130 * DEG) ?? [facing(centre, r, innerWidth, innerHeight), 40 * DEG], a = m - w / 2, b = m + w / 2;
      return Math.sin(a) <= Math.sin(b) ? [a, b, 1] : [b, a, -1];
    }
    function arcs(channels, input, values, tracks) {
      const a = createArcs(channels, { input, commit });
      let from = null;
      return {
        el: a.el, sync: () => a.set(values(), hex), layout: () => a.layout(centre, tracks(), innerWidth, innerHeight), start() {}, stop() {}, wheel() {}, key: a.key,
        down(e) { if (a.down(e)) { try { surface.setPointerCapture(e.pointerId); } catch { /* puntero sintético */ } } else from = e; },
        move: a.move,
        up(e) { a.up(e); if (from?.pointerId === e.pointerId) { const d = Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY); from = null; if (d <= 8) { if (card) toggleCard(false); else close(); } } },
        cancel(e) { a.up(e); from = null; },
      };
    }
    const keepTurn = () => { view?.stop(); if (now === 'chart') prefs.set('color.turn', view.turn % (Math.PI * 2)); };
    function setMode(id) {
      if (id === now) return;
      keepTurn();
      now = id; prefs.set('color.mode', id);
      view = builders[id]();
      el.dataset.mode = id;
      for (const b of options) if (builders[b.dataset.mode]) b.setAttribute('aria-pressed', String(b.dataset.mode === id));
      stageEl.replaceChildren(view.el);
      view.layout(); view.start(); paint();
    }
    function paint() {
      view.sync();
      dot?.style.setProperty('--c', rgba(hex, alpha ?? 1));
      card?.paint();
    }
    function layout() {
      unit = unitFor(centre.inner, innerWidth, innerHeight);
      at.style.left = `${centre.x}px`; at.style.top = `${centre.y}px`;
      const r = optionsRadius(unit, centre.inner), [mid, w] = visible(centre, r, innerWidth, innerHeight, 34, 104 * DEG) ?? [facing(centre, r, innerWidth, innerHeight), 90 * DEG];
      const list = Math.cos(mid) < -0.2 ? [...options].reverse() : options, step = Math.min(26 * DEG, w / (list.length - 1));      // la estrella, siempre arriba
      list.forEach((b, i) => { const a = mid + (i - (list.length - 1) / 2) * step; b.style.left = `${r * Math.cos(a)}px`; b.style.top = `${r * Math.sin(a)}px`; });
    }

    // ---- entrada, abrir y cerrar ----
    const ac = new AbortController(), on = (node, type, fn, opts) => node.addEventListener(type, fn, { ...opts, signal: ac.signal });
    let blocked = false;                                              // el toque que cierra un menú no cierra también la rueda
    on(window, 'pointerdown', (e) => { blocked = !!root.querySelector('.popover'); noteTip(e); }, { capture: true });
    on(window, 'pointermove', noteTip, { capture: true, passive: true });
    const onKnob = (e) => e.target.closest?.('.cw-knob');
    on(el, 'mousedown', (e) => { if (!e.target.matches('input')) { e.preventDefault(); if (document.activeElement?.closest?.('.cw, .cw-front') && document.activeElement.matches('input')) document.activeElement.blur(); } });
    on(el, 'contextmenu', (e) => e.preventDefault());
    on(el, 'pointerdown', (e) => {
      if (blocked || (e.target !== surface && !onKnob(e))) return;
      // Una punta fina junto al último punto de vuelo no es la palma.
      const age = e.timeStamp - penAt, recent = age < PALM_MS;
      const distance = Math.hypot(e.clientX - tipX, e.clientY - tipY);
      const pen = isPen(e) || (hover && landsAtTip(e, age, distance)) ||
        (e.pointerType === 'touch' && recent && sizeOf(e) <= SLIM && distance <= 24);
      if (pen) hover = false;
      if (e.pointerType === 'touch' && recent && !pen) return;
      if (now === 'chart' && Math.hypot(e.clientX - centre.x, e.clientY - centre.y) > REACH * unit + 12) { close(); return; }
      view.down(e, pen);
    });
    on(el, 'pointermove', (e) => view.move(e)); on(el, 'pointerup', (e) => view.up(e));
    on(surface, 'pointerleave', () => view.leave?.());
    on(el, 'pointercancel', (e) => view.cancel(e)); on(el, 'lostpointercapture', (e) => view.cancel(e));
    on(surface, 'wheel', (e) => view.wheel(e), { passive: false });
    on(el, 'keydown', (e) => view.key?.(e));
    on(window, 'keydown', (e) => {
      if (e.key !== 'Escape' || root.querySelector('.popover') || e.target.closest?.('.cw input, .cw-front input')) return;
      e.preventDefault(); e.stopPropagation();
      if (card) toggleCard(false); else close();
    }, { capture: true });
    const size = [innerWidth, innerHeight];
    on(window, 'resize', () => { if (innerWidth !== size[0] || (innerHeight !== size[1] && !document.activeElement?.closest?.('.cw, .cw-front'))) close(true); });
    const offs = [
      events.on('style:change', (s) => { if (bound && !raf && s.color && (s.color !== hex || s.opacity !== alpha)) { alpha = s.opacity; hex = s.color; hsl = hexToHsl(hex); paint(); } }),
      events.on('tool:change', () => { if (app.tools.active?.id === 'picker') close(); }),
      events.on('wheel:move', (c) => { if (onWheel && c) { centre = c; layout(); view.layout(); view.sync(); } }),
      events.on('doc:load', () => close(true)),
    ];
    const self = live = {
      el,
      close(instant) {
        if (live !== self) return;
        const typed = card?.typed();
        live = null;
        if (typed && typed !== hex) choose(typed); else flush();
        keepTurn(); ac.abort(); offs.forEach((off) => off?.());
        if (hex !== before.hex) store.remember(hex);
        const inside = el.contains(document.activeElement) || front.contains(document.activeElement);
        el.classList.add('closing'); root.classList.remove('color-open'); front.remove();
        if (instant) el.remove(); else setTimeout(() => el.remove(), CLOSE_MS);
        if (inside && focused?.isConnected) focused.focus({ preventScroll: true });
        events.emit('color:close');
      },
    };
    host.append(el); (dialog || root).append(front);
    if (onWheel) root.classList.add('color-open');
    layout();
    const first = mode ?? prefs.get('color.mode', 'chart');
    setMode(builders[first] ? first : 'chart');
    if (first === 'palettes') toggleCard(true);
    if (!(focused?.isContentEditable || /^(INPUT|TEXTAREA)$/.test(focused?.tagName))) (now === 'chart' ? view.el : options[0]).focus({ preventScroll: true });
    events.emit('color:open');
    return self;
  }
  function close(instant) { live?.close(instant === true); }
  return { open, close, warm, get isOpen() { return !!live; } };
}
