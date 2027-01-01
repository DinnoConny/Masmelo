// Rueda de herramientas: une el estado (ranuras, historial) con las tres vistas y sus gestos.

import { clamp, debounce } from '../../core/util.js';
import { icon as iconEl } from '../../core/ui.js';
import { icons } from '../../core/icons.js';
import { VALUES, placeWheel, settle, stripByWheel, stripByBar, dockAt, toCorner, stepSize, fitScale, fineGain, detent, isLight, isFaint, labelInk, sampleWidth, cellWidth, DISC, R1, MIN_SCALE } from './geometry.js';
import { ICONS, glyphOf } from './glyphs.js';
import { gestures, roving } from './gestures.js';
import { createSampler } from './sample.js';
import { createRing } from './ring.js';
import { createDock } from './dock.js';
import { createReadout } from './preview.js';
import { valueCard } from './value-card.js';
import { brushesMenu } from './brushes-menu.js';
import { installShortcuts } from './shortcuts.js';

const MODES = [['wheel', 'Rueda', 'wheel-ring'], ['toolbar', 'Barra', 'wheel-bar'], ['compact', 'Compacta', 'wheel-compact']];
const KEY = 'toolWheel';                 // «wheel» ya es la preferencia de la rueda del ratón
const NONE = { size: false, opacity: false, smoothing: false, color: false };
const SCRUB_START = 8;
const SPAN = { size: 360, opacity: 200, smoothing: 200 };      // px de recorrido para toda la escala
const isEraser = (s) => s.tool === 'slice' || s.tool === 'erase-item';

