// Trabajo sin conexión. La red va primero para recibir siempre la última versión; si falla o
// tarda, responde la copia guardada. Las bibliotecas de vendor/ no cambian: se guardan la
// primera vez que se usan y después salen de la copia. /api nunca se guarda.

const CACHE = 'masmelo-app-14', VENDOR = 'masmelo-vendor-1';
const SCOPE = new URL(self.registration.scope);
const SHELL = ['./', 'manifest.webmanifest', 'assets/icon.svg', 'assets/icon-192.png',
  'assets/icon-512.png', 'assets/icon-maskable-512.png'];
const RETRY = 30000;
const PATIENCE = 4000;      // ms que se espera a la red cuando ya hay copia

const inside = (url) => url.origin === SCOPE.origin && url.pathname.startsWith(SCOPE.pathname);
const relative = (url) => url.pathname.slice(SCOPE.pathname.length);
const cacheable = (url) => inside(url) && !/^(api\/|api$|__|tests\/|sw\.js$)/.test(relative(url));
const isVendor = (url) => relative(url).startsWith('vendor/');
const good = (res) => res && res.status === 200 && res.type === 'basic' && !res.redirected;
/** Clave sin parámetros: index.html?x y ./ son la misma página. */
const keyOf = (url) => (/^(index\.html)?$/.test(relative(url)) ? SCOPE.href : url.origin + url.pathname);

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(SHELL.map((path) => keep(cache, new URL(path, SCOPE))));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (/^masmelo-(app|vendor)-/.test(name) && name !== CACHE && name !== VENDOR) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function keep(cache, url) {
  const res = await fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' });
  if (good(res)) await cache.put(keyOf(url), res);
}
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'keep' || !Array.isArray(e.data.urls)) return;
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const urls = [...new Set(e.data.urls)].map((u) => new URL(u, SCOPE)).filter((u) => cacheable(u) && !isVendor(u));
    await Promise.allSettled(urls.map(async (u) => { if (!await cache.match(keyOf(u))) await keep(cache, u); }));
  })());
});

// Si la red acaba de fallar o de tardar, no se vuelve a esperar por cada archivo.
let slowUntil = 0;
async function networkFirst(event, url) {
  const cache = await caches.open(CACHE), key = keyOf(url);
  const saved = await cache.match(key);
  if (saved && (navigator.onLine === false || Date.now() < slowUntil)) return saved;
  const network = fetch(event.request).then((res) => {
    if (good(res)) { const copy = res.clone(); event.waitUntil(cache.put(key, copy).catch(() => { /* sin espacio */ })); }
    return res;
  });
  if (!saved) return network;
  network.catch(() => { slowUntil = Date.now() + RETRY; });
  const late = new Promise((resolve) => setTimeout(() => { if (!done) slowUntil = Date.now() + RETRY; resolve(saved); }, PATIENCE));
  let done = false;
  return Promise.race([network.then((res) => { done = true; return res.status >= 500 ? saved : res; }, () => { done = true; return saved; }), late]);
}
async function cacheFirst(event, url) {
  const cache = await caches.open(VENDOR), key = keyOf(url);
  const saved = await cache.match(key);
  if (saved) return saved;
  const res = await fetch(event.request);
  if (good(res)) { const copy = res.clone(); event.waitUntil(cache.put(key, copy).catch(() => { /* sin espacio */ })); }
  return res;
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || e.request.headers.has('range') || !cacheable(url)) return;
  e.respondWith(isVendor(url) ? cacheFirst(e, url) : networkFirst(e, url));
});
