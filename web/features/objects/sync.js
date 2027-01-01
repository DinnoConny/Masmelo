// Sincronización con un almacén remoto { get(key) → Promise<json|null>, set(key, json) → Promise }.

import { debounce } from '../../core/util.js';
import { mergePacks, packsOf, fingerprint } from './model.js';

export const SYNC_KEY = 'objects';

export function createSync(store, remote, { delay = 1200, retry = 30000 } = {}) {
  let stopped = false, queue = Promise.resolve(), timer = 0;
  async function round() {
    if (stopped) return;
    const theirs = packsOf(await remote.get(SYNC_KEY));
    if (stopped) return;
    store.adopt(theirs, 'sync');
    const merged = mergePacks(store.all(), theirs);
    if (fingerprint(merged) !== fingerprint(theirs)) await remote.set(SYNC_KEY, { v: 1, packs: merged });
  }
  /** Una vuelta detrás de otra. Resuelve con true si llegó al servidor; si no, lo reintenta. */
  const sync = () => (queue = queue.then(round).then(() => true, (err) => {
    console.warn('[objetos] sincronización pendiente', err);
    clearTimeout(timer); if (!stopped) timer = setTimeout(sync, retry);
    return false;
  }));
  const soon = debounce(sync, delay);
  const off = store.onChange(({ origin }) => { if (origin !== 'sync' && origin !== 'load') soon(); });
  const online = () => sync(), visible = () => { if (!document.hidden) sync(); };
  window.addEventListener('online', online);
  document.addEventListener('visibilitychange', visible);
  return { sync, stop() { stopped = true; off(); soon.cancel(); clearTimeout(timer); window.removeEventListener('online', online); document.removeEventListener('visibilitychange', visible); } };
}
