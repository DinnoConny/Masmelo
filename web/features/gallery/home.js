// Ida y vuelta entre la galería y el lienzo. La dirección manda: cada paso pasa por el router y
// aquí se convierte en lo que se ve. Si se piden varios seguidos, gana el último.

import { newId } from '../../core/util.js';
import { ALL } from './screen-model.js';
import { explain } from './screen-dialogs.js';
import { createRouter, drawing, isDrawing } from './route.js';
import { createScreen } from './screen.js';
import { createFlight, reduced, snapshot } from './flight.js';

const AWAY = 'at-gallery';                    // en la raíz: oculta el lienzo y sus barras
const MANY = 1500;                            // con más elementos, la miniatura espera a que acabe el movimiento
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const atMost = (ms, work) => Promise.race([work, pause(ms)]);

/** ready: promesa de que ya están todos los módulos. */
export function createHome({ app, lib, session, win, ready }) {
  const { root, ui, doc, events } = app;
  let view = null;                            // dibujo que se ve, o null en la galería
  let target = null, busy = null, interrupt = null, loads = 0;

  const nav = {
    open: (id, tile) => !busy && router.go(drawing(id), { tile }),
    create: (folder, tile) => !busy && router.go(drawing(newId()), { fresh: { folder }, tile }),
    go: (place) => router.go(place),
    up: () => router.up(),
  };
  const screen = createScreen(app, lib, nav);
  const router = createRouter({
    win, guard: closeModal, parent: (r) => (r.type === 'folder' ? screen.parentOf(r.id) : ALL),
    onRoute(route, info) { target = { route, info }; interrupt?.(); return (busy ??= work()); },
  });
  async function work() {
    while (target) {
      const { route, info } = target;
      target = null;
      try { await (isDrawing(route) ? enter(route.id, info) : view !== null ? leave(route) : arrive(route, info)); }
      catch (err) { console.error('[galería]', err); }
    }
    busy = null;
  }
  const title = () => { if (win.document) win.document.title = view === null ? 'Masmelo' : `${doc.meta.name} · Masmelo`; };

  /** Con una ventana abierta, Atrás la cierra y nada más. */
  function closeModal() {
    const modal = [...root.querySelectorAll('dialog:modal')].at(-1);
    if (!modal) return false;
    if (modal.dispatchEvent(new Event('cancel', { cancelable: true }))) modal.close();
    return true;
  }

  // Galería -----------------------------------------------------------------

  async function arrive(place, info) {
    root.classList.add(AWAY);
    if (screen.open) screen.enter(place, info); else await screen.show(place);
    title();
  }

  // Entrar en un dibujo -----------------------------------------------------

  async function load(id, fresh) {
    const mine = ++loads, current = () => mine === loads;
    if (session.id === id) return ready;
    const found = await lib.find(id, { wait: !fresh });
    await ready;
    if (!current()) return;
    if (found?.trashed) throw new Error(`«${found.name}» está en Eliminados.`);
    if (found) await lib.open(id);
    else if (fresh) await lib.create({ id, folder: fresh.folder });
    else throw new Error('Ese dibujo ya no existe o no está en este dispositivo.');
  }
  async function enter(id, { fresh, tile }) {
    if (view === id && session.id === id) return;
    const stopped = new Promise((r) => { interrupt = () => r('stop'); });
    if (view !== null) await finish();
    const face = tile ? { tile: tile.thumb, src: tile.img?.getAttribute('src'), paper: tile.thumb.style.background || null } : await lib.face(id);
    const cover = createFlight(root, face), slow = setTimeout(() => cover.wait('Abriendo…'), 900);
    try {
      const grown = cover.grow();
      if (await Promise.race([load(id, fresh), stopped]) === 'stop') { loads++; session.abandon(); cover.remove(); return; }
      await grown;
      view = session.id;
      if (view !== id) router.swap(drawing(view));
      screen.hide();
      root.classList.remove(AWAY);
      title();
      await atMost(1500, app.scene.settled());
      app.stage.focus?.({ preventScroll: true });
      cover.fade();
    } catch (err) {
      cover.remove();
      const known = err?.name === 'Error';
      if (!known) console.error('[abrir]', id, err);
      view = null;                            // el lienzo no es el de esta dirección: a la galería
      ui.toast(explain('No se pudo abrir el dibujo', err), { error: true, ms: 6000 });
      router.up();
    } finally { clearTimeout(slow); interrupt = null; }
  }

  // Volver a la galería -----------------------------------------------------

  /** Termina lo que esté a medias en el lienzo: un trazo, un texto, el nombre. */
  async function finish() {
    if (root.contains(document.activeElement)) document.activeElement.blur();
    for (let n = 0; app.input.busy && n < 60; n++) await pause(25);
    events.emit('tool:change', app.tools.active?.id ?? null);           // el texto se cierra guardando
    ui.closePopover();
  }
  async function leave(place) {
    const id = view;
    await finish();
    const saved = session.flush(), later = doc.size > MANY;
    await atMost(600, later ? saved : Promise.all([saved, lib.snapNow()]));
    const shot = reduced() ? null : snapshot(app.stage), still = shot && createFlight(root, { shot });
    view = null;
    root.classList.add(AWAY);
    title();
    await screen.show(place, { last: id });
    const untouched = session.id === id && session.draft, tile = screen.tile(untouched ? null : id);
    if (tile?.img?.getAttribute('src')) await atMost(200, tile.img.decode().catch(() => {}));
    if (still && tile?.el.isConnected) {
      const fly = createFlight(root, { tile: tile.thumb, src: tile.img?.getAttribute('src'), paper: tile.thumb.style.background || null, shot });
      still.remove();
      await fly.shrink();
    } else await still?.fade();
    if (!await saved) ui.toast(session.error, { error: true, ms: 8000 });
    if (later) lib.snapNow();
  }

  // Otro módulo ha cargado un dibujo (importar): la dirección lo sigue.
  events.on('doc:load', () => { if (!busy && view !== null && session.id !== view) { view = session.id; router.swap(drawing(view)); title(); } });
  events.on('doc:change', ({ meta }) => { if (meta) title(); });

  return {
    screen, router, nav,
    get view() { return view; },
    start: () => router.start(),
    /** Galería ↔ dibujo que estaba abierto. */
    toggle: () => !busy && (view !== null ? router.up() : !session.draft && nav.open(session.id, screen.tile(session.id))),
    create: (folder) => nav.create(folder, null),
    /** El dibujo ya está guardado: su dirección deja de ser la de uno nuevo. */
    saved(id) { if (view === id && isDrawing(router.route) && router.route.id === id) router.swap(drawing(id)); },
    /** Se ha eliminado el que estaba abierto. */
    gone(id) { if (view !== id) return; view = null; ui.toast('Este dibujo se ha eliminado en otro sitio', { ms: 6000 }); router.up(); },
    async idle() { while (busy) await busy; },
    stop: () => router.stop(),
  };
}
