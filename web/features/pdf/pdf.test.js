import { test, assert, eq, near, mount, pixel, wait } from '../../tests/harness.js';
import { parseRange, formatRange, layoutPages, renderScale, memoryMB } from './math.js';
import { openPdf, PdfMissing } from './adapter.js';

/** PDF mínimo: una página por entrada { w, h, content }, con la tabla xref bien calculada. */
function makePdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach(({ w, h, content }, i) => objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  let text = '%PDF-1.4\n'; const at = [];
  objects.forEach((o, i) => { at.push(text.length); text += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new File([text], 'prueba.pdf', { type: 'application/pdf' });
}
// Cuadro rojo en la esquina inferior izquierda; texto en la segunda página.
const sample = () => makePdf([{ w: 72, h: 144, content: '1 0 0 rg 0 0 36 36 re f' }, { w: 144, h: 72, content: 'BT /F1 60 Tf 10 10 Td (HHHH) Tj ET' }]);
const fake = (count, log = {}) => async () => ({
  id: 'abc', count, size: async () => ({ w: 72, h: 72 }), close: () => { log.closed = true; },
  async render(n, scale, signal) {
    await wait(log.slow ?? 0); signal?.throwIfAborted(); (log.pages ??= []).push(n);
    const c = document.createElement('canvas'); c.width = c.height = Math.round(72 * scale);
    const x = c.getContext('2d'); x.fillStyle = `rgb(0,${n * 20},0)`; x.fillRect(0, 0, c.width, c.height); return c;
  },
});
const until = async (fn) => { for (let i = 0; i < 200; i++) { const v = fn(); if (v) return v; await wait(20); } throw new Error(`no llegó: ${fn}`); };

test('rangos de páginas', async () => {
  eq(parseRange('1-3, 7', 10), [1, 2, 3, 7]); eq(parseRange('8-', 10), [8, 9, 10]); eq(parseRange('-2', 10), [1, 2]); eq(parseRange('3 - 1 5;5', 10), [3, 2, 1, 5]);
  eq(parseRange('9-99', 10), [9, 10]); eq(parseRange('', 10), []); for (const bad of ['a', '0', '11', '1-2-3', '-']) eq(parseRange(bad, 10), null, bad);
  eq(formatRange([1, 2, 3, 5, 6, 9]), '1-3, 5, 6, 9'); eq(formatRange([]), '');
});
test('colocación de páginas', async () => {
  const s = [{ w: 10, h: 20 }, { w: 30, h: 10 }, { w: 10, h: 10 }];
  eq(layoutPages(s, { mode: 'column', gap: 5 }), { boxes: [{ x: 0, y: 0, w: 10, h: 20 }, { x: 0, y: 25, w: 30, h: 10 }, { x: 0, y: 40, w: 10, h: 10 }], w: 30, h: 50 });
  eq(layoutPages(s, { mode: 'row', gap: 5 }).boxes.map((b) => b.x), [0, 15, 50]);
  const g = layoutPages(s, { mode: 'grid', gap: 5 }); eq(g.boxes.map((b) => [b.x, b.y]), [[0, 0], [15, 0], [0, 25]]); eq([g.w, g.h], [45, 35]);
  eq(layoutPages([]).boxes, []); near(renderScale(144, { w: 100, h: 200 }), 2); near(renderScale(300, { w: 100, h: 2000 }, 1000), 0.5); near(memoryMB([{ w: 1000, h: 1000 }], 72), 4);
});
test('pdf.js real: abre, mide y pinta con fondo transparente', async () => {
  const pdf = await openPdf(sample()); eq(pdf.count, 2); assert(pdf.id); eq(await pdf.size(1), { w: 72, h: 144 }); eq(await pdf.size(2), { w: 144, h: 72 });
  const at = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data];
  const c = await pdf.render(1, 2); eq([c.width, c.height], [144, 288]); eq(at(c, 20, 270), [255, 0, 0, 255]); eq(at(c, 20, 20)[3], 0); eq(at(c, 120, 270)[3], 0);
  const d = (await pdf.render(2, 2)).getContext('2d').getImageData(0, 0, 288, 144).data; let ink = 0; for (let i = 3; i < d.length; i += 4) ink += d[i] > 200; assert(ink > 2000, `tinta ${ink}`);
  pdf.close();
  let error; try { await openPdf(new Blob(['nada'])); } catch (e) { error = e; } assert(/dañado/.test(error?.message), error?.message);
});
test('pdf.js real: del archivo al lienzo por la ventana', async () => {
  const app = await mount(['images', 'pdf']);
  const done = app.features.images.importFiles([sample()]);
  const go = await until(() => app.root.querySelector('.pdf-go .primary')); await until(() => app.root.querySelectorAll('.pdf-sheet canvas').length === 2);
  app.root.querySelectorAll('.pdf-thumb')[1].click(); eq(app.root.querySelector('.pdf .field').value, '1'); go.click(); await done;
  eq(app.doc.size, 1); const it = [...app.doc.all()][0];
  eq([it.w, it.h, it.alpha, it.page.n, it.page.w, it.page.h], [96, 192, false, 1, 72, 144]); assert(it.page.doc.startsWith('pdf:'));
  eq(app.kinds.bounds(it), { x: 352, y: 204, w: 96, h: 192 }); eq(await pixel(app, 370, 380), [255, 0, 0, 255]); eq(await pixel(app, 420, 230), [255, 255, 255, 255]);
  app.doc.undo(); eq(app.doc.size, 0); app.destroy();
});
test('varias páginas: un paso de deshacer, grupo y sin papel', async () => {
  const app = await mount(['images', 'pdf']), pdf = await fake(3)();
  const items = await app.features.pdf.bring(pdf, 'x.pdf', [1, 3], { mode: 'row', dpi: 96, paper: false, group: true });
  eq(items.length, 2); assert(items[0].group && items[0].group === items[1].group); eq(items.map((i) => i.page.n), [1, 3]); eq(items[0].alpha, true);
  eq(items[1].m[4] - items[0].m[4], 128); app.doc.undo(); eq(app.doc.size, 0); app.destroy();
});
test('cancelar no deja nada y cierra el documento', async () => {
  const app = await mount(['images', 'pdf']), log = { slow: 60 }; app.features.pdf.setAdapter(fake(5, log));
  const done = app.features.pdf.open(new Blob([])); (await until(() => app.root.querySelector('.pdf-go .primary'))).click(); await wait(90);
  const stop = app.root.querySelector('.pdf-go .btn'); stop.click(); await until(() => !app.root.querySelector('.pdf.busy')); stop.click();
  eq(await done, []); eq(app.doc.size, 0); assert(log.closed); app.destroy();
});
test('sin pdf.js lo explica', async () => {
  const app = await mount(['images', 'pdf']); app.features.pdf.setAdapter(async () => { throw new PdfMissing(); });
  const done = app.features.pdf.open(new Blob([])); await until(() => app.root.querySelector('.pdf-missing')); app.root.querySelector('.dialog-foot .btn').click(); eq(await done, []); app.destroy();
});
