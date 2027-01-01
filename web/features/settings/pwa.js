// Instalación y trabajo sin conexión.

let installPrompt = null;
const waiting = new Set();
// Solo existe en navegadores Chromium; en Firefox se muestran los pasos del menú.
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; for (const fn of waiting) fn(); });
window.addEventListener('appinstalled', () => { installPrompt = null; for (const fn of waiting) fn(); });

export const canPrompt = () => !!installPrompt;
export const onInstallChange = (fn) => { waiting.add(fn); return () => waiting.delete(fn); };
export async function promptInstall() {
  const p = installPrompt;
  if (!p) return false;
  installPrompt = null;
  await p.prompt();
  return (await p.userChoice)?.outcome === 'accepted';
}
export const isInstalled = () => ['standalone', 'fullscreen', 'minimal-ui'].some((m) => matchMedia(`(display-mode: ${m})`).matches) && !document.fullscreenElement;

/** Pasos para instalar a mano según el navegador. */
export function installSteps(ua = navigator.userAgent) {
  const android = /Android/.test(ua), firefox = /Firefox/.test(ua);
  if (firefox && android) return ['Abre el menú ⋮ de Firefox.', 'Toca «Añadir a pantalla de inicio» (o «Instalar»).', 'Abre Masmelo desde su icono: se verá sin barras del navegador.'];
  if (firefox) return ['En el PC, usa el botón de pantalla completa o F11 para trabajar sin barras.', 'Puedes fijar la pestaña: clic derecho sobre ella y «Fijar pestaña».'];
  if (android) return ['Abre el menú ⋮ del navegador.', 'Toca «Añadir a pantalla de inicio» o «Instalar aplicación».'];
  return ['Busca el icono de instalar al final de la barra de direcciones, o «Instalar Masmelo» en el menú del navegador.'];
}

/** ¿Se puede y conviene registrar el service worker en esta página? */
export function swAllowed({ protocol, hostname, pathname, search }, ua = '') {
  if (new URLSearchParams(search).has('nosw') || /Headless/i.test(ua) || pathname.includes('/tests/')) return false;
  return protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname);
}
export async function registerWorker(app) {
  if (app.root.id !== 'app' || !('serviceWorker' in navigator) || !swAllowed(location, navigator.userAgent)) return;
  performance.setResourceTimingBufferSize?.(1000);
  try {
    await navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url), { updateViaCache: 'none' });
    const reg = await navigator.serviceWorker.ready;
    // La primera visita carga los módulos antes de que exista el worker: se le pasa la lista para que los guarde.
    const send = () => reg.active?.postMessage({ type: 'keep', urls: [location.href.split(/[?#]/)[0], ...performance.getEntriesByType('resource').map((r) => r.name)] });
    setTimeout(send, 1500);
  } catch (err) { console.warn('[sin conexión] no disponible', err); }
}
