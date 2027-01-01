// Único archivo que conoce pdf.js (web/vendor/pdfjs). Se carga al abrir el primer PDF.
// Contrato: openPdf(blob, { askPassword(wrong) → texto|null }) → null si se cancela la contraseña, o {
//   id, count, size(n) → { w, h } en puntos, render(n, scale, signal) → canvas transparente, close()
// }
const BASE = new URL('../../vendor/pdfjs/', import.meta.url).href;
let library = null;

export class PdfMissing extends Error {}

async function load() {
  if (library) return library;
  const url = `${BASE}pdf.mjs`;
  let lib;
  try { lib = await import(url); } catch (err) {
    const found = await fetch(url, { method: 'HEAD' }).then((r) => r.ok, () => true);
    throw found ? new Error('No se pudo cargar el lector de PDF. Revisa la conexión.', { cause: err }) : new PdfMissing('pdf.js no está instalado');
  }
  lib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.mjs`;
  return (library = lib);
}

export async function openPdf(blob, { askPassword } = {}) {
  const lib = await load();
  const task = lib.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()), verbosity: lib.VerbosityLevel?.ERRORS,
    cMapUrl: `${BASE}cmaps/`, cMapPacked: true, standardFontDataUrl: `${BASE}standard_fonts/`,
    wasmUrl: `${BASE}wasm/`, iccUrl: `${BASE}iccs/`,
  });
  let cancelled = false;
  task.onPassword = async (reply, reason) => {
    const text = await askPassword?.(reason === lib.PasswordResponses.INCORRECT_PASSWORD);
    if (text == null) { cancelled = true; task.destroy(); } else reply(text);
  };
  let doc;
  try { doc = await task.promise; } catch (err) {
    if (cancelled) return null;
    throw new Error(err?.name === 'InvalidPDFException' ? 'El PDF está dañado o no es un PDF' : `No se pudo abrir el PDF (${err?.message ?? err})`);
  }
  return {
    id: doc.fingerprints?.[0] ?? '', count: doc.numPages,
    async size(n) { const v = (await doc.getPage(n)).getViewport({ scale: 1 }); return { w: v.width, h: v.height }; },
    async render(n, scale, signal) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n), viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width)); canvas.height = Math.max(1, Math.round(viewport.height));
      // canvas: null obliga a usar este contexto; si no, pdf.js pide uno opaco.
      const job = page.render({ canvas: null, canvasContext: canvas.getContext('2d'), viewport, background: 'rgba(0,0,0,0)' });
      const stop = () => job.cancel();
      signal?.addEventListener('abort', stop, { once: true });
      try { await job.promise; } catch (err) { signal?.throwIfAborted(); throw err; } finally { signal?.removeEventListener('abort', stop); page.cleanup(); }
      return canvas;
    },
    close: () => task.destroy(),
  };
}
