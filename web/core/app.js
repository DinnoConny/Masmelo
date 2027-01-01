// Composición: crea el núcleo y enchufa las funcionalidades. Cada una se instala aislada:
// si una falla, las demás siguen funcionando.

import { createEmitter } from './util.js';
import { createKinds, createBrushes, createCommands, createPrefs } from './registry.js';
import { createDoc } from './doc.js';
import { createView } from './view.js';
import { createAssets } from './assets.js';
import { createScene } from './scene.js';
import { createTools, createStyle, createSelection } from './tools.js';
import { createMotion } from './motion.js';
import { createInput } from './input.js';
import { createUI } from './ui.js';

/**
 * features: [{ id, install(app) }]. install puede ser async y devolver una API pública,
 * que queda en app.features[id] para consultas entre módulos.
 */
export async function createApp(root, { features = [], prefsKey } = {}) {
  const events = createEmitter();
  const prefs = createPrefs(events, prefsKey);
  const stage = document.createElement('div');
  stage.className = 'stage'; stage.tabIndex = -1;
  root.append(stage);

  const kinds = createKinds();
  const doc = createDoc({ kinds, events });
  const view = createView(events);
  const assets = createAssets(events, prefs.get('imageMemory', null));
  const ui = createUI({ root, prefs, events });
  const brushes = createBrushes(events);
  const commands = createCommands({ prefs, events });
  const tools = createTools(events);
  const scene = createScene({ stage, doc, kinds, view, events, assets, prefs });
  const style = createStyle({ prefs, events, tools });
  const selection = createSelection({ doc, events });
  const motion = createMotion({ view, events, animate: scene.animate });
  const input = createInput({ stage, view, tools, prefs, events, commands, motion });

  const app = {
    root, stage, events, prefs, kinds, doc, view, assets, ui, brushes, commands, tools, scene, motion, style, selection, input,
    features: {},
    /**
     * Puntos de extensión del trazo. Cada uno es una lista de funciones; los usa features/ink.
     *   strokeFilters: (ctx) => { point?(ev) → ev, finish?(points) → points } | null
     *       ctx = { brush, style, start: ev }. Ajuste a cuadrícula, guías de forma.
     *   holdShapes:    (points, ctx) => { points, adjust?(ev) → points } | null
     *       al quedarse quieto al final del trazo. Reconocimiento de formas.
     *   strokeLabels:  (points, ctx) => texto | null        medida junto al trazo en curso.
     */
    hooks: { strokeFilters: [], holdShapes: [], strokeLabels: [] },
  };

  commands.register({ id: 'undo', title: 'Deshacer', group: 'Edición', keys: ['ctrl+z'], run: () => { if (!input.busy) doc.undo(); } });
  commands.register({ id: 'redo', title: 'Rehacer', group: 'Edición', keys: ['ctrl+y', 'ctrl+shift+z'], run: () => { if (!input.busy) doc.redo(); } });
  commands.register({ id: 'ui.toggle', title: 'Mostrar u ocultar la interfaz', group: 'Vista', keys: ['tab'], run: () => root.classList.toggle('ui-hidden') });
  commands.register({ id: 'view.reset', title: 'Volver al 100 %', group: 'Vista', keys: ['ctrl+0'], run: () => motion.to({ zoom: 1, rot: 0 }) });
  commands.register({
    id: 'view.fit', title: 'Ver todo el dibujo', group: 'Vista', keys: ['ctrl+1', 'home'],
    run: () => { const r = kinds.boundsOf(doc.all()); motion.to(r ? view.fitting(r) : { cx: 0, cy: 0, zoom: 1, rot: 0 }); },
  });

  scene.underlay('00-background', (ctx, env) => {
    if (env.exporting) return;                       // al exportar, el fondo lo pone renderTo
    const bg = doc.settings.background;
    const { e, f } = ctx.getTransform();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (bg === 'transparent') checker(ctx, e, f); else { ctx.fillStyle = bg; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); }
  });

  for (const f of features) {
    try { app.features[f.id] = (await f.install(app)) ?? {}; }
    catch (err) { console.error(`[módulo ${f.id}] no se pudo iniciar`, err); ui.toast(`El módulo «${f.id}» no se pudo iniciar`, { error: true }); }
  }
  style.sync();
  events.emit('app:ready');
  return app;
}

/** Cuadros de «sin fondo», sujetos al dibujo para que se desplacen con él. */
function checker(ctx, ox, oy) {
  const s = 12, back = (v) => ((Math.round(v) % (2 * s)) + 2 * s) % (2 * s) - 2 * s, w = ctx.canvas.width + 2 * s, h = ctx.canvas.height + 2 * s;
  ctx.translate(back(ox), back(oy));
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e9e7e4';
  for (let y = 0, j = 0; y < h; y += s, j++) for (let x = (j % 2) * s; x < w; x += 2 * s) ctx.fillRect(x, y, s, s);
}
