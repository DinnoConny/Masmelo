// Panel de Objetos: inicio (búsqueda, recientes, favoritos, paquetes), vista de paquete y diálogos.

import { clamp } from '../../core/util.js';
import { search, parseTags, insertScale, slug } from './model.js';
import { tileGesture, watchSelectionDrag } from './gestures.js';
import { packToFile, packsFromFile, freshCopy, download } from './files.js';

const CELL = 84, GAP = 8, SIDE = 28;
const widthFor = (cols) => cols * CELL + (cols - 1) * GAP + SIDE;
const plural = (n) => `${n} objeto${n === 1 ? '' : 's'}`;

export function createPanel(core) {
  const { app, store, thumbs, library } = core;
  const { ui, prefs, selection, view, stage, events } = app;
  const { h, icon } = ui;
  let page = { id: null }, query = '', stale = true, dragging = false, scrollHome = 0;

  const input = h('input.field', { type: 'search', placeholder: 'Buscar objetos', 'aria-label': 'Buscar objetos', oninput: () => { query = input.value; page = { id: null }; render(); } });
  const bar = h('div.obj-search', {}, icon('search', 18), input);
  ui.registerIcon('obj-arrow', '<path d="M4 20 20 4M9 4h11v11"/>');
  ui.registerIcon('obj-line', '<path d="M4 20 20 4"/>');
  const quick = (symbol, label, title, onclick) => h('button', { type: 'button', title, 'aria-label': title, onclick }, icon(symbol, 18), label);
  const shortcuts = h('div.obj-shortcuts', {},
    quick('obj-arrow', 'Flecha', 'Trazar una flecha', () => app.commands.run('objects.arrow')),
    quick('obj-line', 'Línea', 'Trazar una línea', () => app.commands.run('objects.line')));
  events.on('app:ready', () => {
    if (app.features.images?.pickIcons) shortcuts.append(quick('app-icon', 'Iconos', 'Iconos de aplicaciones', async () => {
      if ((await app.features.images.pickIcons())?.length) panel.toggle(false);
    }));
  });
  const content = h('div.obj-content');
  const grip = h('div.obj-grip', { role: 'slider', tabIndex: 0, 'aria-label': 'Columnas del panel', 'aria-valuemin': 2, 'aria-valuemax': 6, title: 'Cambiar el ancho' });
  const panel = ui.panel({
    id: 'objects', title: 'Objetos', content: [bar, shortcuts, content], width: widthFor(3),
    at: { right: 12, top: 64 }, onToggle: (open) => { if (open && stale) render(); },
  });
  panel.el.classList.add('obj-panel');
  panel.el.append(grip);
  const moreBtn = ui.iconButton('more', 'Más opciones de Objetos', () => ui.menu(moreBtn, homeMenu()));
  panel.el.querySelector('.panel-head .grow').after(moreBtn);

  // --- Ancho en columnas ---
  const maxCols = () => clamp(Math.floor(((ui.layer.clientWidth || innerWidth) - 16 - SIDE + GAP) / (CELL + GAP)), 2, 6);
  function setCols(n, save = true) {
    const before = panel.el.getBoundingClientRect(), cols = clamp(n, 2, maxCols());
    panel.el.style.width = `${widthFor(cols)}px`;
    panel.el.style.setProperty('--cols', cols);
    panel.el.style.setProperty('--packs', cols < 3 ? 2 : Math.floor((cols * 2) / 3));
    grip.setAttribute('aria-valuenow', cols);
    const left = parseFloat(panel.el.style.left);
    if (before.width && Number.isFinite(left)) panel.el.style.left = `${Math.max(8, left + before.width - widthFor(cols))}px`;   // crece hacia la izquierda
    if (save) {
      const was = prefs.get('panel:objects', null);
      if (was?.at?.left != null) prefs.set('panel:objects', { ...was, at: { ...was.at, left: parseFloat(panel.el.style.left) } });
      if (prefs.get('objects:cols', 3) !== cols) prefs.set('objects:cols', cols);
    }
    return cols;
  }
  const cols = () => Number(grip.getAttribute('aria-valuenow'));
  ui.drag(grip, {
    start: () => ({ w: widthFor(cols()) }),
    move: (s, dx) => { const n = clamp(Math.round((s.w - dx - SIDE + GAP) / (CELL + GAP)), 2, maxCols()); if (n !== cols()) setCols(n, false); },
    end: () => setCols(cols()),
  });
  grip.addEventListener('keydown', (e) => { const d = { ArrowLeft: 1, ArrowRight: -1 }[e.key]; if (d) { e.preventDefault(); setCols(cols() + d); } });
  setCols(prefs.get('objects:cols', 3), false);
  events.on('prefs:change', ({ key }) => { const n = prefs.get('objects:cols', 3); if ((key === '*' || key === 'objects:cols') && n !== cols()) setCols(n, false); });
  new ResizeObserver(() => { if (cols() > maxCols()) setCols(maxCols(), false); }).observe(ui.layer);

  // --- Arrastrar una ficha ---
  function ghostFor(pack, object) {
    const s = core.resolved(pack), k = insertScale(object, pack, s, view) * view.zoom, side = Math.max(object.box.w, object.box.h);
    const css = clamp((side * k) / 0.8, 24, 4000), brush = core.brush();
    const c = thumbs.render(object, pack.builtin, Math.round(clamp(css * 1.5, 64, 900)), s.color && brush ? brush.color : undefined);
    c.style.width = c.style.height = `${css}px`;
    if (s.fit === 'real') c.style.transform = `rotate(${view.rot}rad)`;
    return h('div.obj-ghost', { 'data-ui': '', 'aria-hidden': 'true', style: { width: `${css}px`, height: `${css}px` } }, c);
  }
  const under = (e) => document.elementFromPoint(e.clientX, e.clientY);
  function dragHandlers(pack, object, el) {
    let ghost = null, mark = null;
    const clearMark = () => { mark?.el.classList.remove('before', 'after'); mark = null; };
    const stop = () => { ghost?.remove(); ghost = null; clearMark(); el.classList.remove('lifted'); dragging = false; if (stale) render(); };
    return {
      start() { dragging = true; el.classList.add('lifted'); ghost = ghostFor(pack, object); app.root.append(ghost); },
      move(e) {
        const t = under(e), inPanel = !!t && panel.el.contains(t);
        ghost.style.translate = `calc(${e.clientX}px - 50%) calc(${e.clientY}px - 50%)`;
        ghost.classList.toggle('small', inPanel);
        clearMark();
        const tile = inPanel && !pack.builtin && page.id === pack.id ? t.closest('.obj-tile') : null;
        if (tile && tile !== el && tile.dataset.id) {
          const r = tile.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
          tile.classList.add(after ? 'after' : 'before');
          mark = { el: tile, id: tile.dataset.id, after };
        }
      },
      end(e) {
        const t = under(e), target = mark;
        stop();
        if (target) {
          const list = core.pack(pack.id)?.objects ?? [], at = list.findIndex((o) => o.id === target.id);
          const before = target.after ? list[at + 1]?.id ?? null : target.id;
          if (before !== object.id) library.moveObject(pack.id, object.id, before);
        } else if (t && stage.contains(t)) {
          const r = stage.getBoundingClientRect();
          core.insert(object.id, view.toWorld(e.clientX - r.left, e.clientY - r.top));
        }
      },
      cancel: stop,
    };
  }

  // --- Piezas ---
  function tile({ pack, object }) {
    const fav = core.favs().objects.includes(object.id);
    const el = h('button.obj-tile', { type: 'button', title: object.name, 'aria-label': `Insertar ${object.name}`, dataset: { id: object.id }, class: pack.builtin ? '' : 'paper' },
      h('span.obj-pic', {}, thumbs.canvas(object, pack.builtin), fav && icon('obj-star-on', 13)), h('span.obj-name', {}, object.name));
    tileGesture(el, { tap: () => core.insert(object.id), menu: (at) => ui.menu(at, objectMenu(pack, object)), drag: dragHandlers(pack, object, el) });
    return el;
  }
  function packCard(pack) {
    const fav = core.favs().packs.includes(pack.id), cover = pack.objects.slice(0, 4);
    const el = h('button.obj-pack', { type: 'button', dataset: { pack: pack.id }, class: pack.builtin ? '' : 'paper', title: pack.description || pack.name },
      h('span.obj-cover', { class: cover.length ? '' : 'empty' }, cover.length ? cover.map((o) => thumbs.canvas(o, pack.builtin, 96)) : icon('objects', 30), fav && icon('obj-star-on', 14)),
      h('span.obj-name', {}, pack.name), h('small.muted', {}, plural(pack.objects.length)));
    tileGesture(el, { tap: () => open(pack.id), menu: (at) => ui.menu(at, packMenu(pack)) });
    return el;
  }
  const section = (title, nodes, cls, action) => nodes.length ? h('section.obj-section', {}, h('div.obj-title', {}, h('h3', {}, title), action), h(`div.${cls}`, {}, nodes)) : null;
  const byId = (ids) => ids.map(core.find).filter(Boolean);
  const favFirst = (list) => { const f = core.favs().packs; return [...list].sort((a, b) => f.includes(b.id) - f.includes(a.id)); };

  function home() {
    const own = favFirst(store.list()), fav = byId(core.favs().objects), recent = byId(prefs.get('objects:recent', [])).slice(0, cols());
    const create = h('button.obj-pack.new', { type: 'button', onclick: newPack }, h('span.obj-cover.empty', {}, icon('plus', 26)), h('span.obj-name', {}, 'Nuevo paquete'), h('small.muted', {}, 'Con tus dibujos'));
    return [
      section('Recientes', recent.map(tile), 'obj-grid'), section('Favoritos', fav.map(tile), 'obj-grid'),
      section('Mis paquetes', [...own.map(packCard), create], 'obj-packs'),
      section('Incluidos', favFirst(core.packs().filter((p) => p.builtin)).map(packCard), 'obj-packs'),
    ];
  }
  function results() {
    const found = search(core.packs(), query), limit = 60;
    if (!found.packs.length && !found.objects.length) return [h('p.obj-none.muted', {}, `Nada coincide con «${query.trim()}». Prueba con otra palabra o una etiqueta.`)];
    return [
      section('Paquetes', found.packs.map(packCard), 'obj-packs'), section('Objetos', found.objects.slice(0, limit).map(tile), 'obj-grid'),
      found.objects.length > limit && h('p.obj-none.muted', {}, `Y ${found.objects.length - limit} más. Escribe algo más concreto.`),
    ];
  }
  function packPage(pack) {
    const gear = ui.iconButton('settings', 'Cómo se insertan', () => ui.popover(gear, settingsCard(pack)));
    const more = ui.iconButton('more', `Opciones de ${pack.name}`, () => ui.menu(more, packMenu(pack)));
    const add = !pack.builtin && h('button.obj-add', { type: 'button', disabled: !selection.size, onclick: () => saveTo(pack.id) }, icon('obj-add', 20), 'Añadir la selección');
    return [
      h('div.obj-head', {}, ui.iconButton('back', 'Volver a los paquetes', back), h('div.grow', {}, h('strong', {}, pack.name), h('small.muted', {}, pack.description || plural(pack.objects.length))), gear, more),
      add,
      pack.objects.length ? h('div.obj-grid', {}, pack.objects.map((object) => tile({ pack, object })))
        : h('p.obj-none.muted', {}, 'Este paquete está vacío. Selecciona algo del lienzo y añádelo con el botón, o arrástralo hasta aquí.'),
      pack.objects.length > 0 && h('p.obj-none.muted', {}, 'Toca para insertar o arrastra al lienzo. Mantén pulsado para ver las opciones.'),
    ];
  }
  function render() {
    if (!panel.open || dragging) { stale = true; return; }
    stale = false;
    const pack = page.id ? core.pack(page.id) : null;
    if (page.id && !pack) page = { id: null };
    const top = panel.body.scrollTop, key = query.trim() ? 'q' : page.id ?? 'home', same = content.dataset.page === key;
    content.dataset.page = key;
    content.replaceChildren(...(query.trim() ? results() : pack ? packPage(pack) : home()).flat().filter(Boolean));
    panel.body.scrollTop = same ? top : key === 'home' ? scrollHome : 0;
  }
  function open(id) { if (!page.id && !query) scrollHome = panel.body.scrollTop; query = input.value = ''; page = { id }; render(); }
  const back = () => { page = { id: null }; render(); };
  events.on('selection:change', () => { const b = content.querySelector('.obj-add'); if (b) b.disabled = !selection.size; });

  // --- Ajustes de inserción ---
  function settingsCard(pack) {
    const s = core.settings(pack), set = (patch) => core.setSettings(pack, patch);
    const scale = h('div.obj-scale', { hidden: s.fit !== 'real' }, h('small.muted', {}, 'Escala del plano'),
      ui.segmented('Escala del plano', [[0, 'Dibujo'], [1, '1:1'], [20, '1:20'], [50, '1:50'], [100, '1:100']], s.scale, (v) => set({ scale: v })),
      h('small.muted', {}, '«Dibujo» usa la escala de Medidas; sin escala, 1:50.'));
    return h('div.obj-settings', {}, h('strong', {}, 'Tomar del pincel activo'),
      ui.toggleRow('Tipo de pincel', s.type, (v) => set({ type: v })), ui.toggleRow('Grosor', s.size, (v) => set({ size: v })), ui.toggleRow('Color y opacidad', s.color, (v) => set({ color: v })),
      h('strong', {}, 'Tamaño al insertar'),
      ui.segmented('Tamaño al insertar', [['screen', 'En pantalla'], ['real', 'Tamaño real']], s.fit, (v) => { set({ fit: v }); scale.hidden = v !== 'real'; }), scale);
  }

  // --- Menús ---
  const favItem = (kind, id) => { const on = core.favs()[kind].includes(id); return { icon: on ? 'obj-star-on' : 'obj-star', label: on ? 'Quitar de favoritos' : 'Añadir a favoritos', run: () => core.toggleFav(kind, id) }; };
  function objectMenu(pack, object) {
    const list = pack.objects, i = list.findIndex((o) => o.id === object.id);
    return [
      { icon: 'plus', label: 'Insertar', run: () => core.insert(object.id) }, favItem('objects', object.id),
      page.id !== pack.id && { icon: 'folder', label: `Ver «${pack.name}»`, run: () => open(pack.id) },
      { icon: 'copy', label: 'Copiar a otro paquete', run: () => copyTo(object, pack.id) },
      ...(pack.builtin ? [] : ['-',
        { icon: 'edit', label: 'Nombre y etiquetas', run: () => editObject(pack, object) },
        { icon: 'obj-add', label: 'Reemplazar con la selección', disabled: !selection.size, run: () => { if (core.replaceObject(pack.id, object.id)) ui.toast(`«${object.name}» actualizado`); } },
        { icon: 'back', label: 'Mover antes', disabled: i <= 0, run: () => library.moveObject(pack.id, object.id, list[i - 1].id) },
        { icon: 'forward', label: 'Mover después', disabled: i >= list.length - 1, run: () => library.moveObject(pack.id, object.id, list[i + 2]?.id ?? null) },
        { icon: 'trash', label: 'Eliminar', danger: true, run: () => removeObject(pack, object) }]),
    ].filter(Boolean);
  }
  function packMenu(pack) {
    return [
      favItem('packs', pack.id),
      ...(pack.builtin ? [] : [
        { icon: 'obj-add', label: 'Añadir la selección', disabled: !selection.size, run: () => saveTo(pack.id) },
        { icon: 'edit', label: 'Nombre y descripción', run: () => editPack(pack) }]),
      { icon: 'copy', label: pack.builtin ? 'Copiar a mis paquetes' : 'Duplicar', run: () => { const p = store.put(freshCopy(pack, { name: `${pack.name} (copia)` })); open(p.id); } },
      { icon: 'export', label: 'Exportar paquete', run: () => exportPack(pack) },
      ...(pack.builtin ? [] : ['-', { icon: 'trash', label: 'Eliminar paquete', danger: true, run: () => removePack(pack) }]),
    ];
  }
  const homeMenu = () => [
    { icon: 'plus', label: 'Nuevo paquete', run: newPack }, { icon: 'import', label: 'Importar paquete', run: importPack }, '-',
    { icon: 'plus', label: 'Más columnas', disabled: cols() >= maxCols(), run: () => setCols(cols() + 1) },
    { icon: 'minus', label: 'Menos columnas', disabled: cols() <= 2, run: () => setCols(cols() - 1) },
  ];

  // --- Diálogos y acciones ---
  async function form(title, label, fields) {
    const inputs = fields.map((f) => h('input.field', { value: f.value ?? '', placeholder: f.placeholder ?? '', 'aria-label': f.label, maxLength: f.max ?? 120 }));
    const values = () => inputs.map((i) => i.value);
    const result = ui.dialog({
      title, actions: [{ label: 'Cancelar', value: null }, { label, primary: true, value: values }],
      render: (close) => h('form.obj-form', { onsubmit: (e) => { e.preventDefault(); close(values()); } },
        fields.map((f, i) => h('label', {}, h('small.muted', {}, f.label), inputs[i])), h('button', { type: 'submit', hidden: true })),
    });
    inputs[0].focus(); inputs[0].select();
    return result;
  }
  const packFields = (p = {}) => [{ label: 'Nombre', value: p.name ?? 'Mi paquete' }, { label: 'Descripción (opcional)', value: p.description, max: 400 }];
  async function newPack() {
    const v = await form('Nuevo paquete', 'Crear', packFields());
    if (!v) return null;
    const p = library.create(v[0], v[1].trim());
    open(p.id);
    return p;
  }
  async function editPack(pack) {
    const v = await form('Nombre y descripción', 'Guardar', packFields(pack));
    if (v) library.editPack(pack.id, (p) => ({ name: v[0].trim() || p.name, description: v[1].trim() }));
  }
  async function removePack(pack) {
    const ok = await ui.confirm(`Eliminar «${pack.name}»`, `Se borrarán sus ${plural(pack.objects.length)} de todos tus dispositivos. Lo que ya insertaste en los dibujos no cambia.`, 'Eliminar', true);
    if (ok) library.removePack(pack.id);
  }
  async function editObject(pack, object) {
    const v = await form('Nombre y etiquetas', 'Guardar', [{ label: 'Nombre', value: object.name }, { label: 'Etiquetas, separadas por comas', value: object.tags.join(', '), max: 400 }]);
    if (v) library.editObject(pack.id, object.id, { name: v[0].trim() || object.name, tags: parseTags(v[1]) });
  }
  function removeObject(pack, object) {
    const list = core.pack(pack.id).objects, next = list[list.findIndex((o) => o.id === object.id) + 1]?.id ?? null;
    library.removeObject(pack.id, object.id);
    ui.toast(`«${object.name}» eliminado`, { action: 'Deshacer', ms: 6000, run: () => { library.addObject(pack.id, object); library.moveObject(pack.id, object.id, next); } });
  }
  /** Lista de paquetes propios para elegir destino. Devuelve el paquete o null. */
  async function choosePack(title) {
    const own = store.list();
    if (!own.length) return newPack();
    const id = await ui.dialog({
      title, width: 340, actions: [],
      render: (close) => h('div.menu', {}, own.map((p) => h('button.menu-item', { type: 'button', onclick: () => close(p.id) }, icon('folder', 18), h('span.grow', {}, p.name), h('small.muted', {}, plural(p.objects.length)))),
        h('button.menu-item', { type: 'button', onclick: () => close('+') }, icon('plus', 18), 'Nuevo paquete')),
    });
    return id === '+' ? newPack() : id ? store.get(id) : null;
  }
  async function copyTo(object, fromId) {
    const p = await choosePack('Copiar a');
    if (!p) return;
    const [copy] = freshCopy({ name: '', objects: [object] }).objects;
    library.addObject(p.id, copy);
    if (p.id !== fromId) ui.toast(`«${object.name}» copiado a «${p.name}»`);
  }
  function saveTo(packId) {
    const object = core.addSelection(packId), pack = store.get(packId);
    if (object) ui.toast(`Guardado en «${pack.name}»`, { action: 'Poner nombre', ms: 5000, run: () => editObject(pack, object) });
    return object;
  }
  async function chooseAndAdd() {
    if (!selection.size) return ui.toast('Selecciona algo del lienzo primero');
    const ids = selection.ids, p = await choosePack('Guardar como objeto');
    if (!p) return null;
    selection.set(ids);
    return saveTo(p.id);
  }
  async function exportPack(pack) {
    try { download(`${slug(pack.name) || 'paquete'}.masmelo-objetos.json`, await packToFile(pack, app.assets)); }
    catch (err) { console.error('[objetos] exportar', err); ui.toast('No se pudo exportar el paquete', { error: true }); }
  }
  function importPack() {
    const file = h('input', { type: 'file', accept: '.json,application/json', onchange: () => { if (file.files[0]) importFile(file.files[0]); } });
    file.click();
  }
  async function importFile(blob) {
    try {
      const packs = await packsFromFile(JSON.parse(await blob.text()), app.assets);
      const added = packs.map((p) => store.put(store.known(p.id) || core.pack(p.id) ? freshCopy(p) : p));
      ui.toast(added.length === 1 ? `«${added[0].name}» importado` : `${added.length} paquetes importados`);
      open(added[0].id);
      return added;
    } catch (err) { console.warn('[objetos] importar', err); ui.toast('El archivo no es un paquete de objetos de Masmelo', { error: true }); return []; }
  }

  // --- Soltar la selección sobre el panel ---
  let lit = null;
  const targetOf = (el) => el.closest('[data-pack]')?.dataset.pack ?? page.id;
  watchSelectionDrag(app, panel.el, {
    over(el) {
      lit?.classList.remove('drop'); lit = null;
      if (!el) return;
      lit = (store.get(targetOf(el)) && el.closest('[data-pack]')) || panel.el; lit.classList.add('drop');
    },
    drop(el) { const id = targetOf(el); if (store.get(id)) saveTo(id); else chooseAndAdd(); },
  });

  render();
  return { panel, refresh: render, chooseAndAdd, importFile, open };
}
