// Conductor de las pruebas de punta a punta: abre la aplicación real en un iframe del tamaño pedido
// y la maneja como el usuario, con punteros, teclado y botones buscados por su nombre accesible.

export const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Espera a que fn() dé algo verdadero y lo devuelve. */
export async function until(fn, what = 'condición', ms = 2500) {
  const end = performance.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (performance.now() > end) throw new Error(`no se cumplió a tiempo: ${what}`);
    await sleep(15);
  }
}
const show = (x) => (x instanceof Error || x?.stack || x?.message ? `${x.name}: ${x.message}\n${x.stack}` : typeof x === 'object' ? JSON.stringify(x) : String(x));

/** Borra preferencias y bases de datos: cada recorrido empieza como la primera vez. */
export async function wipe() {
  localStorage.clear(); sessionStorage.clear();
  for (const { name } of (await indexedDB.databases?.()) ?? []) {
    await new Promise((ok) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = ok; });
  }
  for (const key of (await globalThis.caches?.keys?.()) ?? []) await caches.delete(key);
}

const FAILED = /Failed to fetch dynamically|error loading dynamically imported|script principal/;

// El iframe comparte historial con esta página: un Atrás de más no debe llevársela con los resultados.
if (document.querySelector('#out')) history.pushState(null, '');
let current = null;                                  // un solo iframe a la vez: un arranque abandonado no sigue recargando

/** Abre la aplicación. prefs: preferencias previas. start: 'drawing' entra en un dibujo nuevo; 'gallery' se queda en la entrada. */
export async function open({ width = 1280, height = 800, clean = true, prefs = null, start = 'drawing', hash = '' } = {}) {
  current?.remove();
  if (clean) await wipe();
  if (prefs) localStorage.setItem('masmelo:prefs', JSON.stringify(prefs));
  const frame = document.createElement('iframe');
  frame.style.cssText = `position:fixed;left:0;top:0;border:0;width:${width}px;height:${height}px;background:#fff;z-index:9`;
  document.body.append(frame); current = frame;
  try {
    const s = await boot(frame, () => { frame.src = `/index.html${hash}`; });
    if (start === 'drawing' && s.app.features.gallery && s.doc.querySelector('#app.at-gallery')) { await s.click('Nuevo dibujo', { scope: s.doc.querySelector('.gs') }); await s.arrived(); }
    return s;
  } catch (err) { frame.remove(); err.stack = `${err.message}\n${err.stack ?? ''}`; throw err; }   // el stack de Firefox no trae el mensaje
}

/** Carga la página en el iframe y espera a la aplicación. El servidor de desarrollo a veces rechaza conexiones: reintenta. */
async function boot(frame, go, tries = 6) {
  if (!frame.isConnected) throw new Error('recorrido abandonado');
  const errors = [], downloads = [], stale = frame.contentWindow?.document;
  go();
  // La consola se engancha en cuanto existe el documento nuevo, antes de que corran sus módulos.
  const gone = () => { if (!frame.isConnected) throw new Error('recorrido abandonado'); };
  const win = await until(() => {
    gone();
    const w = frame.contentWindow;
    try { return w.location.pathname === '/index.html' && w.document !== stale && w.document.documentElement ? w : null; } catch { frame.src = '/index.html'; return null; }
  }, 'abrir index.html', 5000);
  const report = (kind) => (...a) => errors.push(`${kind}: ${a.map(show).join(' ')}`);
  const own = win.console.error;
  win.console.error = (...a) => { report('consola')(...a); own.apply(win.console, a); };
  win.addEventListener('error', (e) => { if (e.message) report('error')(e.message, e.error ?? `${e.filename}:${e.lineno}`); else if (e.target.tagName === 'SCRIPT') report('carga')('script principal'); }, true);
  win.addEventListener('unhandledrejection', (e) => report('promesa sin atender')(e.reason));
  const click = win.HTMLAnchorElement.prototype.click;
  win.HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return click.call(this);
    downloads.push({ name: this.download, blob: win.fetch(this.href).then((r) => r.blob()) });
  };
  const broken = () => errors.some((e) => FAILED.test(e));
  const app = await until(() => gone() ?? ((win.app?.doc && win.app) || (tries > 1 && broken() && 'otra vez')), 'arrancar la aplicación', 7000).catch((err) => { err.message += `\n${errors.join('\n')}`; throw err; });
  if (app === 'otra vez' || (broken() && tries > 1)) await sleep(120);
  if (app === 'otra vez' || (broken() && tries > 1)) return boot(frame, () => win.location.reload(), tries - 1);
  win.focus(); emulateFocus(win);
  await app.features.gallery?.home.idle();
  return drive({
    app, win, doc: win.document, frame, errors, downloads, close: () => frame.remove(),
    /** Recarga la página como F5 y devuelve el conductor nuevo. */
    reload: () => boot(frame, () => win.location.reload()),
    /** Espera a que termine la ida o la vuelta entre la galería y el lienzo. */
    arrived: async () => { await sleep(0); await app.features.gallery.home.idle(); await until(() => !win.document.querySelector('.gs-fly'), 'acaba la transición'); },
  });
}