export function install(app) {
  const { ui, style, tools, brushes, prefs, commands, events, doc } = app, { h, layer } = ui;
  for (const [name, markup] of Object.entries(ICONS)) ui.registerIcon(name, markup);

  const config = () => ({ mode: 'wheel', dock: { edge: 'left', along: 0 }, compact: { edge: 'bottom', along: 0 }, ...prefs.get(KEY, {}) });
  const save = (patch) => prefs.set(KEY, { ...config(), ...patch });
  const savedMode = () => { const m = config().mode; return MODES.some(([id]) => id === m) ? m : 'wheel'; };
  const area = () => [layer.clientWidth, layer.clientHeight];
  const startScale = () => clamp(layer.clientWidth / 380, MIN_SCALE, 1);
  const sampler = createSampler(app), readout = createReadout(app, sampler);

  let mode = savedMode(), view = null, pos = null, dock = null, strip = null, lastColor = style.get().color;

  // ---- estado que pintan las vistas ----
  const iconOf = (src, fallback) => glyphOf(src?.id) ?? (icons[src?.icon] ? src.icon : icons[fallback] ? fallback : 'dot');
  const usesOf = (slot) => {
    const u = tools.get(slot.tool)?.uses, has = (k) => (u ? !!u[k] : slot.tool === 'brush');
    return { size: has('size'), opacity: has('opacity'), smoothing: has('smoothing'), color: has('color') && !slot.brush?.startsWith('mask') };
  };
  /** Herramienta activa que no es la de la ranura elegida, o null. Mientras dura, los valores de la ranura no aplican. */
  const guest = () => { const t = tools.active; return t && t.id !== style.get().tool ? { name: t.name, icon: iconOf(t, t.id) } : null; };
  const currentUses = () => (guest() ? NONE : usesOf(style.get()));
  function describe(slot, i) {
    const isBrush = slot.tool === 'brush', src = isBrush ? brushes.get(slot.brush) : tools.get(slot.tool);
    const name = src?.name ?? (isBrush ? 'Pincel' : 'Herramienta'), uses = usesOf(slot);
    const light = onLight(), fill = uses.color ? slot.color : light ? '#22201f' : '#eeece9', faint = isFaint(fill, 1, light);
    return { ...slot, name, uses, icon: src ? iconOf(src, slot.tool) : 'w-plus', fill, faint, contrast: labelInk(fill), edge: faint ? 'var(--w-soft)' : fill,
      number: uses.size ? VALUES.size.format(slot.size) : '', width: sampleWidth(slot.size ?? 1), ink: isBrush && !!src && !src.mask && !!app.features.ink?.make,
      label: [`Ranura ${i + 1}: ${name}`, uses.size && `grosor ${VALUES.size.format(slot.size)}`, uses.color && `color ${slot.color}`].filter(Boolean).join(', ') };
  }
  const onLight = () => { const bg = doc.settings.background; return !/^#/.test(bg ?? '') || isLight(bg); };
  function state() {
    const cur = style.get(), uses = currentUses(), out = guest(), light = onLight();
    if (usesOf(cur).color) lastColor = cur.color;
    return {
      light, faint: isFaint(lastColor, 1, light),
      slots: style.slots.map(describe), index: style.index, guest: out,
      props: Object.fromEntries(Object.entries(VALUES).map(([id, v]) => [id, { label: v.label, icon: v.icon, text: uses[id] ? v.format(cur[id]) : '–', short: uses[id] ? (id === 'size' ? `${v.format(cur[id])} pt` : v.format(cur[id]).replace(' ', '')) : '', t: uses[id] ? v.toT(cur[id]) : 0, enabled: uses[id] }])),
      color: lastColor, contrast: labelInk(lastColor), opacity: uses.opacity ? cur.opacity : 1, colorUsed: uses.color,
      colorLabel: `Color ${cur.color}, opacidad ${VALUES.opacity.format(cur.opacity)}${out ? `. Herramienta activa: ${out.name}` : ''}`,
      canUndo: doc.canUndo, canRedo: doc.canRedo, titles: { undo: 'Deshacer', redo: 'Rehacer' },
    };
  }
  function update() {
    if (!view) return;
    const st = state();
    for (const el of [view.el, strip]) el?.classList.toggle('on-dark', !st.light);   // el disco sigue al papel
    view.update(st);
  }

  // ---- colocación ----
  const stripOn = () => prefs.get('paletteStrip', false);
  function placeStrip(at) {
    if (!stripOn() || mode === 'compact') { strip?.remove(); return; }
    strip ??= app.features.color?.strip?.() ?? null;
    if (!strip) return;
    strip.classList.toggle('on-dark', !onLight());
    if (!strip.isConnected) { strip.classList.add('wheel-strip'); layer.append(strip); }
    strip.classList.toggle('upright', at.upright);
    for (const k of ['left', 'top', 'width', 'height']) strip.style[k] = at[k] == null ? '' : `${at[k]}px`;
  }
  /** quick: a mitad de un gesto, solo se mueve; si no, se fija el tamaño y el lado de las flechas. */
  function show(quick = false) {
    const [w, ht] = area();
    if (mode === 'wheel') { view[quick ? 'place' : 'commit'](pos); if (app.features.color?.isOpen) events.emit('wheel:move', center()); placeStrip(stripByWheel(pos, w, ht)); }
    else placeStrip(stripByBar(view.place(dock, w, ht), w));
  }
  const glide = (on) => { for (const el of [view.el, strip]) el?.classList.toggle('settling', on); };
  function place() {
    const [w, ht] = area();
    if (!w || !ht || !view) return;
    const c = config();
    glide(false);
    if (mode === 'wheel') pos = placeWheel({ x: c.x, y: c.y, scale: c.scale ?? startScale() }, w, ht);
    else dock = mode === 'compact' ? c.compact : c.dock;
    show();
  }
  /** Durante el gesto la rueda va con el dedo, aunque asome por el borde. */
  function follow(p) {
    const [w, ht] = area();
    pos = { ...pos, x: clamp(p.x, 0, w), y: clamp(p.y, 0, ht), scale: fitScale(p.scale ?? pos.scale, w, ht) };
    show(true);
  }
  /** Al soltar, se acomoda con suavidad y se guarda. */
  function rest() {
    view.commit(pos); void view.el.offsetWidth;
    glide(true); pos = settle(pos, ...area()); show();
    save({ x: pos.x, y: pos.y, scale: pos.scale });
  }

  /** Caja del anillo (o de la barra) en la ventana. */
  function box() {
    if (mode !== 'wheel') return view.el.getBoundingClientRect();
    const o = layer.getBoundingClientRect(), r = DISC * pos.scale, x = o.left + pos.x, y = o.top + pos.y;
    return { left: x - r, right: x + r, top: y - r, bottom: y + r, width: 2 * r, height: 2 * r };
  }
  /** Centro de la rueda en la ventana y radio exterior del anillo: lo que la rueda de color tiene que rodear. */
  function center() {
    const r = mode === 'wheel' ? box() : pieceOf('color').getBoundingClientRect();
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, inner: r.width / 2 };
  }
  /** Hacia qué lado queda el hueco libre: 1 derecha, -1 izquierda. */
  const outward = () => (mode === 'wheel' ? (pos.x <= layer.clientWidth / 2 ? 1 : -1) : dock.edge === 'right' ? -1 : 1);
  const anchor = () => view.el;
  function side(width = 300) {
    if (mode !== 'wheel' && dock.edge === 'top') return 'bottom';
    if (mode !== 'wheel' && dock.edge === 'bottom') return 'top';
    const r = box(), right = outward() > 0;
    return (right ? innerWidth - r.right : r.left) < width + 16 && innerWidth < 700 ? 'bottom' : right ? 'right' : 'left';
  }

  // ---- tarjetas ----
  // Tocar la misma pieza con su tarjeta abierta la cierra: se mira qué había abierto antes del contacto.
  let open = null, before = null, byKey = false;
  window.addEventListener('pointerdown', () => { before = open ?? (app.features.color?.isOpen ? 'color' : null); byKey = false; }, true);
  function card(key, content, { at = anchor(), width = 300, className = '' } = {}) {
    const back = byKey ? document.activeElement : null;
    const pop = ui.popover(at, content, { side: side(width), box: at === anchor() ? () => box() : null, minTop: 64, className: `wheel-pop ${onLight() ? '' : 'on-dark'} ${className}`, onClose() { if (open === key) open = null; back?.focus?.(); } });
    open = key;
    if (back) content.querySelector('button, input')?.focus();
    return pop;
  }

  const presetKey = (id) => { const s = style.get(); return `${s.brush ?? s.tool}:${id}`; };
  const presetsOf = (id) => prefs.get('wheelPresets', {})[presetKey(id)] ?? (id === 'size' ? brushes.get(style.get().brush)?.presets : null) ?? VALUES[id].presets;
  const setValue = (id, v) => style.set({ [id]: VALUES[id].limit(v) });

  function openValue(id) {
    card(id, valueCard(app, sampler, id, {
      slot: style.get, set: (v) => setValue(id, v), presets: () => presetsOf(id), light: onLight(),
      savePreset(i, v) { const list = [...presetsOf(id)]; list[i] = v; prefs.set('wheelPresets', { ...prefs.get('wheelPresets', {}), [presetKey(id)]: list }); },
    }), { width: 288 });
  }
  async function typeValue(id) {
    ui.closePopover();
    const v = VALUES[id], t = await ui.prompt(v.label, v.format(style.get()[id]).replace(' %', ''), { label: 'Aplicar', hint: id === 'size' ? undefined : 'En porcentaje' });
    const n = t == null ? NaN : v.parse(t);
    if (Number.isFinite(n)) setValue(id, n);
  }

  /** Menú de pinceles y herramientas de una ranura. Al elegir se aplican sus valores de fábrica y se conserva el color. */
  function openBrushes(slotIndex = style.index, at) {
    const i = clamp(slotIndex | 0, 0, style.slots.length - 1), slot = style.slots[i], r = box();
    const room = Math.max(r.left, innerWidth - r.right) - 20, width = Math.min(680, room >= 560 ? room : innerWidth - 16);
    const content = brushesMenu(app, sampler, slot, { width, light: onLight() }, ({ tool, brush, defaults }) => {
      pop.close();
      if (tool !== slot.tool || brush !== slot.brush) {
        const { size, opacity, smoothing } = { ...slot, ...defaults };
        style.setSlot(i, { tool, brush, size, opacity, smoothing });
      }
      style.select(i);
    });
    const shape = h('div.b-foot', {}, h('span', {}, 'Forma de la rueda'), ui.segmented('Forma de la rueda', MODES, mode, (id) => { pop.close(); setMode(id); }));
    const pop = card(mode === 'compact' ? 'current' : `slot:${i}`, h('div', {}, content, shape), { at: at ?? undefined, width, className: 'b-pop' });
    return pop;
  }
  /** La ranura en pequeño: su trazo, o su icono si no pinta. */
  function mini(t, w, ht) {
    const canvas = h('canvas');
    return t.ink && sampler.into(canvas, t, { w, h: ht, thick: cellWidth(t.size) }, onLight()) ? canvas : iconEl(t.icon, 24);
  }
  function openSlots() {
    const list = state().slots.map((t, i) => h('button.s-slot', { type: 'button', 'aria-label': t.label, 'aria-pressed': String(i === style.index && !guest()), onclick: () => { pop.close(); style.select(i); } },
      mini(t, 44, 34)));
    const pop = card('current', h('div.s-card', {}, h('div.s-grid', {}, list), h('button.btn', { type: 'button', onclick: () => { pop.close(); openBrushes(); } }, 'Cambiar pincel')), { width: 236 });
  }
  function openColor(palettes = false) {
    const color = app.features.color;
    if (palettes && color?.openPalettes) color.openPalettes(anchor());
    else if (color?.open) color.open(center());
    else {                                             // sin el módulo de color: el selector del navegador
      const input = h('input', { type: 'color', value: style.get().color, oninput: () => style.set({ color: input.value }) });
      input.click();
    }
  }
  const setStrip = (on) => { prefs.set('paletteStrip', on); show(); };
  const reset = async () => { if (await ui.confirm('¿Restaurar las herramientas?', 'Las ocho ranuras vuelven a sus pinceles, colores y grosores de fábrica.', 'Restaurar')) style.reset(); };

  // ---- gestos ----
  const ghost = h('div.wheel-ghost', { 'aria-hidden': 'true', hidden: true }), flag = h('div.wheel-flag', { 'aria-hidden': 'true' });
  app.root.append(ghost); layer.append(flag);
  const float = (x, y) => { ghost.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`; };
  /** El nombre de lo elegido asoma un momento bajo la rueda. */
  function announce() {
    const r = box(), o = layer.getBoundingClientRect(), t = state().slots[style.index];
    if (mode !== 'wheel' || !t) return;
    const below = r.bottom + 34 < innerHeight;
    flag.textContent = t.name; flag.classList.toggle('on-dark', !onLight());
    Object.assign(flag.style, { left: `${(r.left + r.right) / 2 - o.left}px`, top: `${(below ? r.bottom + (strip?.isConnected ? 50 : 12) : r.top - 30) - o.top}px` });
    flag.classList.remove('show'); void flag.offsetWidth; flag.classList.add('show');
  }
  const enabled = (part) => !VALUES[part] || currentUses()[part];
  const isSlot = (part) => !!part?.startsWith('slot:');
  const indexOf = (part) => (part === 'current' ? style.index : isSlot(part) ? +part.slice(5) : -1);
  const pieceOf = (part) => view.el.querySelector(`[data-part="${part}"]`);
  const scrubs = (part) => !!VALUES[part] && enabled(part);
  let held = null, scrub = null, lifted = null, dropAt = null;
  function mark(part) {
    if (part === dropAt) return;
    view.el.querySelector('.drop')?.classList.remove('drop');
    dropAt = part;
    if (part) pieceOf(part)?.classList.add('drop');
  }
  function swap(i, j) {
    const a = { ...style.slots[i] }, b = { ...style.slots[j] }, active = style.index;
    style.setSlot(i, b); style.setSlot(j, a);
    style.select(active === i ? j : active === j ? i : active);
  }
  /** El valor sigue al dedo; al alejarse del eje, cada vez más despacio. */
  function slide(part, dx, dy, e) {
    const v = VALUES[part];
    // Una vez confirmado el arrastre, conservar el recorrido habitual con cualquier puntero.
    if (scrub.x == null) { const k = 1 - SCRUB_START / Math.max(1, Math.hypot(dx, dy)); scrub.x = e.clientX - dx * k; scrub.y = e.clientY - dy * k; }
    if (!scrub.axis || Math.hypot(dx, dy) < 24) scrub.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    const flat = scrub.axis === 'x', step = flat ? e.clientX - scrub.x : scrub.y - e.clientY, gain = fineGain(flat ? dy : dx);
    scrub.x = e.clientX; scrub.y = e.clientY;
    scrub.t = clamp(scrub.t + (step * gain) / SPAN[part], 0, 1);
    const t = gain < 0.6 ? scrub.t : detent(scrub.t, presetsOf(part).map(v.toT), 7 / SPAN[part]);
    const next = v.limit(v.fromT(t));
    if (next !== style.get()[part]) setValue(part, next);
    const uses = currentUses();
    readout.show(part, style.get(), e, { box: box(), out: outward(), light: onLight(), tinted: uses.color });
  }
  function letGo() {
    ghost.hidden = true; mark(null); lifted = null; view.lift?.(null);
    view.el.querySelector('.lifted')?.classList.remove('lifted');
  }
  const actions = {
    slop(part, pen) {
      if (!part || part === 'rim') return 7;
      // Desde un pincel hay que recorrer el ancho del anillo para mover la rueda.
      if (mode === 'wheel' && isSlot(part) && !lifted) return (DISC - R1) * pos.scale;
      if (scrubs(part)) return pen ? 16 : SCRUB_START;
      return 20;
    },
    press(part) { if (isSlot(part)) view.aim?.(indexOf(part)); },
    release() { view.aim?.(); },
    tap(part) {
      const same = before === part;
      before = null; ui.closePopover();
      if (part === 'color' && (same || app.features.color?.isOpen)) { app.features.color?.close?.(); return; }      // el punto abre y cierra
      if (same) return;
      if (!enabled(part)) return;
      const i = indexOf(part);
      if (part === 'current') openSlots();
      else if (i >= 0) { if (i === style.index && !guest()) openBrushes(i); else { style.select(i); announce(); } }
      else if (part === 'undo' || part === 'redo') commands.run(part);
      else if (part === 'color') openColor();
      else if (VALUES[part]) openValue(part);
    },
    hold(part) {
      if (!enabled(part)) return;
      const i = indexOf(part);
      if (i >= 0) openBrushes(i);
      else if (part === 'color') openColor(true);
      else if (VALUES[part]) typeValue(part);
    },
    /** Mantener una ranura la levanta: se suelta ahí para cambiar de pincel o se lleva a otro sitio. */
    lift(part) {
      if (!isSlot(part)) return false;
      const r = pieceOf(part).getBoundingClientRect(), t = state().slots[indexOf(part)];
      lifted = part; ui.closePopover(); view.aim?.();
      ghost.replaceChildren(mini(t, 52, 40)); ghost.classList.toggle('on-dark', !onLight()); ghost.hidden = false;
      float(r.left + r.width / 2, r.top + r.height / 2);
      pieceOf(part).classList.add('lifted'); view.lift?.(indexOf(part));
      return true;
    },
    start(part, e, up) {
      ui.closePopover();
      if (up) return 'solo';
      if (scrubs(part)) {
        scrub = { from: style.get()[part], t: VALUES[part].toT(style.get()[part]), x: null, y: null, axis: null };
        pieceOf(part).classList.add('scrub'); view.el.classList.add('scrubbing');
        return 'solo';
      }
      if (part === 'undo' || part === 'redo') return false;
      held = { ...pos }; view.aim?.(); glide(false); view.el.classList.add('moving');      // cualquier otra pieza mueve la rueda
      return true;
    },
    move(part, dx, dy, e) {
      if (scrub) slide(part, dx, dy, e);
      else if (lifted) {
        float(e.clientX, e.clientY);
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-part]');
        mark(over && view.el.contains(over) && isSlot(over.dataset.part) && over.dataset.part !== part ? over.dataset.part : null);
      } else if (mode === 'wheel') follow({ x: held.x + dx, y: held.y + dy });
      else { const r = layer.getBoundingClientRect(); dock = dockAt(e.clientX - r.left, e.clientY - r.top, ...area()); if (mode === 'compact') dock = toCorner(dock); show(); }
    },
    end(part, e, how) {
      if (scrub) {
        if (how === 'tap') setValue(part, scrub.from);
        scrub = null; readout.hide(); view.el.classList.remove('scrubbing'); view.el.querySelector('.scrub')?.classList.remove('scrub');
      } else if (lifted) {
        const target = dropAt; letGo();
        if (target && how === 'done') swap(indexOf(part), indexOf(target));
      } else {
        view.el.classList.remove('moving');
        if (mode !== 'wheel') save({ [mode === 'compact' ? 'compact' : 'dock']: dock });
        else { if (how === 'tap') pos = held; rest(); }
      }
    },
  };
  function adjust(part, dir) {
    if (!VALUES[part]) return false;
    if (enabled(part)) setValue(part, part === 'size' ? stepSize(style.get().size, dir) : Math.round((style.get()[part] + dir * 0.05) * 100) / 100);
    return true;
  }

  // ---- modos ----
  function build() {
    view?.el.remove();
    view = mode === 'wheel' ? createRing(sampler) : createDock(mode === 'compact', sampler);
    layer.append(view.el);
    const pinch = mode === 'wheel' && {
      pinchStart() { ui.closePopover(); glide(false); held = { ...pos }; view.el.classList.add('moving'); },
      pinch: (k, dx, dy) => follow({ x: held.x + dx, y: held.y + dy, scale: held.scale * k }),
      pinchEnd() { view.el.classList.remove('moving'); rest(); },
    };
    gestures(view.el, { ...actions, ...pinch });
    roving(view.el, view.parts, { adjust, menu: (p) => { byKey = true; actions.hold(p); }, activate: (p) => { byKey = true; before = null; actions.tap(p); } });
    if (mode === 'wheel') {
      const done = debounce(() => { if (mode === 'wheel') rest(); }, 160);
      view.el.addEventListener('wheel', (e) => { e.preventDefault(); ui.closePopover(); glide(false); follow({ ...pos, scale: pos.scale * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.027 : 0.0012)) }); done(); }, { passive: false });
    }
    update(); place();
  }
  function setMode(next) {
    const ids = MODES.map(([id]) => id);
    if (!ids.includes(next)) next = ids[(ids.indexOf(mode) + 1) % ids.length];   // sin argumento: la siguiente
    if (next === mode) return;
    mode = next; ui.closePopover(); save({ mode }); build();
  }

  // ---- órdenes y eventos ----
  const group = 'Herramientas', free = (fn) => () => { if (!app.input.busy) fn(); };
  for (let i = 0; i < 8; i++) commands.register({ id: `wheel.slot${i + 1}`, title: `Ranura ${i + 1}`, group, keys: [String(i + 1)], run: free(() => style.select(i)) });
  commands.register({ id: 'size.down', title: 'Reducir el grosor', group, keys: ['['], run: () => adjust('size', -1) });
  commands.register({ id: 'size.up', title: 'Aumentar el grosor', group, keys: [']'], run: () => adjust('size', 1) });
  let back = isEraser(style.get()) ? 0 : style.index;
  commands.register({
    id: 'wheel.eraser', title: 'Alternar la goma', group, keys: ['e'],
    run: free(() => {
      const i = style.slots.findIndex(isEraser);
      if (isEraser(style.get()) && !guest()) style.select(back);
      else if (i >= 0) style.select(i);
      else if (tools.active?.id === 'slice') style.sync(); else tools.activate('slice');
    }),
  });
  commands.register({ id: 'wheel.brushes', title: 'Pinceles y herramientas', group, keys: ['b'], run: () => openBrushes() });
  commands.register({ id: 'wheel.mode', title: 'Cambiar la forma de la rueda', group: 'Vista', run: setMode });

  events.on('style:change', () => { if (!isEraser(style.get())) back = style.index; update(); });
  for (const ev of ['tool:change', 'history:change', 'doc:change', 'doc:load', 'tools:change', 'brushes:change']) events.on(ev, update);
  events.on('prefs:change', ({ key }) => { if (key === '*') { mode = savedMode(); build(); } });
  events.on('app:ready', () => {
    update(); place();
    installShortcuts(app);
    app.features.settings?.addSection?.({
      id: 'wheel.mode', tab: 'Interacción', order: 5, title: 'Rueda de herramientas',
      render: () => h('div.w-setting', {}, ui.segmented('Forma de la rueda', MODES.map(([id, label]) => [id, label]), mode, setMode),
        app.features.color?.strip && ui.toggleRow('Tira de colores junto a la rueda', stripOn(), setStrip),
        h('button.btn', { type: 'button', onclick: reset }, 'Restaurar las herramientas')),
    });
  });
  new ResizeObserver(() => place()).observe(layer);
  build();

  return { openBrushes, anchor, center, side, setMode, get mode() { return mode; } };
}
