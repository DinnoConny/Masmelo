// Diálogo de exportar: vista previa, opciones y entrega (descargar, compartir, copiar).

import { debounce } from '../../core/util.js';
import { FORMATS, PPI, PERCENT, fileName, fits, pixelSize } from './plan.js';

const DEFAULTS = { format: 'png', vector: true, ppi: 300, percent: 200, background: true, grid: false, visibleOnly: true, quality: 0.92, region: null };
const REGIONS = [['selection', 'Selección'], ['artboard', 'Mesa de trabajo'], ['drawing', 'Todo el dibujo'], ['visible', 'Zona visible'], ['pages', 'Páginas del PDF']];
const round = (v) => v.toLocaleString('es', { maximumFractionDigits: 1 });
const bytes = (n) => (n > 1e6 ? `${round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1000))} kB`);

export const optionsKey = 'export';

export function openDialog(app, exporter, { region } = {}) {
  const { ui, prefs, doc } = app, { h } = ui;
  const o = { ...DEFAULTS, ...prefs.get(optionsKey, {}) };
  const available = Object.fromEntries(REGIONS.map(([id]) => [id, exporter.frames(id).length]));
  const initial = region ?? (app.selection.size ? 'selection' : o.region);
  o.region = available[initial] && initial !== 'pages' ? initial : ['artboard', 'drawing', 'visible'].find((r) => available[r]);
  if (initial === 'pages' && available.pages && o.format === 'pdf') o.region = 'pages';

  let job = null, made = null, token = 0, closed = false;
  const remember = () => { const { region: r, ...rest } = o; prefs.set(optionsKey, { ...rest, region: r === 'selection' ? prefs.get(optionsKey, {}).region ?? null : r }); };
  const byPercent = () => o.region === 'visible';
  const isFlat = () => FORMATS[o.format].raster || (o.format === 'pdf' && !o.vector);
  const options = (format = o.format) => ({
    format, region: o.region, vector: o.vector, background: o.background, grid: o.grid, visibleOnly: o.visibleOnly, quality: o.quality,
    ...(byPercent() ? { scale: o.percent / 100 } : { ppi: isFlat() || format !== o.format ? o.ppi : Math.max(300, o.ppi) }),
  });

  // --- piezas
  const stageEl = h('div.export-stage'), info = h('p.export-info'), note = h('p.export-note', { role: 'status', 'aria-live': 'polite' });
  const formats = h('div.export-formats', { role: 'radiogroup', 'aria-label': 'Formato' });
  const regions = h('div.export-regions', { role: 'radiogroup', 'aria-label': 'Qué exportar' });
  const tuning = h('div.export-tuning');
  const choice = (id, selected, label, pick, disabled) =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(selected), class: selected ? 'on' : '', disabled, dataset: { value: id }, onclick: () => { pick(id); refresh(); formats.parentElement.querySelector(`[data-value="${id}"]`)?.focus(); } }, label);

  function paintOptions() {
    const f = FORMATS[o.format];
    formats.replaceChildren(...Object.entries(FORMATS).map(([id, x]) => choice(id, id === o.format, x.name, (v) => { o.format = v; if (v !== 'pdf' && o.region === 'pages') o.region = 'drawing'; })));
    regions.replaceChildren(...REGIONS.filter(([id]) => available[id] || id === 'drawing' || id === 'visible').map(([id, label]) =>
      choice(id, id === o.region, id === 'pages' ? `${label} (${available.pages})` : label, (v) => { o.region = v; if (v === 'pages') o.format = 'pdf'; }, !available[id] || f.native)));
    const set = (k) => (v) => { o[k] = v; refresh(); };
    const rows = [];
    if (o.format === 'pdf') rows.push(ui.segmented('Tipo de PDF', [[true, 'Vectorial'], [false, 'Aplanado']], o.vector, set('vector')));
    if (isFlat()) {
      rows.push(byPercent()
        ? row('Tamaño', ui.segmented('Tamaño', PERCENT.map((p) => [p, `${p} %`]), o.percent, set('percent')))
        : row('Resolución', ui.segmented('Resolución en puntos por pulgada', PPI.map((p) => [p, String(p)]), o.ppi, set('ppi')), 'ppp'));
    }
    if (f.quality) rows.push(ui.slider({ label: 'Calidad', min: 0.4, max: 1, step: 0.01, value: o.quality, oninput: (v) => { o.quality = v; stale(); }, onchange: remember }));
    if (!f.native && o.format !== 'dxf') {
      rows.push(ui.toggleRow('Fondo', o.background, set('background'), o.format === 'jpg' ? 'Sin él, el JPG sale en blanco' : null));
      const { grid, paper } = doc.settings, textured = paper && paper !== 'plain';
      if (grid?.on || textured) rows.push(ui.toggleRow([grid?.on && 'Cuadrícula', textured && 'textura del papel'].filter(Boolean).join(' y ').replace(/^t/, 'T'), o.grid, set('grid')));
    }
    if (!f.native && doc.layers.some((l) => !l.visible)) rows.push(ui.toggleRow('Solo capas visibles', o.visibleOnly, set('visibleOnly')));
    tuning.replaceChildren(...rows);
    tuning.hidden = !rows.length;
  }
  const row = (label, el, unit) => h('div.export-row', {}, h('span', {}, label, unit && h('small.muted', {}, ` ${unit}`)), el);

  function measureAll() {
    const f = FORMATS[o.format];
    if (f.native) return { ok: true, text: `${doc.size} elementos en ${doc.layers.length} ${doc.layers.length === 1 ? 'capa' : 'capas'}` };
    const m = exporter.measure(options());
    if (!m.frames.length) return { ok: false, text: '', warn: 'No hay nada que exportar en esa zona.' };
    const [frame] = m.frames, [size] = m.sizes, cm = (v) => round((v * frame.phys * 2.54) / 96);
    const paper = `${cm(frame.w)} × ${cm(frame.h)} cm`, many = m.frames.length > 1 ? `${m.frames.length} páginas · ` : '';
    const text = many + (isFlat() ? `${size.width.toLocaleString('es')} × ${size.height.toLocaleString('es')} px · ${paper}` : paper);
    if (m.ok) return { ok: true, text };
    const list = byPercent() ? PERCENT : PPI, best = [...list].reverse().find((v) => m.frames.every((fr) => fits(pixelSize(fr, (fr.phys * v) / (byPercent() ? 100 : 96)), m.limits)));
    return { ok: false, text, warn: best ? `Es demasiado grande para este equipo. Prueba con ${best}${byPercent() ? ' %' : ' ppp'}.` : `Es demasiado grande en ${f.name}. Prueba con PDF vectorial o SVG, o exporta una zona menor.` };
  }

  const paintPreview = debounce(async () => {
    const mine = ++token, r = stageEl.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1);
    try {
      const canvas = await exporter.preview({ ...options(), ...(FORMATS[o.format].native ? { region: 'drawing' } : {}) }, Math.max(80, r.width - 24) * k, Math.max(80, r.height - 24) * k);
      if (mine !== token || closed) return;
      if (canvas) { canvas.style.width = `${canvas.width / k}px`; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Vista previa'); }
      stageEl.replaceChildren(canvas ?? h('p.muted', {}, 'El dibujo está vacío'));
    } catch (err) { console.error('[exportar] vista previa', err); }
  }, 60);

  // --- entrega
  const type = () => FORMATS[o.format];
  const canShare = () => {
    try { return !!navigator.canShare?.({ files: [new File(['x'], fileName(doc.meta.name, type().ext), { type: type().mime })] }); } catch { return false; }
  };
  const canCopy = () => !!navigator.clipboard?.write && typeof ClipboardItem !== 'undefined';
  const bar = h('progress.export-progress', { max: 1, value: 0, 'aria-label': 'Progreso' });
  const copy = h('button.btn', { type: 'button', onclick: () => deliver('copy') }, 'Copiar PNG');
  const share = h('button.btn', { type: 'button', onclick: () => deliver('share') }, 'Compartir');
  const save = h('button.btn.primary', { type: 'button', onclick: () => deliver('save') }, 'Descargar');
  const cancel = h('button.btn', { type: 'button', onclick: () => job?.abort() }, 'Cancelar');
  const foot = h('div.dialog-foot.export-foot', {}, bar, h('span.grow'), copy, share, save, cancel);

  const stale = () => { made = null; };
  function busy(on) {
    bar.hidden = cancel.hidden = !on;
    save.hidden = on; copy.hidden = on || !canCopy() || type().native; share.hidden = on || !canShare();
    body.inert = on;
    if (on) { bar.value = 0; cancel.focus(); }
  }
  async function make(format) {
    if (made?.format === format) return made.blob;
    const blob = await exporter.render({ ...options(format), signal: job.signal, onProgress: (v) => { bar.value = v; } });
    made = { format, blob };
    return blob;
  }
  async function deliver(how) {
    if (job) return;
    job = new AbortController(); note.textContent = ''; note.className = 'export-note'; busy(true);
    const format = how === 'copy' ? 'png' : o.format, name = fileName(doc.meta.name, FORMATS[format].ext);
    try {
      if (how === 'copy') {
        const png = make('png');
        png.catch(() => {});
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        done('Imagen copiada');
      } else {
        const blob = await make(format);
        if (how === 'share') { await navigator.share({ files: [new File([blob], name, { type: FORMATS[format].mime })], title: doc.meta.name }); done('Compartido'); }
        else { download(blob, name); done(`${name} · ${bytes(blob.size)}`); }
      }
    } catch (err) {
      const aborted = job.signal.aborted;
      // Compartir exige un toque reciente: si la exportación tardó, el archivo ya queda hecho para el segundo toque.
      if (how === 'share' && err.name === 'NotAllowedError' && made) say('El archivo ya está listo. Pulsa Compartir otra vez.');
      else if (aborted) say('Exportación cancelada.');
      else if (err.name !== 'AbortError') { console.error('[exportar]', err); say(how === 'copy' && made ? 'El navegador no dejó copiar la imagen.' : err.message || 'No se pudo exportar.', true); }
    } finally { job = null; if (!closed) { busy(false); update(); } }
  }
  const say = (text, error) => { note.textContent = text; note.className = `export-note${error ? ' error' : ''}`; };
  const done = (text) => { finish?.(); ui.toast(text); };

  let finish = null;
  function update() {
    const m = measureAll();
    info.textContent = m.text;
    for (const b of [save, share, copy]) b.disabled = !m.ok;
    if (m.warn) say(m.warn, true); else if (note.classList.contains('error')) say('');
  }
  function refresh() { stale(); remember(); note.textContent = ''; paintOptions(); update(); busy(false); hint.textContent = o.format === 'pdf' ? (o.vector ? 'Líneas nítidas a cualquier tamaño. Lápiz y acuarela salen sin textura.' : 'Una imagen por página, igual que en pantalla.') : type().note; paintPreview(); }

  const hint = h('p.muted.export-hint');
  const body = h('div.export', {}, h('div.export-view', {}, stageEl, info),
    h('div.export-side', {}, formats, hint, regions, tuning));
  const closing = ui.dialog({ title: 'Exportar', width: 820, actions: [], render: (close) => { finish = close; return [body, note]; } });
  const el = body.closest('dialog');
  el.classList.add('export-dialog');
  for (const c of [...el.childNodes]) if (c.nodeType === Node.TEXT_NODE) c.remove();   // ui.dialog deja un «0» si no hay acciones
  el.append(foot);
  refresh();
  save.focus();
  const watch = new ResizeObserver(() => paintPreview());
  watch.observe(stageEl);
  return closing.then((v) => { closed = true; job?.abort(); watch.disconnect(); paintPreview.cancel(); return v; });
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
