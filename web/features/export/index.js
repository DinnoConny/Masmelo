// Exportar: imagen, PDF, SVG, PSD, DXF y copia .masmelo.

import { createExporter } from './exporter.js';
import { openDialog } from './dialog.js';
import { unpackNative } from './native.js';

export function install(app) {
  const exporter = createExporter(app);
  let opened = null;
  /** Abre el diálogo. { region } fuerza la zona inicial. */
  const open = (options) => {
    app.ui.closeRightPanels();
    return opened ??= openDialog(app, exporter, options).finally(() => { opened = null; });
  };

  app.ui.bar('end', app.ui.iconButton('export', 'Exportar', () => open()), 60);
  app.commands.register({ id: 'export.open', title: 'Exportar', group: 'Archivo', keys: ['ctrl+e'], run: () => open() });
  app.events.on('app:ready', () => app.features.selection?.addAction?.({
    id: 'export', icon: 'export', label: 'Exportar', order: 80, when: (items) => items.length > 0, run: () => open({ region: 'selection' }),
  }));
  return { open, render: exporter.render, unpack: unpackNative };
}
