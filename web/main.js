// Arranque. Cada funcionalidad se carga por separado: si un módulo no carga, el resto sigue.
import { createApp } from './core/app.js';

// El orden solo decide quién se instala antes; los módulos se hablan por los registros de app.
export const FEATURES = [
  'gallery', 'ink', 'text', 'eraser', 'nudge', 'selection', 'color', 'wheel', 'layers',
  'grid', 'guides', 'measure', 'objects', 'images', 'pdf', 'export', 'settings',
  'penlog',
];

export async function loadFeatures(ids = FEATURES) {
  const loaded = await Promise.all(ids.map(async (id) => {
    try { const m = await import(`./features/${id}/index.js`); return { id, install: m.install }; }
    catch (err) { console.error(`[módulo ${id}] no se pudo cargar`, err); return null; }
  }));
  return loaded.filter(Boolean);
}

/** La galería es lo primero que se ve: se carga antes, y el resto mientras se mira. */
function loadPage(ids) {
  const first = !/^#d=/.test(location.hash) && ids.includes('gallery') ? import('./features/gallery/index.js') : null;
  const rest = first?.then(() => {}, () => {});
  return ids.map((id) => {
    const load = id === 'gallery' && first ? first : Promise.resolve(rest).then(() => import(`./features/${id}/index.js`));
    load.catch(() => {});                      // el fallo se cuenta al instalarlo
    return { id, install: async (app) => (await load).install(app) };
  });
}

const root = document.querySelector('#app');
if (root) {
  const only = new URLSearchParams(location.search).get('features'), ids = only ? only.split(',') : FEATURES;
  root.classList.toggle('at-gallery', ids.includes('gallery'));      // que no asome el lienzo mientras tanto
  window.app = await createApp(root, { features: loadPage(ids) });
  if (!window.app.features.gallery) root.classList.remove('at-gallery');
}