/** Sin ventana activa, Firefox cambia el foco pero no emite focus ni blur: se emiten aquí cuando faltan. */
function emulateFocus(win) {
  const { document: doc } = win, proto = win.HTMLElement.prototype;
  for (const method of ['focus', 'blur']) {
    const own = proto[method];
    proto[method] = function (...a) {
      const before = doc.activeElement, seen = new Set(), note = (e) => seen.add(`${e.type}:${e.target === before ? 'old' : 'new'}`);
      for (const t of ['focus', 'blur']) doc.addEventListener(t, note, true);
      own.apply(this, a);
      for (const t of ['focus', 'blur']) doc.removeEventListener(t, note, true);
      const after = doc.activeElement;
      if (before === after) return;
      const fire = (el, type, to, bubbles) => el?.isConnected && el !== doc.body && el.dispatchEvent(new win.FocusEvent(type, { bubbles, composed: true, relatedTarget: to }));
      if (!seen.has('blur:old')) { fire(before, 'blur', after, false); fire(before, 'focusout', after, true); }
      if (!seen.has('focus:new')) { fire(after, 'focus', before, false); fire(after, 'focusin', before, true); }
    };
  }
}

function drive(s) {
  const { app, win, doc } = s;
  const nap = (ms) => sleep(ms);

  // --- Encontrar cosas como las anuncia un lector de pantalla ------------------------------------
  const visible = (el) => { const r = el.getBoundingClientRect(), c = win.getComputedStyle(el); return r.width > 0 && r.height > 0 && c.visibility !== 'hidden' && c.display !== 'none'; };
  function nameOf(el) {
    const ref = el.getAttribute('aria-labelledby');
    const text = el.getAttribute('aria-label') ?? (ref && doc.getElementById(ref)?.textContent)
      ?? (el.labels?.length ? el.labels[0].textContent : null) ?? (el.textContent.trim() || el.getAttribute('title') || el.placeholder || '');
    return text.replace(/\s+/g, ' ').trim();
  }
  const CONTROLS = 'button, input, select, textarea, a[href], [role="button"], [role="menuitem"], [role="tab"], [role="radio"], [role="slider"], [contenteditable="true"]';
  const matches = (el, name) => { const n = nameOf(el); return name instanceof RegExp ? name.test(n) : n === name || el.getAttribute('title') === name; };
  const all = (name, scope = doc) => [...scope.querySelectorAll(CONTROLS)].filter((el) => matches(el, name) && (visible(el) || (el.type === 'checkbox' && el.closest('label') && visible(el.closest('label')))));
  const find = (name, scope) => all(name, scope)[0] ?? null;
  const describe = (el) => (el ? `<${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? ` class="${el.className}"` : ''}> «${nameOf(el).slice(0, 40)}»` : 'nada');
  const rect = (el) => el.getBoundingClientRect();
  const middle = (el) => { const r = rect(el); return [r.left + r.width / 2, r.top + r.height / 2]; };

  /** Centro del control o, en las piezas de la rueda, un punto que de verdad caiga dentro. */
  function spot(el) {
    const [cx, cy] = middle(el), inside = (x, y) => el.contains(doc.elementFromPoint(x, y));
    if (inside(cx, cy) || !(el instanceof win.SVGElement)) return [cx, cy];
    const r = rect(el);
    for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) { const x = r.left + (r.width * i) / 8, y = r.top + (r.height * j) / 8; if (inside(x, y)) return [x, y]; }
    return [cx, cy];
  }
  const mouse = (type, x, y, extra = {}) => {
    const Type = type.startsWith('pointer') ? win.PointerEvent : win.MouseEvent;
    return new Type(type, { bubbles: true, cancelable: true, composed: true, view: win, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons: /up$|click$/.test(type) ? 0 : 1, detail: type === 'click' ? 1 : 0, ...(Type === win.PointerEvent ? { pointerId: 1, pointerType: 'mouse', isPrimary: true, pressure: 0.5 } : {}), ...extra });
  };
  /** Pulsa un control de verdad: visible, activo y sin nada encima. target: nombre, expresión regular o elemento. */
  async function click(target, { scope, ms = 2500, pointerType = 'mouse' } = {}) {
    const byName = typeof target === 'string' || target instanceof win.RegExp || target instanceof RegExp;
    const el = byName ? await until(() => find(target, scope), `encontrar el botón ${target}`, ms) : target;
    if (el.disabled) throw new Error(`${describe(el)} está desactivado`);
    const box = el.type === 'checkbox' ? el.closest('label') ?? el : el;
    let [x, y] = spot(box), top = doc.elementFromPoint(x, y);
    if (!top || !box.contains(top)) { box.scrollIntoView({ block: 'nearest', inline: 'nearest' }); await nap(30); [x, y] = spot(box); top = doc.elementFromPoint(x, y); }
    if (!top || !(box.contains(top) || top.contains(box) && top.closest('button') === box.closest('button') && top.tagName === 'LABEL')) {
      const r = rect(box);
      throw new Error(`${describe(el)} no se puede pulsar en (${Math.round(x)}, ${Math.round(y)}) [${Math.round(r.width)}×${Math.round(r.height)}]: encima está ${describe(top)}`);
    }
    const p = { pointerType };
    top.dispatchEvent(mouse('pointerdown', x, y, p));
    if (top.dispatchEvent(mouse('mousedown', x, y))) { const f = top.closest('button, input, select, textarea, [tabindex], label'); if (f && f.tagName !== 'LABEL') f.focus({ preventScroll: true }); }
    top.dispatchEvent(mouse('pointerup', x, y, p)); top.dispatchEvent(mouse('mouseup', x, y));
    if (top.isConnected) top.dispatchEvent(mouse('click', x, y));
    await nap(0);
    return el;
  }
  /** Arrastra una pieza de la interfaz, con pausa opcional antes de soltar. */
  async function dragUI(el, dx, dy, { hold = 0, pointerType = 'mouse' } = {}) {
    const [x, y] = spot(el), on = doc.elementFromPoint(x, y) ?? el, p = { pointerType };
    on.dispatchEvent(mouse('pointerdown', x, y, p));
    for (let i = 1; i <= 8; i++) { await nap(8); on.dispatchEvent(mouse('pointermove', x + (dx * i) / 8, y + (dy * i) / 8, p)); }
    await nap(hold);
    on.dispatchEvent(mouse('pointerup', x + dx, y + dy, p)); await nap(0);
  }
  /** Casilla: la deja en el valor pedido pulsándola si hace falta. */
  async function check(name, value = true, opts) {
    const el = await until(() => find(name, opts?.scope), `encontrar la casilla ${name}`);
    if (el.checked !== value) await click(el, opts);
    if (el.isConnected && el.checked !== value) throw new Error(`la casilla ${name} no cambió`);
  }
  /** Deslizador o desplegable. */
  async function setValue(name, value, { scope } = {}) {
    const el = await until(() => find(name, scope), `encontrar el control ${name}`);
    el.focus(); el.value = value;
    el.dispatchEvent(new win.Event('input', { bubbles: true })); el.dispatchEvent(new win.Event('change', { bubbles: true }));
    await nap(0);
    return el;
  }

  // --- Teclado -----------------------------------------------------------------------------------
  const CODES = { ' ': 'Space', Escape: 'Escape', Enter: 'Enter', Tab: 'Tab' };
  function press(type, k, mods = {}) {
    const target = doc.activeElement ?? doc.body;
    const ev = new win.KeyboardEvent(type, { key: k, code: CODES[k] ?? (/^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : k), bubbles: true, cancelable: true, composed: true, view: win, ...mods });
    return target.dispatchEvent(ev);
  }
  /** key('ctrl+shift+z'), key('Escape') */
  async function key(combo) {
    const parts = combo === '+' ? ['+'] : combo.split('+'), k = parts.pop();
    const mods = { ctrlKey: parts.includes('ctrl'), shiftKey: parts.includes('shift'), altKey: parts.includes('alt') };
    const ok = press('keydown', mods.shiftKey && k.length === 1 ? k.toUpperCase() : k, mods);
    // Un Escape sintético no cierra los <dialog> modales: se hace lo que haría el navegador.
    const modal = k === 'Escape' && ok !== false && [...doc.querySelectorAll('dialog:modal')].pop();
    if (modal && modal.dispatchEvent(new win.Event('cancel', { cancelable: true }))) modal.close();
    press('keyup', k, mods);
    await nap(0);
    return ok;
  }
  /** Escribe en el campo con el foco: una tecla que nadie cancela acaba en el texto. */
  async function type(text, { replace = false } = {}) {
    const el = doc.activeElement;
    if (!('value' in el) || el.tagName === 'BUTTON') throw new Error(`no hay un campo con el foco, sino ${describe(el)}`);
    if (replace) el.select();
    for (const c of text) {
      const k = c === '\n' ? 'Enter' : c;
      if (press('keydown', k)) { el.setRangeText(c, el.selectionStart, el.selectionEnd, 'end'); el.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: c, inputType: 'insertText' })); }
      press('keyup', k);
    }
    await nap(0);
  }

  // --- Lienzo ------------------------------------------------------------------------------------
  const target = (x, y) => {
    const el = doc.elementFromPoint(x, y);
    if (!el || !app.stage.contains(el)) throw new Error(`el punto (${Math.round(x)}, ${Math.round(y)}) del lienzo está tapado por ${describe(el?.closest('[data-ui], dialog') ?? el)}`);
    return el;
  };
  const pointer = (on, name, [x, y, pressure = 0.5], { type: pointerType = 'pen', id = pointerType === 'mouse' ? 1 : 2, ...mods } = {}, buttons = 1) =>
    on.dispatchEvent(new win.PointerEvent(name, {
      bubbles: true, cancelable: true, composed: true, view: win, pointerId: id, pointerType, isPrimary: mods.isPrimary ?? true, width: pointerType === 'touch' ? 24 : 1, height: pointerType === 'touch' ? 24 : 1,   // un contacto fino cuenta como lápiz
      button: name === 'pointermove' ? -1 : 0, buttons: name === 'pointerup' ? 0 : buttons, pressure: name === 'pointerup' ? 0 : pressure, clientX: x, clientY: y, ...mods,
    }));
  /** Contacto completo sobre el lienzo. step: ms entre puntos; hold: pausa antes de mover; rest: pausa antes de soltar. */
  /** input.js ignora los dedos 400 ms tras el lápiz, y al arrancar penAt es 0. */
  const palm = () => win.performance.now() > 420 || until(() => win.performance.now() > 420, 'pasar el margen de la palma');
  async function draw(pts, { step = 4, hold = 0, rest = 0, during, ...opts } = {}) {
    if (opts.type === 'touch') await palm();
    const on = target(...pts[0]);
    pointer(on, 'pointerdown', pts[0], opts);
    if (hold) await nap(hold);
    for (const p of pts.slice(1)) { if (step) await nap(step); pointer(on, 'pointermove', p, opts); }
    if (rest) await nap(rest);
    await during?.();
    pointer(on, 'pointerup', pts[pts.length - 1], opts);
    await nap(0);
  }
  const tap = (x, y, opts) => draw([[x, y]], opts);
  const longPress = (x, y, opts) => draw([[x, y]], { hold: 620, ...opts });
  /** Varios dedos a la vez: paths = [[[x, y], …], …] con el mismo número de puntos. */
  async function fingers(paths, { step = 8 } = {}) {
    await palm();
    const on = paths.map((p) => target(...p[0]));
    const opts = (i) => ({ type: 'touch', id: 20 + i, isPrimary: i === 0 });
    paths.forEach((p, i) => pointer(on[i], 'pointerdown', p[0], opts(i)));
    for (let k = 1; k < paths[0].length; k++) { await nap(step); paths.forEach((p, i) => pointer(on[i], 'pointermove', p[k], opts(i))); }
    await nap(20);
    paths.forEach((p, i) => pointer(on[i], 'pointerup', p[p.length - 1], opts(i)));
    await nap(0);
  }
  async function wheel(x, y, deltaY, mods = {}) { target(x, y).dispatchEvent(new win.WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaY, ...mods })); await nap(0); }

  // --- Píxeles del dibujo ------------------------------------------------------------------------
  // Lo que se ve del dibujo: la base más lo que esté levantado en el lienzo vivo (selección, arrastre).
  const sheet = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  async function read(x, y, w, h, canvases = ['.cv-base', '.cv-live']) {
    await app.scene.settled();
    const d = app.scene.dpr, [px, py, pw, ph] = [x, y, w, h].map((v) => Math.max(0, Math.round(v * d)));
    sheet.canvas.width = pw || 1; sheet.canvas.height = ph || 1;
    for (const c of canvases) { const el = app.stage.querySelector(c); sheet.globalAlpha = Number(win.getComputedStyle(el).opacity); sheet.drawImage(el, -px, -py); }
    return sheet.getImageData(0, 0, pw || 1, ph || 1).data;
  }
  const pixel = async (x, y) => [...(await read(x, y, 0, 0))];
  /** Cobertura total (suma de alfa / 255) del dibujo en una zona de la pantalla. */
  async function ink(x, y, w, h, canvas) {
    const data = await read(x, y, w, h, canvas ? [canvas] : undefined);
    let sum = 0;
    for (let i = 3; i < data.length; i += 4) sum += data[i];
    return sum / 255;
  }
  /** Suelta archivos sobre el lienzo. */
  async function drop(files, x, y) {
    const data = new win.DataTransfer();
    for (const f of files) data.items.add(f);
    const on = target(x, y);
    for (const t of ['dragenter', 'dragover', 'drop']) on.dispatchEvent(new win.DragEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: data }));
    await nap(0);
  }
  const items = () => [...app.doc.all()];
  /** Última descarga que empiece después de llamar a fn. */
  async function downloaded(fn, ms = 6000) {
    const n = s.downloads.length;
    await fn();
    const d = await until(() => s.downloads[n], 'descargar el archivo', ms);
    return { name: d.name, blob: await d.blob };
  }
  return { ...s, nap, visible, nameOf, describe, all, find, click, check, setValue, dragUI, key, type, draw, tap, longPress, fingers, wheel, pixel, ink, drop, items, downloaded, rect, middle };
}

/** Puntos de una recta. */
export const line = (x0, y0, x1, y1, n = 14, pressure = 0.6) =>
  Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, pressure]);
/** Puntos de un círculo cerrado. */
export const ring = (cx, cy, r, n = 28, pressure = 0.6) =>
  Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI), pressure]);
/** Recorrido por varios vértices. */
export const path = (...corners) => corners.slice(1).flatMap((c, i) => line(...corners[i], ...c, 10).slice(i ? 1 : 0));
