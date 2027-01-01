// Piezas de interfaz compartidas. Todo lo que flota sobre el lienzo lleva data-ui para que
// la entrada del lienzo lo ignore.

import { clamp } from './util.js';
import { icons } from './icons.js';

/** h('button.btn', { onclick, title, style: {…} }, hijo, 'texto', [más]) */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'style' && typeof v === 'object') { for (const [p, val] of Object.entries(v)) p.startsWith('--') ? el.style.setProperty(p, val) : (el.style[p] = val); }
    else if (k === 'class') el.className = `${el.className} ${v}`.trim();
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && !['list', 'form', 'role'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => { if (Array.isArray(c)) c.forEach(add); else if (c != null && c !== false) el.append(c); };
  children.forEach(add);
  return el;
}

/** Icono SVG propio. name de core/icons.js o registrado con ui.registerIcon. */
export function icon(name, size = 20) {
  const el = document.createElement('span');
  el.className = 'icon'; el.setAttribute('aria-hidden', 'true');
  el.style.width = el.style.height = `${size}px`;
  el.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name] ?? icons.dot}</svg>`;
  return el;
}

export function createUI({ root, prefs, events }) {
  const top = h('header.topbar', { 'data-ui': '' }, h('div.bar-start'), h('div.bar-center'), h('div.bar-end'));
  const layer = h('div.ui-layer');
  const toasts = h('div.toasts', { 'data-ui': '', role: 'status', 'aria-live': 'polite' });
  root.append(top, layer, toasts);
  /** Donde cuelga lo que va encima de todo: el último diálogo abierto (fuera de él quedaría detrás e inerte) o la raíz. */
  const front = () => [...root.querySelectorAll('dialog[open]')].at(-1) ?? root;
  function hostToasts() {
    const host = front();
    if (toasts.parentNode !== host) host.append(toasts);
    toasts.style.position = host === root ? '' : 'fixed';
    if (host !== root) host.addEventListener('close', hostToasts, { once: true });
  }
  const panels = new Map(), fits = new Set();
  let openPopover = null;
  // Un solo panel de la barra derecha, incluso al recuperar posiciones de sesiones anteriores.
  function closeRightPanels(except) {
    if (openPopover?.anchor?.closest?.('.bar-end')) closePopover();
    for (const [id, p] of panels) {
      if (id !== except && p.right && p.open) p.toggle(false);
    }
  }
  new ResizeObserver(() => { for (const fit of fits) fit(); openPopover?.place(); }).observe(layer);

  /** Botón de icono con nombre accesible. */
  const iconButton = (name, title, onclick, props = {}) =>
    h('button.icon-btn', { type: 'button', title, 'aria-label': title, onclick, ...props }, icon(name));

  /** Añade algo a la barra superior. side: 'start' | 'center' | 'end'; order menor = más a la izquierda. */
  function bar(side, el, order = 50) {
    const host = top.querySelector(`.bar-${side}`);
    el.dataset.order = order;
    const next = [...host.children].find((c) => Number(c.dataset.order) > order);
    host.insertBefore(el, next ?? null);
    return () => el.remove();
  }

  /**
   * Panel flotante que se arrastra por la cabecera y recuerda su sitio.
   * { id, title, content, at: { right|left, top|bottom } px, width, open: bool, onToggle }
   */
  function panel({ id, title, content, at = { right: 12, top: 64 }, width = 240, open = false, onToggle }) {
    const saved = prefs.get(`panel:${id}`, null);
    const el = h('section.panel', { 'data-ui': '', role: 'region', 'aria-label': title, style: { width: `${width}px` } },
      h('div.panel-head', {}, h('strong', {}, title), h('span.grow'), iconButton('close', `Cerrar ${title}`, () => toggle(false))),
      h('div.panel-body', {}, content));
    const place = (p) => { for (const s of ['left', 'right', 'top', 'bottom']) el.style[s] = p[s] != null ? `${p[s]}px` : ''; };
    const placed = (p) => p && (p.left ?? p.right) != null && (p.top ?? p.bottom) != null;
    let pos = placed(saved?.at) ? saved.at : at;       // donde lo dejó el usuario; si no cabe, se acerca sin olvidarlo
    const inside = (x, y, w) => ({ left: clamp(x, 8 - w * 0.6, Math.max(8, layer.clientWidth - 60)), top: clamp(y, 52, Math.max(52, layer.clientHeight - 44)) });
    function fit() {
      place(pos);
      if (el.hidden || !el.isConnected || !layer.clientWidth || !layer.clientHeight) return;
      const x = el.offsetLeft, y = el.offsetTop, p = inside(x, y, el.offsetWidth);
      if (p.left !== x || p.top !== y) place(p);
    }
    const head = el.querySelector('.panel-head');
    drag(head, {
      start: (e) => { if (e.target.closest('button')) return false; const r = el.getBoundingClientRect(), b = layer.getBoundingClientRect(); return { x: r.left - b.left, y: r.top - b.top, w: r.width }; },
      move: (s, dx, dy) => { pos = inside(s.x + dx, s.y + dy, s.w); place(pos); },
      end: () => save(),
    });
    const save = () => prefs.set(`panel:${id}`, { open: !el.hidden, at: pos });
    const right = at.right != null;
    function toggle(next = el.hidden) {
      if (next && right) closeRightPanels(id);
      if (!next && openPopover?.anchor instanceof Element && el.contains(openPopover.anchor)) closePopover();
      el.hidden = !next; fit(); save(); onToggle?.(next); events.emit('panel:toggle', { id, open: next });
    }
    el.hidden = !(saved?.open ?? open);
    if (!el.hidden && right) closeRightPanels(id);
    layer.append(el);
    fits.add(fit); fit();
    const api = { el, toggle, right, body: el.querySelector('.panel-body'), get open() { return !el.hidden; } };
    panels.set(id, api);
    return api;
  }

  /**
   * Menú o tarjeta junto a un ancla (Element o { x, y } en px de ventana). Solo hay uno abierto.
   * box(): caja que se usa en lugar de la del ancla; minTop: borde superior que respeta si cabe.
   */
  function popover(anchor, content, { side = 'bottom', onClose, className = '', box, minTop = 8 } = {}) {
    const isEl = anchor instanceof Element, gap = 8;
    if (isEl && anchor.closest('.bar-end')) closeRightPanels();
    let a = isEl ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
    const host = (isEl && anchor.closest('dialog')) || front();
    const before = document.activeElement;
    closePopover();                                    // después de medir: el ancla puede estar en el que se cierra
    const el = h('div.popover', { 'data-ui': '', class: className }, content);
    host.append(el);
    function place() {
      if (isEl && anchor.isConnected && anchor.getClientRects().length) a = box?.() ?? anchor.getBoundingClientRect();
      const w = el.offsetWidth, tall = el.offsetHeight;      // sin la escala de la animación de entrada
      const x = side === 'right' ? a.right + gap : side === 'left' ? a.left - w - gap : a.left + a.width / 2 - w / 2;
      let y = side === 'bottom' ? a.bottom + gap : side === 'top' ? a.top - tall - gap : a.top + a.height / 2 - tall / 2;
      if (side === 'bottom' && y + tall > innerHeight - 8) y = a.top - tall - gap;
      const top = minTop + tall + 8 > innerHeight ? 8 : minTop;
      el.style.left = `${clamp(x, 8, Math.max(8, innerWidth - w - 8))}px`;
      el.style.top = `${clamp(y, top, Math.max(top, innerHeight - tall - 8))}px`;
    }
    place();
    const outside = (e) => { if (!el.contains(e.target) && !(anchor instanceof Element && anchor.contains(e.target))) close(); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    let open = true;
    function close() {
      if (!open) return;
      open = false;
      const focused = el.contains(document.activeElement);
      el.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc, true);
      if (openPopover === self) openPopover = null;
      if (focused && before?.isConnected) before.focus({ preventScroll: true });
      onClose?.();
    }
    setTimeout(() => { if (open) document.addEventListener('pointerdown', outside, true); });
    document.addEventListener('keydown', esc, true);
    const self = openPopover = { el, close, place, anchor };
    return self;
  }
  const closePopover = () => openPopover?.close();

  /** Lista de acciones. items: [{ icon, label, hint, danger, disabled, checked, run }] o '-' para separar. */
  const menu = (anchor, items, opts) => {
    const p = popover(anchor, h('div.menu', { role: 'menu' }, items.map((it) => it === '-' ? h('hr') :
      h('button.menu-item', { type: 'button', role: 'menuitem', disabled: it.disabled, class: it.danger ? 'danger' : '', onclick: () => { p.close(); it.run?.(); } },
        icon(it.checked ? 'check' : it.icon ?? 'blank', 18), h('span.grow', {}, it.label), it.hint && h('kbd', {}, it.hint)))), opts);
    const buttons = [...p.el.querySelectorAll('.menu-item:not(:disabled)')], now = document.activeElement;
    p.el.addEventListener('keydown', (e) => {
      const i = buttons.indexOf(document.activeElement), n = buttons.length;
      const next = { ArrowDown: (i + 1) % n, ArrowUp: (Math.max(i, 0) - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
      if (next != null) { e.preventDefault(); buttons[next]?.focus(); }
    });
    // Sin quitarle el foco a quien está escribiendo (menús de la barra de texto).
    if (!(now?.isContentEditable || /^(INPUT|TEXTAREA)$/.test(now?.tagName))) buttons[0]?.focus({ preventScroll: true });
    return p;
  };

  function toast(text, { action, run, ms = 3200, error = false } = {}) {
    const el = h('div.toast', { class: error ? 'error' : '' }, h('span', {}, text), action && h('button.link', { type: 'button', onclick: () => { el.remove(); run?.(); } }, action));
    hostToasts(); toasts.append(el);
    setTimeout(() => el.remove(), ms);
    return () => el.remove();
  }

  /**
   * Ventana modal. actions: [{ label, primary, danger, value }]. Devuelve una promesa con el value (null al cerrar).
   * render(close) puede construir el contenido.
   */
  function dialog({ title, content, render, actions = [{ label: 'Cerrar', value: null }], width = 420 }) {
    return new Promise((resolve) => {
      const before = document.activeElement;
      let open = true;
      const close = (value = null) => {
        if (!open) return;
        open = false;
        if (openPopover && el.contains(openPopover.el)) closePopover();
        el.close(); hostToasts(); el.remove(); before?.focus?.(); resolve(value);
      };
      const el = h('dialog.dialog', { 'data-ui': '', 'aria-label': title, style: { width: `min(${width}px, calc(100vw - 24px))` } },
        h('div.dialog-head', {}, h('h2', {}, title), h('span.grow'), iconButton('close', 'Cerrar', () => close())),
        h('div.dialog-body', {}, render ? render(close) : content),
        actions.length > 0 && h('div.dialog-foot', {}, actions.map((a) =>
          h('button.btn', { type: 'button', autofocus: !!a.focus, class: a.primary ? 'primary' : a.danger ? 'danger' : '', onclick: () => close(typeof a.value === 'function' ? a.value() : a.value) }, a.label))));
      el.addEventListener('cancel', (e) => { if (e.target === el) { e.preventDefault(); close(); } });   // un <input type=file> también emite cancel
      el.addEventListener('close', () => close());
      root.append(el); el.showModal();
    });
  }
  const confirm = (title, text, label = 'Aceptar', danger = false) =>
    dialog({ title, content: h('p', {}, text), actions: [{ label: 'Cancelar', value: false, focus: danger }, { label, primary: !danger, danger, value: true, focus: !danger }] }).then(Boolean);
  async function prompt(title, value = '', { label = 'Guardar', type = 'text', hint } = {}) {
    const input = h('input.field', { type, value, 'aria-label': title });
    const p = dialog({
      title, actions: [{ label: 'Cancelar', value: null }, { label, primary: true, value: () => input.value }],
      render: (close) => h('form', { onsubmit: (e) => { e.preventDefault(); close(input.value); } }, input, hint && h('p.muted', {}, hint)),
    });
    input.focus(); input.select?.();
    return p;
  }

  /** Deslizador con etiqueta y valor editable. format/parse convierten a texto. */
  function slider({ label, min = 0, max = 1, step = 0.01, value, format = (v) => `${Math.round(v * 100)} %`, parse = (t) => parseFloat(t) / 100, oninput, onchange }) {
    const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label });
    const out = h('button.slider-value', { type: 'button', title: 'Escribir un valor' }, format(value));
    const paint = (v) => { input.value = v; out.textContent = format(v); input.style.setProperty('--fill', `${((v - min) / (max - min)) * 100}%`); };
    input.addEventListener('input', () => { paint(+input.value); oninput?.(+input.value); });
    input.addEventListener('change', () => onchange?.(+input.value));
    out.addEventListener('click', async () => {
      const t = await prompt(label, out.textContent);
      const v = t == null ? NaN : parse(t.replace(',', '.'));
      if (Number.isFinite(v)) { const c = clamp(v, min, max); paint(c); oninput?.(c); onchange?.(c); }
    });
    paint(value);
    return Object.assign(h('label.slider', {}, h('span', {}, label), input, out), { setValue: paint });
  }
  const toggleRow = (label, value, onchange, hint) => {
    const input = h('input', { type: 'checkbox', checked: value, onchange: () => onchange(input.checked) });
    return Object.assign(h('label.toggle', {}, h('span.grow', {}, label, hint && h('small.muted', {}, hint)), input, h('i')), { setValue: (v) => { input.checked = v; } });
  };
  /** Grupo de opciones excluyentes. options: [[valor, texto, icono?]] */
  const segmented = (label, options, value, onchange) => {
    const el = h('div.segmented', { role: 'radiogroup', 'aria-label': label });
    const paint = (v) => el.replaceChildren(...options.map(([val, text, ic]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(val === v), title: text, class: val === v ? 'on' : '', onclick: () => { paint(val); onchange(val); } }, ic ? icon(ic, 18) : text)));
    paint(value);
    return Object.assign(el, { setValue: paint });
  };

  return {
    root, layer, top, h, icon, iconButton, bar, panel, panels, closeRightPanels, popover, closePopover, menu, toast, dialog, confirm, prompt,
    slider, toggleRow, segmented, drag,
    registerIcon: (name, markup) => { icons[name] = markup; },
  };
}

/** Arrastre de un elemento de interfaz. start(e) devuelve un estado o false para no empezar. */
export function drag(el, { start, move, end }) {
  el.style.touchAction = 'none';
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const s = start?.(e) ?? {};
    if (s === false) return;
    const x0 = e.clientX, y0 = e.clientY, id = e.pointerId;
    try { el.setPointerCapture(id); } catch { /* puntero sintético */ }
    const onMove = (m) => { if (m.pointerId === id) move?.(s, m.clientX - x0, m.clientY - y0, m); };
    const onEnd = (m) => {
      if (m.pointerId !== id) return;
      el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onEnd); el.removeEventListener('pointercancel', onEnd);
      end?.(s, m.clientX - x0, m.clientY - y0, m);
    };
    el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onEnd); el.addEventListener('pointercancel', onEnd);
  });
}
