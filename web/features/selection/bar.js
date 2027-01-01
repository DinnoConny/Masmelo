// Barra que acompaña a la selección y opciones de la herramienta al pie de la pantalla.

import { placeBar } from './frame.js';

const CELL = 42;

export function createBar(app, { opts, transformer, actions }) {
  const { ui, view, selection, events, tools, prefs } = app, { h } = ui;
  const el = h('div.sel-bar', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Selección', hidden: true });
  const foot = h('div.sel-foot', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Modo de selección', hidden: true });
  ui.layer.append(el, foot);
  let key = '', raf = 0, size = { w: 0, h: 0 };

  // --- Barra -----------------------------------------------------------------------------------

  const button = (a, items) => {
    const b = h('button.icon-btn', { type: 'button', title: a.label, 'aria-label': a.label, class: a.danger ? 'danger' : '', dataset: { action: a.id }, onclick: () => a.run(selection.items(), b) },
      a.render ? a.render(items) : ui.icon(a.icon));
    return b;
  };
  function render() {
    const items = selection.items();
    if (!items.length) { el.hidden = true; key = ''; return; }
    const list = actions.list().filter((a) => a.when?.(items) ?? true);
    const room = Math.max(4, Math.min(15, Math.floor((view.w - 40) / CELL)));
    const pinned = list.filter((a) => a.pin), normal = list.filter((a) => !a.pin && !a.more);
    const fit = normal.slice(0, Math.max(0, room - pinned.length - 1)), rest = list.filter((a) => !a.pin && !fit.includes(a));
    const next = [...fit, ...pinned].map((a) => `${a.id}:${a.sign?.(items) ?? ''}`).join() + `|${rest.length}`;
    if (next !== key) {
      key = next;
      const tiles = [];
      let seg = null;
      for (const a of fit) { if (!seg || a.seg !== seg) { seg = a.seg; tiles.push(h('div.sel-tile')); } tiles[tiles.length - 1].append(button(a, items)); }
      const more = rest.length > 0 && button({ id: 'more', icon: 'more', label: 'Más acciones', run: (_, b) => openMore(b) }, items);
      tiles.push(h('div.sel-tile', {}, pinned.map((a) => button(a, items)), more));
      el.replaceChildren(...tiles);
      el.hidden = false;
      size = { w: el.offsetWidth, h: el.offsetHeight };
      el._rest = rest;
    }
    el.hidden = false; el._rest = rest;
    place();
  }
  function openMore(anchor) {
    const items = selection.items();
    ui.menu(anchor, (el._rest ?? []).map((a) => ({ icon: a.icon, label: a.label, hint: a.hint, danger: a.danger, run: () => a.run(selection.items(), anchor.isConnected ? anchor : el) })));
  }
  /** Rueda y paneles abiertos, en coordenadas del lienzo. */
  function obstacles() {
    const o = ui.layer.getBoundingClientRect();
    return [...document.querySelectorAll('.wheel, .wheel-dock, .c-strip, .panel')].map((n) => n.getBoundingClientRect())
      .filter((r) => r.width && r.height).map((r) => ({ x: r.x - o.x, y: r.y - o.y, w: r.width, h: r.height }));
  }
  function place() {
    if (el.hidden) return;
    const box = transformer.screenBox();
    if (!box) return;
    const busy = transformer.dragging, footH = foot.hidden ? 0 : foot.offsetHeight + 12;
    el.classList.toggle('away', busy);
    if (busy) return;
    const p = placeBar(box, size, { x: 8, y: 64, w: view.w - 16, h: view.h - 72 - footH }, 12, obstacles());
    el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
    el.dataset.side = p.side;
  }
  const update = () => { raf ||= requestAnimationFrame(() => { raf = 0; render(); }); };
  events.on('panel:toggle', update);

  // --- Opciones de la herramienta --------------------------------------------------------------

  const toggle = (name, title, get, set) => {
    const b = ui.iconButton(name, title, () => { set(!get()); paint(); });
    const paint = () => b.setAttribute('aria-pressed', String(get()));
    paint(); b.paint = paint;
    return b;
  };
  const modes = ui.segmented('Modo', [['lasso', 'Lazo', 'sel-lasso'], ['pick', 'Elementos', 'sel-pick']], opts.tool(), (v) => prefs.set('select.tool', v));
  const toggles = [
    toggle('sel-partial', 'Basta con tocar el trazo', opts.partial, (v) => prefs.set('select.partial', v)),
    toggle('lock', 'Incluir bloqueados', opts.locked, (v) => prefs.set('select.locked', v)),
    toggle('layers', 'Todas las capas', opts.allLayers, (v) => prefs.set('select.allLayers', v)),
  ];
  const paste = ui.iconButton('sel-paste', 'Pegar', () => app.commands.run('selection.paste'));
  foot.append(h('div.sel-tile', {}, modes), h('div.sel-tile', {}, toggles), h('div.sel-tile', {}, ui.iconButton('sel-all', 'Seleccionar todo', () => app.commands.run('selection.all')), paste));
  let wait = 0;
  function footer() {
    clearTimeout(wait);
    const show = () => { foot.hidden = tools.active?.id !== 'select'; place(); };
    // Al mantener pulsado la herramienta entra y sale en un momento: no hace falta enseñarla.
    if (tools.active?.id === 'select') wait = setTimeout(show, app.input.busy ? 400 : 0); else show();
  }
  events.on('tool:change', footer);
  events.on('prefs:change', ({ key: k }) => { if (/^select\.|\*/.test(k)) { modes.setValue(opts.tool()); toggles.forEach((b) => b.paint()); update(); } });
  events.on('view:change', () => { if (view.w < 40) return; if (!el.hidden) { key = key && Math.abs(view.w - (el._w ?? view.w)) < 1 ? key : ''; el._w = view.w; key ? place() : update(); } });
  events.on('actions:selection', () => { key = ''; update(); });
  return { el, foot, update, render, place, footer };
}
