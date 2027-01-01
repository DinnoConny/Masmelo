// Ajustes: ventana con pestañas, papel y mesa de trabajo, vista, atajos e instalación.

import { createDialog } from './dialog.js';
import { BACKGROUNDS, TEXTURES, paintPaper, swatch } from './paper.js';
import { PRESETS, UNITS, makePage, center, isLandscape, turn, describe, installArtboard } from './artboard.js';
import { installViewTools } from './viewtools.js';
import { createKeyEditor, prettyKey } from './keys.js';
import { createTestPad, respond, TOUCH } from './pressure.js';
import { canPrompt, onInstallChange, promptInstall, isInstalled, installSteps, registerWorker } from './pwa.js';

export function install(app) {
  const { ui, doc, view, prefs, events, commands, scene, tools, root } = app;
  const { h, icon } = ui;
  const dialog = createDialog({ ui, root, prefs });
  const artboard = installArtboard(app);
  const camera = installViewTools(app);

  scene.underlay('10-paper', (ctx, env) => {
    const { paper, background } = doc.settings;
    if (!paper || paper === 'plain' || background === 'transparent') return;
    paintPaper(ctx, paper, env.exporting ? env.rect : view.visible(), env.zoom);
  });

  // --- piezas ---
  const stack = (...c) => h('div.settings-stack', {}, ...c);
  const note = (text) => h('p.settings-note', {}, text);
  const field = (label, control, hint) => h('label.settings-field', {}, h('span', {}, label, hint && h('small.muted', {}, hint)), control);
  /** groups: [[valor, texto]] o { grupo: [[valor, texto]] } */
  function select(label, groups, value, onchange, hint) {
    const option = ([v, text]) => h('option', { value: v, selected: v === value }, text);
    const el = h('select.field', { 'aria-label': label, onchange: () => onchange(el.value) },
      Array.isArray(groups) ? groups.map(option) : Object.entries(groups).map(([name, list]) => h('optgroup', { label: name }, list.map(option))));
    return field(label, el, hint);
  }
  const prefToggle = (key, label, fallback, hint) => ui.toggleRow(label, prefs.get(key, fallback), (v) => prefs.set(key, v), hint);
  const prefChoice = (key, label, options, fallback) => h('div.settings-choice', {}, h('span', {}, label), ui.segmented(label, options, prefs.get(key, fallback), (v) => prefs.set(key, v)));
  const millis = (key, label, fallback, min, max) => ui.slider({
    label, min, max, step: 10, value: prefs.get(key, fallback), format: (v) => `${Math.round(v)} ms`, parse: (t) => parseFloat(t), oninput: (v) => prefs.set(key, v),
  });
  const toolOptions = (ids) => ids.filter(([id]) => id === 'none' || id === 'auto' || id === 'draw' || tools.get(id));

  // --- Lienzo ---
  function backgrounds() {
    const s = doc.settings;
    const set = (patch, merge) => doc.commit('Fondo', (tx) => tx.settings(patch), merge ? { merge: 'background' } : undefined);
    const known = BACKGROUNDS.find((b) => b.background === s.background && b.paper === s.paper);
    const card = (b, on, onclick, extra) => h('button.paper-card', { type: 'button', 'aria-pressed': String(on), class: on ? 'on' : '', onclick }, swatch(b.background, b.paper), h('span', {}, b.name), extra);
    const custom = card({ name: 'A medida', background: s.background === 'transparent' ? '#ffffff' : s.background, paper: s.paper }, !known, (e) => {
      const start = s.background === 'transparent' ? '#ffffff' : s.background;
      if (app.features.color?.open) app.features.color.open(e.currentTarget, { value: start, opacity: 1, onInput: (c) => set({ background: c }, true), onChange: (c) => set({ background: c }, true) });
      else { const native = h('input', { type: 'color', value: start }); native.oninput = () => set({ background: native.value }, true); native.click(); }
    }, icon('edit', 16));
    return stack(h('div.paper-grid', {}, BACKGROUNDS.map((b) => card(b, b === known, () => set({ background: b.background, paper: b.paper }))), custom),
      h('div.settings-choice', {}, h('span', {}, 'Textura'), ui.segmented('Textura', TEXTURES, s.paper ?? 'plain', (paper) => set(s.background === 'transparent' ? { paper, background: '#ffffff' } : { paper }))));
  }
  function artboards() {
    const a = doc.settings.artboard, unit = prefs.get('artboardUnit', 'px');
    const where = () => (a ? center(a) : view.center);
    const apply = (page, label) => { artboard.set(page, label); if (page) artboard.show(); };
    const tileFor = (p) => {
      const on = a?.preset === p.id, k = 30 / Math.max(p.w, p.h);
      return h('button.page-card', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), onclick: () => apply(makePage(p.w, p.h, where(), p.id, a && a.w !== a.h && a.preset !== 'custom' ? isLandscape(a) === isLandscape(PRESETS.find((q) => q.id === a.preset) ?? a) ? null : !isLandscape(p) : null)) },
        h('i', { style: { width: `${p.w * k}px`, height: `${p.h * k}px` } }), h('span', {}, p.name));
    };
    const side = (key, label) => {
      const input = h('input.field', { type: 'text', inputMode: 'decimal', 'aria-label': label, value: a ? String(Math.round((a[key] / UNITS[unit]) * 100) / 100).replace('.', ',') : '' });
      input.addEventListener('change', () => {
        const v = parseFloat(input.value.replace(',', '.')) * UNITS[unit];
        if (!(v >= 1 && v <= 500000)) { dialog.refresh('Lienzo'); return; }
        const r = doc.settings.artboard ?? { w: v, h: v }, size = { w: r.w, h: r.h, [key]: v };
        apply(makePage(size.w, size.h, where()));
      });
      return h('label.size-field', {}, h('small.muted', {}, label), input);
    };
    return stack(
      h('div.page-grid', {}, h('button.page-card', { type: 'button', class: a ? '' : 'on', 'aria-pressed': String(!a), onclick: () => apply(null, 'Quitar la mesa') }, h('i.endless', {}), h('span', {}, 'Infinito')), PRESETS.map(tileFor)),
      h('div.size-row', {}, side('w', 'Ancho'), side('h', 'Alto'),
        ui.segmented('Unidad', Object.keys(UNITS).map((u) => [u, u]), unit, (u) => { prefs.set('artboardUnit', u); dialog.refresh('Lienzo'); })),
      a && h('div.settings-actions', {},
        h('div.size-turn', {}, ui.segmented('Orientación', [[false, 'Vertical'], [true, 'Horizontal']], a.w === a.h ? null : isLandscape(a), (wide) => { if (a.w !== a.h && wide !== isLandscape(a)) apply(turn(a), 'Girar la mesa'); })),
        h('button.btn', { type: 'button', onclick: () => { dialog.close(); artboard.show(); artboard.edit(); } }, 'Mover y cambiar tamaño')),
      h('div.settings-actions', {}, h('button.btn', { type: 'button', onclick: () => artboard.fitToDrawing() }, 'Ajustar al dibujo'), a && h('span.muted', {}, describe(a, unit))));
  }

  // --- Interacción ---
  function fingers() {
    return stack(
      select('Un dedo', toolOptions([['auto', 'Automático'], ['draw', 'Dibujar'], ['pan', 'Mover el lienzo'], ['select', 'Seleccionar'], ['nudge', 'Empujar trazos'], ['slice', 'Goma'], ['none', 'Nada']]),
        prefs.get('fingerAction', 'auto'), (v) => prefs.set('fingerAction', v), 'Automático: dibuja hasta que uses un lápiz; después mueve el lienzo. Si un dedo dibuja sin querer, elige Mover el lienzo'),
      prefToggle('zoomGesture', 'Pellizcar para ampliar', true), prefToggle('rotateGesture', 'Girar con dos dedos', true),
      prefToggle('snapRotation', 'Enderezar al soltar', true, 'El giro se ajusta a 0°, 90°, 180° y 270° si está cerca'));
  }
  function taps() {
    const groups = { '': [['', 'Nada']] };
    for (const c of commands.list()) if (c.title) (groups[c.group ?? 'Otros'] ??= []).push([c.id, c.title]);
    const row = (n, label, fallback) => select(label, groups, prefs.get(`tap${n}`, fallback) ?? '', (v) => prefs.set(`tap${n}`, v));
    return stack(row(2, 'Toque con dos dedos', 'undo'), row(3, 'Toque con tres dedos', 'redo'), row(4, 'Toque con cuatro dedos', 'ui.toggle'));
  }
  const holds = () => stack(
    select('Mantener pulsado', toolOptions([['select', 'Seleccionar'], ['picker', 'Tomar un color'], ['nudge', 'Empujar trazos'], ['slice', 'Goma'], ['pan', 'Mover el lienzo'], ['none', 'Nada']]), prefs.get('holdAction', 'select'), (v) => prefs.set('holdAction', v)),
    millis('holdMs', 'Tiempo para mantener pulsado', 480, 250, 1200),
    prefToggle('shapeHold', 'Formas perfectas', true, 'Al quedarte quieto al final del trazo se convierte en línea, círculo o polígono'),
    millis('shapeHoldMs', 'Tiempo para la forma', 500, 250, 1500),
    !app.features.selection && prefToggle('highlightSelection', 'Resaltar la selección', true, 'Atenúa lo que no está seleccionado'));
  const wheel = () => stack(prefChoice('wheel', 'Rueda del ratón', [['zoom', 'Ampliar'], ['pan', 'Desplazar']], 'zoom'),
    note('Con Ctrl la rueda siempre amplía. Con la barra espaciadora o el botón central se mueve el lienzo.'));

  // --- Lápiz ---
  function pressure() {
    const pad = createTestPad(app);
    const names = (v) => (Math.abs(v) < 0.03 ? 'Normal' : `${v > 0 ? 'Suave' : 'Firme'} ${Math.round(Math.abs(v) * 100)}`);
    const off = events.on('prefs:change', ({ key }) => { if (!pad.el.isConnected) off(); else if (['pressure', 'pressureCurve', 'pressureTouch'].includes(key)) pad.redraw(); });
    return stack(
      prefToggle('pressure', 'Presión', true, 'El grosor y la intensidad siguen la fuerza del lápiz'),
      prefChoice('pressureTouch', 'Sensibilidad', TOUCH, 'normal'), note('Suave engorda con poca fuerza. Fuerte pide apretar más. Solo cambia los trazos nuevos.'),
      prefToggle('tilt', 'Inclinación', true, 'Los lápices sombrean más ancho al tumbarlos'),
      ui.slider({
        label: 'Ajuste fino', min: -1, max: 1, step: 0.05, value: prefs.get('pressureCurve', 0), format: names,
        parse: (t) => { const n = parseFloat(t.replace(/[^\d.-]/g, '')) / 100; return /firme/i.test(t) ? -n : n; }, oninput: (v) => prefs.set('pressureCurve', Math.abs(v) < 0.03 ? 0 : v),
      }), pad.el);
  }
  function penButtons() {
    const list = (...first) => { const seen = new Set(); return [...first, ...tools.list().filter((t) => t.id !== 'brush').map((t) => [t.id, t.name ?? t.id])].filter(([id]) => tools.get(id) && !seen.has(id) && seen.add(id)); };
    const row = (key, label, fallback, hint) => select(label, list(), prefs.get(key, fallback), (v) => prefs.set(key, v), hint);
    return stack(row('penEraser', 'Goma del lápiz', 'slice'), row('penButton', 'Botón del lápiz', 'select', 'Mantén el botón pulsado al apoyar el lápiz'));
  }
  function latency() {
    const probe = document.createElement('canvas').getContext('2d', { desynchronized: true }).getContextAttributes?.();
    if (!probe?.desynchronized) return note('Este navegador ya elige cómo dibujar con menos retraso; no hay nada que ajustar.');
    return ui.toggleRow('Dibujo de baja latencia', prefs.get('lowLatency', /Android/.test(navigator.userAgent)), (v) => {
      prefs.set('lowLatency', v); ui.toast('Se aplica al recargar', { action: 'Recargar', ms: 6000, run: reload });
    }, 'La tinta sigue más de cerca al lápiz. Desactívalo si ves parpadeos.');
  }

  // --- Aplicación ---
  async function reload() { try { await app.features.gallery?.flush?.(); } finally { location.reload(); } }
  const screen = () => stack(
    camera.canFull && h('button.menu-item', { type: 'button', onclick: camera.toggleFull }, icon('fullscreen', 18), h('span.grow', {}, 'Pantalla completa')),
    h('button.menu-item', { type: 'button', onclick: () => { dialog.close(); camera.present(); } }, icon('eye', 18), h('span.grow', {}, 'Modo presentación', h('small.muted', {}, 'Solo el dibujo. Se sale con Esc o con la cruz de la esquina'))),
    prefToggle('presentHalo', 'Mostrar el puntero al presentar', true),
    'wakeLock' in navigator && prefToggle('wakeLock', 'Mantener la pantalla encendida al dibujar', true),
    h('div.settings-choice', {}, h('span', {}, 'Nitidez del lienzo'), ui.segmented('Nitidez del lienzo', [[1.5, 'Ligera'], [2.5, 'Normal'], [4, 'Máxima']], prefs.get('maxDpr', 2.5), (v) => { prefs.set('maxDpr', v); scene.resize(); })));
  function installing() {
    if (isInstalled()) return note('Masmelo ya está instalado en este dispositivo.');
    if (canPrompt()) return h('button.btn.primary', { type: 'button', onclick: async () => { await promptInstall(); dialog.refresh('Aplicación'); } }, 'Instalar Masmelo');
    return stack(h('ol.settings-steps', {}, installSteps().map((t) => h('li', {}, t))),
      !window.isSecureContext && note('Para instalarla y usarla sin conexión hay que abrirla por HTTPS.'));
  }
  function backup() {
    const save = () => {
      const blob = new Blob([JSON.stringify({ app: 'masmelo', kind: 'prefs', v: 1, prefs: prefs.all() }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob), a = h('a', { href: url, download: 'masmelo-ajustes.json' });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    };
    const pick = h('input', {
      type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
        const file = pick.files[0]; pick.value = '';
        if (!file) return;
        let next = null;
        try { next = readBackup(await file.text()); } catch { ui.toast('Ese archivo no es una copia de ajustes de Masmelo', { error: true }); return; }
        if (!await ui.confirm('Importar ajustes', 'Sustituye los ajustes, atajos y pinceles de este dispositivo y recarga la página.', 'Importar')) return;
        prefs.replace(next); reload();
      },
    });
    return stack(note('Ajustes, atajos, pinceles de la rueda y posición de los paneles. Los dibujos no van en este archivo.'),
      h('div.settings-actions', {}, h('button.btn', { type: 'button', onclick: save }, 'Exportar ajustes'), h('button.btn', { type: 'button', onclick: () => pick.click() }, 'Importar ajustes'), pick));
  }
  function storage() {
    const text = h('p.settings-note', {}, 'Calculando…'), meter = h('div.storage', { hidden: true }, h('i'));
    const keep = h('button.btn', { type: 'button', hidden: true, onclick: async () => { const ok = await navigator.storage.persist(); ui.toast(ok ? 'El navegador conservará los dibujos' : 'El navegador no lo permitió'); keep.hidden = ok; } }, 'Proteger el almacenamiento');
    if (!navigator.storage?.estimate) text.textContent = 'El navegador no informa del espacio usado.';
    else navigator.storage.estimate().then(async ({ usage = 0, quota = 0 }) => {
      text.textContent = `${bytes(usage)} usados de ${bytes(quota)} disponibles en este dispositivo.`;
      meter.hidden = !quota; meter.firstChild.style.width = `${Math.max(1, (usage / quota) * 100)}%`;
      if (navigator.storage.persist) keep.hidden = await navigator.storage.persisted();
    }).catch(() => { text.textContent = 'No se pudo consultar el espacio.'; });
    return stack(text, meter, h('div.settings-actions', {}, keep));
  }

  // --- Ayuda ---
  const guide = (rows) => h('dl.help-list', {}, rows.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
  const title = (id) => commands.get(id)?.title ?? 'Nada';
  const gestures = () => guide([
    ['Lápiz', 'Dibuja con la herramienta elegida en la rueda. La goma del lápiz enmascara.'],
    ['Mantener pulsado', 'Selecciona lo que hay debajo sin cambiar de herramienta.'],
    ['Quieto al final del trazo', 'Lo convierte en una forma limpia.'],
    ['Dos dedos', 'Mueven, amplían y giran el lienzo.'],
    ...[[2, 'dos', 'undo'], [3, 'tres', 'redo'], [4, 'cuatro', 'ui.toggle']].map(([n, t, d]) => [`Toque con ${t} dedos`, title(prefs.get(`tap${n}`, d))]),
    ['Capas', 'Toca una para activarla y otra vez para sus opciones. Dos toques la enfocan. Arrastra la miniatura para ordenar y pasa el dedo por los ojos para ocultar varias.'],
    ['Zoom en la barra', 'Tócalo para elegir un valor, girar o restablecer la vista.'],
  ]);
  const shortcuts = () => stack(guide(['undo', 'redo', 'tool.pan', 'tool.zoom', 'tool.rotate', 'view.fit', 'view.reset', 'layers.add', 'fullscreen', 'present', 'ui.toggle', 'settings.open'].map((id) => {
    const c = commands.get(id), k = c && commands.keysOf(c)[0];
    return k && [prettyKey(k), c.title];
  })), h('div.settings-actions', {}, h('button.btn', { type: 'button', onclick: () => dialog.open('Atajos') }, 'Ver y cambiar todos')));

  const add = (tab, order, id, name, render) => dialog.addSection({ tab, order, id, title: name, render });
  add('Lienzo', 10, 'background', 'Fondo', backgrounds); add('Lienzo', 20, 'artboard', 'Mesa de trabajo', artboards);
  add('Interacción', 10, 'fingers', 'Dedos', fingers); add('Interacción', 20, 'taps', 'Toques', taps); add('Interacción', 30, 'holds', 'Mantener pulsado', holds); add('Interacción', 40, 'wheel', 'Ratón', wheel);
  add('Lápiz', 10, 'pressure', 'Presión e inclinación', pressure); add('Lápiz', 20, 'pen-buttons', 'Botones', penButtons); add('Lápiz', 30, 'latency', 'Respuesta', latency);
  add('Atajos', 10, 'keys', '', createKeyEditor(app));
  add('Aplicación', 10, 'screen', 'Pantalla', screen); add('Aplicación', 20, 'install', 'Instalar', installing); add('Aplicación', 30, 'backup', 'Copia de los ajustes', backup); add('Aplicación', 40, 'storage', 'Espacio', storage);
  add('Ayuda', 10, 'gestures', 'Gestos', gestures); add('Ayuda', 20, 'shortcuts', 'Teclado', shortcuts);

  // La pestaña Lienzo refleja el documento; con el selector de color abierto espera a que se cierre para no quitarle el ancla.
  let stale = false;
  events.on('doc:change', ({ meta }) => { if (!meta || !dialog.isOpen) return; if (root.querySelector('.popover')) stale = true; else dialog.refresh('Lienzo'); });
  new MutationObserver(() => { if (stale && !root.querySelector('.popover')) { stale = false; dialog.refresh('Lienzo'); } }).observe(root, { childList: true });
  events.on('doc:load', () => dialog.refresh('Lienzo'));
  events.on('commands:change', () => dialog.refresh('Atajos'));
  onInstallChange(() => dialog.refresh('Aplicación'));

  ui.bar('end', ui.iconButton('settings', 'Ajustes', () => dialog.open()), 70);
  commands.register({ id: 'settings.open', title: 'Ajustes', group: 'Vista', keys: ['ctrl+,'], run: () => dialog.open() });
  commands.register({ id: 'help.open', title: 'Ayuda', group: 'Vista', keys: ['f1'], run: () => dialog.open('Ayuda') });
  registerWorker(app);

  return {
    open: dialog.open, close: dialog.close, addSection: dialog.addSection,
    present: camera.present, artboard,
    /** Presión 0..1 con la sensibilidad y la curva elegidas; con la presión apagada, siempre 0.5. */
    pressure: (p) => respond(p, prefs),
  };
}

export function readBackup(text) {
  const data = JSON.parse(text);
  if (data?.app !== 'masmelo' || data.kind !== 'prefs' || !data.prefs || typeof data.prefs !== 'object' || Array.isArray(data.prefs)) throw new Error('formato');
  return data.prefs;
}
export function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1).replace('.', ',')} ${units[i]}`;
}
