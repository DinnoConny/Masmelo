// Color: rueda de color, paletas y cuentagotas.

import { newId } from '../../core/util.js';
import { installPicker } from './picker.js';
import { createColorWheel } from './color-wheel.js';
import { createStrip } from './strip.js';
import { defaultPalettes, pushRecent } from './palettes.js';

const ICONS = {
  picker: '<path d="M4.500 19.500l.8-3.300 8-8 2.500 2.500-8 8z"/><path d="M12.300 7.200l4.500 4.500M14.800 8.200l2.200-2.300a1.800 1.800 0 012.600 2.600l-2.300 2.200"/>',
  'color-alpha': '<circle cx="12" cy="12" r="7.500"/><path d="M12 4.500v15M12 8h6.300M12 12h7.500M12 16h6.300"/>',
  'color-copy-style': '<path d="M5 18c4 1.500 5-6 8-6.500 2.500-.4 2 3 6 1.500"/><circle cx="7" cy="7" r="2.500"/><path d="M13 7h6"/>',
  'color-grip': '<path d="M9 6v.1M9 12v.1M9 18v.1M15 6v.1M15 12v.1M15 18v.1" stroke-width="2.400"/>',
  'color-strip': '<rect x="3.500" y="9" width="17" height="6.500" rx="2.500"/><path d="M9.200 9v6.500M14.800 9v6.500"/>',
  'color-star': '<path d="M12 2.8l2.8 6 6.500.8-4.800 4.500 1.300 6.500L12 17.400l-5.800 3.200 1.300-6.500L2.700 9.600l6.500-.8z" fill="currentColor" stroke="none"/>',
  'color-up': '<path d="M6 14.500l6-6 6 6"/>',
};

export function install(app) {
  const { prefs, ui, commands, style } = app;
  for (const [name, markup] of Object.entries(ICONS)) ui.registerIcon(name, markup);

  const defaults = defaultPalettes();
  const store = {
    palettes: () => prefs.get('palettes', null) ?? defaults,
    setPalettes: (list) => prefs.set('palettes', list),
    active() { const list = this.palettes(); return list.find((p) => p.id === prefs.get('palette', null)) ?? list[0] ?? null; },
    setActive: (id) => prefs.set('palette', id),
    recents: () => prefs.get('recentColors', []),
    remember: (hex) => prefs.set('recentColors', pushRecent(prefs.get('recentColors', []), hex)),
    newId,
  };
  const picker = installPicker(app, { onPick: store.remember });
  const wheel = createColorWheel(app, store, picker);
  const openPalettes = (anchor, opts) => wheel.open(anchor, { ...opts, mode: 'palettes' });
  const apply = (hex) => { style.set({ color: hex }); store.remember(hex); };
  /** Menú con todas las paletas para elegir la que se ve junto a la rueda. */
  function choosePalette(anchor, opts) {
    const active = store.active();
    return ui.menu(anchor, [
      ...store.palettes().map((p) => ({ label: p.name, icon: 'color-strip', checked: p.id === active?.id, run: () => store.setActive(p.id) })), '-',
      { icon: 'edit', label: 'Editar paletas', run: () => openPalettes(anchor) },
    ], opts);
  }

  commands.register({ id: 'color.pick', title: 'Cuentagotas', group: 'Color', keys: ['i'], run: () => (app.tools.active?.id === 'picker' ? picker.cancel() : app.tools.activate('picker')) });
  commands.register({ id: 'color.palettes', title: 'Paletas', group: 'Color', run: () => openPalettes(null) });
  commands.register({ id: 'color.open', title: 'Elegir color', group: 'Color', keys: ['c'], run: () => (wheel.isOpen ? wheel.close() : wheel.open(null)) });

  app.events.on('app:ready', wheel.warm);                            // la carta se dibuja en un rato libre

  return {
    /**
     * Abre la rueda de color. `target`: { x, y, inner } (px de ventana) alrededor de la rueda de herramientas, con su
     * centro y su radio exterior; null, lo mismo con la rueda que haya; o un elemento o un punto, y se abre en la esquina
     * libre más cercana. Sin `value` trabaja con el estilo activo.
     * onInput(color, opacity) mientras se mueve y onChange(color, opacity) al soltar.
     * mode: 'chart' | 'hsl' | 'rgb' | 'palettes' (la carta con la tarjeta de paletas).
     * Abierta, la raíz lleva la clase color-open si rodea la rueda, y sigue a 'wheel:move'. Eventos: 'color:open' y 'color:close'.
     */
    open: wheel.open,
    close: () => wheel.close(),
    get isOpen() { return wheel.isOpen; },
    /** Promesa con el color tocado en el lienzo, o null si se cancela. */
    pick: picker.pick,
    openPalettes,
    /** Paleta elegida: { id, name, colors: [8 × '#rrggbb' | null] } o null. Cambia con las preferencias 'palette' y 'palettes'. */
    palette: () => store.active(),
    choosePalette, apply,
    /** La paleta elegida como tira horizontal de botones, para colocarla donde convenga. */
    strip: () => createStrip(app, store, { choosePalette, apply }),
  };
}
