// PDF: elige páginas y las trae al lienzo como imágenes a tamaño real.
import { openPdf, PdfMissing } from './adapter.js';
import { PT, parseRange, formatRange, layoutPages, renderScale, memoryMB } from './math.js';

const THUMB = 132;              // ancho de miniatura, px CSS
const PNG_LIMIT = 4e6, HEAVY_MB = 400;
const DEFAULTS = { mode: 'grid', columns: 0, paper: true, dpi: 192, group: false };

const toBlob = (canvas, type, quality) => new Promise((done, fail) =>
  canvas.toBlob((b) => (b ? done(b) : fail(new Error('No hay memoria para esta página'))), type, quality));
async function encode(canvas) {
  const png = await toBlob(canvas, 'image/png');
  if (png.size <= PNG_LIMIT) return png;
  const webp = await toBlob(canvas, 'image/webp', 0.92);
  return webp.size < png.size ? webp : png;
}
const release = (canvas) => { canvas.width = canvas.height = 0; };

export function install(app) {
  const { ui, view, assets, prefs } = app, { h } = ui;
  let adapter = openPdf;

  const missing = () => ui.dialog({
    title: 'Falta el lector de PDF',
    content: h('div.pdf-missing', {},
      h('p', {}, 'La importación de PDF no está instalada en este servidor.'),
      h('p.muted', {}, 'Necesita pdf.js en la carpeta web/vendor/pdfjs. Mientras tanto puedes importar las páginas como imágenes.')),
    actions: [{ label: 'Entendido', primary: true, value: null }],
  });

  /** Abre un PDF y deja elegir páginas. Devuelve los elementos añadidos, o []. */
  async function open(blob) {
    const done = ui.toast('Abriendo PDF…', { ms: 120000 });
    const askPassword = (wrong) => { done(); return ui.prompt(wrong ? 'Contraseña incorrecta' : 'Este PDF tiene contraseña', '', { label: 'Abrir', type: 'password' }); };
    let pdf;
    try { pdf = await adapter(blob, { askPassword }); } catch (err) {
      done();
      if (err instanceof PdfMissing) await missing();
      else { console.warn('[pdf]', err); ui.toast(err.message, { error: true, ms: 5000 }); }
      return [];
    }
    done();
    if (!pdf) return [];
    try { return (await choose(pdf, blob.name ?? 'Documento.pdf')) ?? []; } finally { pdf.close(); }
  }

  /** Renderiza y coloca en un solo paso de deshacer. Si se cancela mientras renderiza no se guarda nada. */
  async function bring(pdf, name, pages, options, { signal, progress } = {}) {
    const max = prefs.get('maxImage', 4096), rendered = [];
    for (const [i, n] of pages.entries()) {
      signal?.throwIfAborted();
      progress?.(i, pages.length);
      const size = await pdf.size(n);
      const canvas = await pdf.render(n, renderScale(options.dpi, size, max), signal);
      rendered.push({ n, size, blob: await encode(canvas) });
      release(canvas);
    }
    signal?.throwIfAborted();
    progress?.(pages.length, pages.length);
    const specs = [];
    for (const { n, size, blob } of rendered) { specs.push({ n, size, asset: (await assets.put(blob)).id }); signal?.throwIfAborted(); }

    const layout = layoutPages(specs.map(({ size }) => ({ w: size.w * PT, h: size.h * PT })), options);
    const [cx, cy] = view.toWorld(view.w / 2, view.h / 2), x0 = cx - layout.w / 2, y0 = cy - layout.h / 2;
    // El prefijo evita que la huella del PDF se confunda con el id de un recurso.
    const items = app.features.images.add(specs.map(({ n, size, asset }, i) => {
      const b = layout.boxes[i];
      return { asset, w: b.w, h: b.h, m: [1, 0, 0, 1, x0 + b.x, y0 + b.y], alpha: !options.paper, page: { doc: `pdf:${pdf.id}`, name, n, w: size.w, h: size.h } };
    }), { label: pages.length > 1 ? 'Importar páginas de PDF' : 'Importar página de PDF', group: options.group });
    if (layout.w > view.w / view.zoom || layout.h > view.h / view.zoom) view.fit({ x: x0, y: y0, w: layout.w, h: layout.h }, 80);
    return items;
  }

  function choose(pdf, name) {
    const options = { ...DEFAULTS, ...prefs.get('pdf', {}) };
    let pages = pdf.count <= 12 ? Array.from({ length: pdf.count }, (_, i) => i + 1) : [1];
    let job = null, last = pages[0];
    const sizes = new Map(), closing = new AbortController(), max = prefs.get('maxImage', 4096);

    const range = h('input.field', { type: 'text', placeholder: '1-4, 7', 'aria-label': 'Páginas' });
    const note = h('p.muted.pdf-note', { 'aria-live': 'polite' });
    const go = h('button.btn.primary', { type: 'button' });
    const stop = h('button.btn', { type: 'button' }, 'Cancelar');
    const bar = h('progress.pdf-progress', { max: 1, value: 0, hidden: true });
    const thumbs = Array.from({ length: pdf.count }, (_, i) =>
      h('button.pdf-thumb', { type: 'button', dataset: { n: i + 1 }, 'aria-label': `Página ${i + 1}` }, h('span.pdf-sheet'), h('small', {}, `${i + 1}`)));
    const grid = h('div.pdf-pages', { onclick: (e) => {
      const n = Number(e.target.closest('.pdf-thumb')?.dataset.n);
      if (!n || job) return;
      const set = new Set(pages), on = !set.has(n);
      const [a, b] = e.shiftKey ? [Math.min(last, n), Math.max(last, n)] : [n, n];
      for (let k = a; k <= b; k++) if (on) set.add(k); else set.delete(k);
      last = n;
      pick([...set].sort((x, y) => x - y));
    } }, thumbs);

    const set = (key) => (value) => { options[key] = value; prefs.set('pdf', { ...options }); refresh(); };
    const row = (label, el) => h('div.pdf-row', {}, h('span.muted', {}, label), el);
    const columns = row('Columnas', ui.segmented('Columnas', [[0, 'Auto'], [2, '2'], [3, '3'], [4, '4'], [6, '6']], options.columns, set('columns')));

    function pick(next, { typed = false } = {}) {
      pages = next;
      const chosen = new Set(pages);
      thumbs.forEach((t, i) => t.setAttribute('aria-pressed', String(chosen.has(i + 1))));
      if (!typed) range.value = formatRange(pages);
      range.classList.remove('wrong');
      refresh();
    }
    function refresh() {
      columns.hidden = options.mode !== 'grid';
      go.disabled = !pages.length || !!job;
      go.textContent = pages.length > 1 ? `Importar ${pages.length} páginas` : 'Importar página';
      if (job) return;
      const usual = sizes.values().next().value ?? { w: 595, h: 842 };
      const mb = memoryMB(pages.map((n) => sizes.get(n) ?? usual), options.dpi, max), heavy = mb > HEAVY_MB;
      note.textContent = !pages.length ? 'Elige al menos una página.'
        : heavy ? `Ocupará unos ${Math.round(mb)} MB de memoria. Con menos páginas o resolución irá más fluido.`
          : 'Las páginas entran a su tamaño real.';
      note.classList.toggle('warn', heavy);
    }
    range.addEventListener('input', () => {
      const next = parseRange(range.value, pdf.count);
      if (next) pick(next, { typed: true }); else range.classList.add('wrong');
    });
    range.addEventListener('blur', () => pick(pages));

    // Miniaturas: solo las visibles y de una en una.
    const queue = new Set();
    let drawing = false;
    const watch = new IntersectionObserver((entries) => {
      for (const e of entries) { const n = Number(e.target.dataset.n); if (e.isIntersecting) queue.add(n); else queue.delete(n); }
      drawNext();
    }, { rootMargin: '200px' });
    async function drawNext() {
      if (drawing) return;
      drawing = true;
      while (queue.size && !job && !closing.signal.aborted) {
        const n = Math.min(...queue), el = thumbs[n - 1];
        queue.delete(n); watch.unobserve(el);
        try {
          const size = await pdf.size(n), sheet = el.querySelector('.pdf-sheet');
          sizes.set(n, size);
          sheet.style.aspectRatio = `${size.w} / ${size.h}`;
          sheet.replaceChildren(await pdf.render(n, (THUMB * Math.min(devicePixelRatio || 1, 2)) / size.w, closing.signal));
        } catch (err) { if (!closing.signal.aborted) { console.warn('[pdf] miniatura', n, err); el.classList.add('broken'); } }
      }
      drawing = false;
      if (!closing.signal.aborted) refresh();
    }

    return ui.dialog({
      title: name, width: 880, actions: [],
      render(close) {
        const body = h('div.pdf', {},
          grid,
          h('div.pdf-side', {},
            h('div.pdf-options', {},
              row(`Páginas (de ${pdf.count})`, range),
              h('div.pdf-quick', {},
                h('button.btn', { type: 'button', onclick: () => pick(thumbs.map((_, i) => i + 1)) }, 'Todas'),
                h('button.btn', { type: 'button', onclick: () => pick([]) }, 'Ninguna')),
              row('Colocación', ui.segmented('Colocación', [['grid', 'Cuadrícula'], ['column', 'Columna'], ['row', 'Fila']], options.mode, set('mode'))),
              columns,
              row('Resolución', ui.segmented('Resolución', [[96, 'Ligera'], [192, 'Normal'], [300, 'Alta']], options.dpi, set('dpi'))),
              ui.toggleRow('Papel blanco', options.paper, set('paper'), 'Si lo quitas, el fondo es transparente'),
              ui.toggleRow('Agrupar páginas', options.group, set('group'))),
            h('div.pdf-end', {}, bar, note, h('div.pdf-go', {}, stop, go))));
        const busy = (on) => { body.classList.toggle('busy', on); bar.hidden = !on; bar.value = 0; refresh(); };
        stop.addEventListener('click', () => (job ? job.abort() : close()));
        go.addEventListener('click', async () => {
          if (job || !pages.length) return;
          const mine = job = new AbortController();
          busy(true);
          const progress = (i, n) => { bar.value = i / n; note.textContent = i < n ? `Preparando la página ${i + 1} de ${n}…` : 'Guardando…'; };
          try { close(await bring(pdf, name, pages, options, { signal: mine.signal, progress })); } catch (err) {
            job = null;
            if (closing.signal.aborted) return;
            busy(false); drawNext();
            if (!mine.signal.aborted) { console.warn('[pdf]', err); ui.toast(err.message, { error: true, ms: 5000 }); }
          }
        });
        pick(pages);
        thumbs.forEach((t) => watch.observe(t));
        // ui.dialog deja un «0» suelto cuando no hay acciones.
        queueMicrotask(() => { const extra = body.closest('dialog')?.lastChild; if (extra?.nodeType === Node.TEXT_NODE) extra.remove(); });
        return body;
      },
    }).then((items) => { closing.abort(); job?.abort(); watch.disconnect(); return items; });
  }

  return { open, bring, setAdapter(fn) { adapter = fn ?? openPdf; } };
}
