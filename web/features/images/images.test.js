import { test, assert, eq, near, mount, pixel, wait } from '../../tests/harness.js';
import { fitScale, placement, arrange, replaceMatrix, cropPatch, dragCrop, aspectCrop } from './math.js';
import { applyMatrix } from '../../core/geom.js';
import { sniff, exifOrientation, cleanSvg, prepare } from './decode.js';
import { decodePsd, unpackBits } from './psd.js';

const canvas = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d')); return c; };
const blobOf = (c, type = 'image/png', q) => new Promise((r) => c.toBlob(r, type, q));
const solid = (w, h, color, type) => blobOf(canvas(w, h, (x) => { x.fillStyle = color; x.fillRect(0, 0, w, h); }), type);
const read = async (blob) => { const b = await createImageBitmap(blob), x = canvas(b.width, b.height, (k) => k.drawImage(b, 0, 0)).getContext('2d'); return { w: b.width, h: b.height, at: (px, py) => [...x.getImageData(px, py, 1, 1).data] }; };
const close = (a, b, tol = 6) => a.forEach((v, i) => near(v, b[i], tol, JSON.stringify(a)));

// Firefox no deja pasar clipboardData al constructor: se pone después para que los dos navegadores entreguen los mismos datos.
const paste = (target, data) => {
  const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: data });
  target.dispatchEvent(e);
  return e;
};

// JPEG con etiqueta de orientación insertada tras la cabecera.
async function turnedJpeg(orientation) {
  const c = canvas(64, 32, (x) => { x.fillStyle = '#ff0000'; x.fillRect(0, 0, 32, 32); x.fillStyle = '#0000ff'; x.fillRect(32, 0, 32, 32); });
  const src = new Uint8Array(await (await blobOf(c, 'image/jpeg', 1)).arrayBuffer());
  const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  return new Blob([src.slice(0, 2), new Uint8Array(exif), src.slice(2)], { type: 'image/jpeg' });
}
function psd({ channels, width, height, mode = 3, rle = false, layers = null }) {
  const out = [], u16 = (v) => out.push((v >> 8) & 255, v & 255), u32 = (v) => { u16(v >>> 16); u16(v & 65535); };
  out.push(0x38, 0x42, 0x50, 0x53); u16(1); out.push(0, 0, 0, 0, 0, 0); u16(channels.length); u32(height); u32(width); u16(8); u16(mode);
  u32(0); u32(0);
  if (layers == null) u32(0); else { u32(10); u32(2); u16(layers); u32(0); }
  u16(rle ? 1 : 0);
  if (!rle) channels.forEach((c) => out.push(...c));
  else {
    const rows = channels.flatMap((c) => Array.from({ length: height }, (_, y) => [width - 1, ...c.slice(y * width, (y + 1) * width)]));
    rows.forEach((r) => u16(r.length)); rows.forEach((r) => out.push(...r));
  }
  return new Uint8Array(out);
}

test('colocación: escala, centro, giro y cuadrícula', async () => {
  eq(fitScale(100, 100, 800, 600), 1); near(fitScale(1600, 100, 800, 600), 0.4);
  const m = placement(100, 50, 10, 20, 2, Math.PI / 2), c = applyMatrix(m, 50, 25); near(c[0], 10); near(c[1], 20);
  eq(arrange([{ w: 10, h: 10 }, { w: 10, h: 10 }, { w: 10, h: 10 }], 2), [[-6, -6], [6, -6], [-6, 6]]);
});
test('recorte: tiradores, límites y proporción', async () => {
  const r = { x: 10, y: 10, w: 50, h: 40 }, b = { w: 100, h: 100 };
  eq(dragCrop(r, 'move', 500, -500, b), { x: 50, y: 0, w: 50, h: 40 });
  eq(dragCrop(r, 'nw', -50, 5, b), { x: 0, y: 15, w: 60, h: 35 });
  eq(dragCrop(r, 'e', -500, 0, b), { x: 10, y: 10, w: 8, h: 40 });
  const s = dragCrop(r, 'se', 500, 0, b, 1); near(s.w, 90); near(s.h, 90); eq([s.x, s.y], [10, 10]);
  const n = dragCrop(r, 'nw', -500, 0, b, 2); near(n.w / n.h, 2); near(n.x + n.w, 60); near(n.y + n.h, 50);
  eq(aspectCrop({ x: 0, y: 0, w: 100, h: 50 }, 1), { x: 25, y: 0, w: 50, h: 50 });
});
test('recortar no mueve lo que queda y reemplazar conserva el centro', async () => {
  const it = { w: 100, h: 50, m: placement(100, 50, 200, 100, 2, 0.5), page: { n: 1, w: 75, h: 37.5 } };
  const p = cropPatch(it, { x: 20, y: 10, w: 40, h: 20 }), a = applyMatrix(it.m, 20, 10), q = applyMatrix(p.m, 0, 0);
  near(a[0], q[0]); near(a[1], q[1]); near(p.page.w, 30);
  const c = applyMatrix(replaceMatrix(it, 300, 300), 150, 150); near(c[0], 200); near(c[1], 100);
});
test('reconoce formatos por contenido', async () => {
  const t = (s) => new TextEncoder().encode(s);
  eq(sniff(t('8BPS')), 'psd'); eq(sniff(t('%PDF-1.7')), 'pdf'); eq(sniff(t('<?xml version="1.0"?><svg xmlns="x">')), 'svg');
  eq(sniff(t('{}'), 'a.masmelo'), 'masmelo'); eq(sniff(t('0000ftypavif')), 'avif'); eq(sniff(t('0000ftypheic')), 'heic'); eq(sniff(t('hola'), 'a.txt', 'text/plain'), 'unknown');
  for (const type of ['png', 'jpeg', 'webp']) eq(sniff(new Uint8Array(await (await solid(4, 4, '#fff', `image/${type}`)).arrayBuffer())), type === 'jpeg' ? 'jpg' : type);
});
test('orientación EXIF', async () => {
  const jpeg = await turnedJpeg(6);
  eq(exifOrientation(new Uint8Array(await jpeg.arrayBuffer())), 6); eq(exifOrientation(new Uint8Array([0xff, 0xd8, 0, 0])), 1);
  const r = await prepare(jpeg); eq([r.width, r.height], [32, 64]);
  eq(exifOrientation(new Uint8Array(await r.blob.arrayBuffer())), 1);
  const img = await read(r.blob); eq([img.w, img.h], [32, 64]); close(img.at(16, 10), [254, 0, 0, 255], 8); close(img.at(16, 54), [0, 0, 254, 255], 8);
});
test('reduce las imágenes grandes y conserva el tamaño real', async () => {
  const r = await prepare(await solid(900, 300, '#00ff00'), { max: 200 }); eq([r.width, r.height], [900, 300]);
  const img = await read(r.blob); eq([img.w, img.h], [200, 67]); eq(img.at(100, 30), [0, 255, 0, 255]);
});
test('SVG: se limpia, se mide y se convierte en píxeles', async () => {
  const evil = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 40 20" onload="window.hacked=1"><script>window.hacked=1</script><foreignObject/><image xlink:href="https://example.com/a.png"/><rect width="40" height="20" fill="#ff0000"/></svg>';
  const s = cleanSvg(evil), text = s.markup(80, 40); eq([s.width, s.height], [40, 20]);
  assert(!/script|onload|foreignObject|example\.com/.test(text), text);
  const r = await prepare(new Blob([evil], { type: 'image/svg+xml' })); eq([r.width, r.height], [40, 20]);
  const img = await read(r.blob); eq([img.w, img.h], [1024, 512]); eq(img.at(500, 250), [255, 0, 0, 255]); assert(!window.hacked);
  eq(cleanSvg('<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="2cm"/>').width, 96);
});
test('iconos SVG: conserva los degradados locales y descarta estilos remotos y animaciones', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>@import "https://example.com/a";</style><path fill="url(#t)" stroke="url(https://example.com/b)"><set attributeName="href" to="bad"/></path></svg>';
  const markup = cleanSvg(svg).markup(96, 96);
  assert(markup.includes('url(#t)')); assert(!/example|<set/.test(markup), markup);
  let error;
  try { cleanSvg('<svg width="1e9999" height="4"/>'); } catch (e) { error = e; }
  assert(error);
});
test('ICO: elige la mayor variante, admite archivos sin MIME y descarta directorios truncados', async () => {
  const small = await solid(16, 16, '#f00'), large = await solid(256, 256, '#00f');
  const dir = new DataView(new ArrayBuffer(38));
  dir.setUint16(2, 1, true); dir.setUint16(4, 2, true);
  function frame(p, side, size, start) {
    dir.setUint8(p, side); dir.setUint8(p + 1, side);
    dir.setUint16(p + 4, 1, true); dir.setUint16(p + 6, 32, true);
    dir.setUint32(p + 8, size, true); dir.setUint32(p + 12, start, true);
  }
  frame(6, 16, small.size, 38); frame(22, 0, large.size, 38 + small.size);
  const file = new File([dir, small, large], 'favicon.ico');
  const { blob, width, height } = await prepare(file);
  eq([width, height, blob.type], [256, 256, 'image/png']);
  close((await read(blob)).at(120, 120), [0, 0, 255, 255], 2);
  let error;
  try { await prepare(file.slice(0, 38)); } catch (e) { error = e; }
  assert(/ICO/.test(error?.message));
  const app = await mount(['images']);
  const [it] = await app.features.images.importFiles([file]);
  assert(it.icon); eq(app.kinds.bounds(it).w, 96); app.destroy();
});
test('ICO de Windows con mapa de bits y PNG normal en el mismo lote', async () => {
  const bytes = new Uint8Array(22 + 40 + 16 * 16 * 4 + 16 * 4), v = new DataView(bytes.buffer);
  bytes.set([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0]);
  v.setUint32(14, bytes.length - 22, true); v.setUint32(18, 22, true);
  v.setUint32(22, 40, true); v.setUint32(26, 16, true); v.setUint32(30, 32, true);
  v.setUint16(34, 1, true); v.setUint16(36, 32, true);
  for (let i = 0; i < 256; i++) bytes.set([0, 255, 0, 255], 62 + 4 * i);
  const app = await mount(['images']);
  const [a, b] = await app.features.images.importFiles([new File([bytes], 'app.ico'), await solid(16, 16, '#f00')]);
  eq(app.doc.layers.map((l) => l.auto), ['images', 'icons']); eq(app.doc.layer(a.layer).auto, 'icons'); eq(app.doc.layer(b.layer).auto, 'images');
  close((await read(await app.assets.blob(a.asset))).at(8, 8), [0, 255, 0, 255], 2); app.destroy();
});
test('iconos: descarta archivos no admitidos y demasiado grandes sin crear elementos', async () => {
  const app = await mount(['images']);
  const huge = new File(['<svg/>', new Uint8Array(8 * 1024 * 1024)], 'big.svg');
  eq(await app.features.images.importIcons([huge, new File(['%PDF-1.7'], 'doc.pdf')]), []);
  eq(app.doc.size, 0); assert(!app.doc.canUndo);
  const [it] = await app.features.images.importIcons([new File(['<svg viewBox="0 0 24 24"><rect width="24" height="24" fill="#ff0000"/></svg>'], 'app.svg')]);
  close((await read(await app.assets.blob(it.asset))).at(50, 50), [255, 0, 0, 255], 2);
  app.destroy();
});
test('iconos: tamaño uniforme al acercar, transparencia, capa, deshacer y reapertura', async () => {
  const saved = new Map(), backend = { save: (id, b) => saved.set(id, b), load: (id) => saved.get(id) };
  const app = await mount(['images']); app.assets.setBackend(backend);
  app.features.images.menu();
  assert([...app.root.querySelectorAll('.menu-item')].some((el) => el.textContent.includes('Iconos de aplicaciones')));
  app.ui.closePopover();
  app.view.set({ zoom: 2 });
  const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#f00"/></svg>'], 'app.svg');
  const png = new File([await solid(64, 32, '#0f0')], 'app.png');
  const [a, b] = await app.features.images.importIcons([svg, png], { x: 400, y: 300 });
  eq(app.selection.ids, [a.id, b.id]); eq(app.doc.layer(a.layer).name, 'Iconos'); eq(b.layer, a.layer);
  eq(app.kinds.bounds(a), { x: 347, y: 276, w: 48, h: 48 });
  eq(app.kinds.bounds(b), { x: 405, y: 288, w: 48, h: 24 });
  eq(saved.get(a.asset).type, 'image/png'); eq(saved.size, 2);
  app.doc.undo(); eq(app.doc.size, 0); app.doc.redo();
  const data = JSON.parse(JSON.stringify(app.doc.toJSON())); app.destroy();
  const next = await mount(['images']);
  let resume, loads = 0;
  const blocked = new Promise((resolve) => { resume = resolve; });
  next.assets.setBackend({ ...backend, async load(id) { loads++; await blocked; return backend.load(id); } });
  try {
    next.doc.load(data);
    // La precarga de miniaturas se adelanta al primer cuadro. Se debe repintar al terminar.
    const loading = next.assets.ready([a.asset, b.asset]);
    await next.scene.settled();
    assert(!next.assets.bitmap(a.asset));
    resume();
    const release = await loading;
    eq(loads, 2);
    assert(next.doc.get(a.id).icon);
    close(await pixel(next, 371, 300), [255, 0, 0, 255], 2); eq((await pixel(next, 348, 277))[3], 0);
    close(await pixel(next, 429, 300), [0, 255, 0, 255], 2);
    release();
  } finally { resume(); next.destroy(); }
});
test('PSD: RGB, gris, RLE, transparencia y archivos rotos', async () => {
  const rgb = { width: 2, height: 1, channels: [[255, 0], [0, 128], [0, 255]] };
  for (const rle of [false, true]) { const d = decodePsd(psd({ ...rgb, rle }).buffer); eq([d.width, d.height], [2, 1]); eq([...d.data], [255, 0, 0, 255, 0, 128, 255, 255]); }
  eq([...decodePsd(psd({ width: 1, height: 2, mode: 1, channels: [[10, 200]] }).buffer).data], [10, 10, 10, 255, 200, 200, 200, 255]);
  // Rojo al 50 % mezclado con blanco: vuelve a ser rojo puro.
  const a = decodePsd(psd({ width: 1, height: 1, layers: -1, channels: [[255], [127], [127], [128]] }).buffer); close([...a.data], [255, 0, 0, 128], 2);
  eq(decodePsd(psd({ width: 1, height: 1, layers: 1, channels: [[255], [0], [0], [7]] }).buffer).data[3], 255);
  eq([...unpackBits(new Uint8Array([254, 9, 1, 3, 4, 128]), 0, 6, new Uint8Array(6))], [9, 9, 9, 3, 4, 0]);
  let error = ''; try { decodePsd(psd(rgb).buffer.slice(0, 44)); } catch (e) { error = e.message; } assert(/incompleto/.test(error), error);
  const r = await prepare(new File([psd(rgb)], 'a.psd')); eq((await read(r.blob)).at(0, 0), [255, 0, 0, 255]);
});
test('insertar: capa Imágenes abajo, pinta, selecciona y se deshace', async () => {
  const app = await mount(['images']); const first = app.doc.layers[0];
  app.doc.commit('capa', (tx) => tx.layers([{ ...first, auto: 'pen' }]));
  const it = await app.features.images.insert(await solid(100, 60, '#ff0000'), { x: 200, y: 150 });
  eq(app.doc.layers.map((l) => l.auto), ['images', 'pen']); eq(app.selection.ids, [it.id]); eq(app.kinds.bounds(it), { x: 150, y: 120, w: 100, h: 60 });
  eq(await pixel(app, 200, 150), [255, 0, 0, 255]); eq((await pixel(app, 140, 150))[3], 0);
  assert(app.kinds.hit(it, 155, 125, 1)); assert(!app.kinds.hit(it, 100, 125, 1));
  app.doc.undo(); eq(app.doc.size, 0); eq(app.doc.layers.length, 1); app.destroy();
});
test('opacidad, fondo blanco, alejado y SVG', async () => {
  const app = await mount(['images']);
  const it = await app.features.images.insert(await blobOf(canvas(400, 400, (x) => { x.fillStyle = '#00f'; x.fillRect(0, 0, 200, 400); })), { x: 400, y: 300, scale: 1 });
  app.doc.commit('o', (tx) => tx.put({ ...it, opacity: 0.5 })); near((await pixel(app, 300, 300))[3], 128, 2); eq((await pixel(app, 500, 300))[3], 0);
  app.doc.commit('a', (tx) => tx.put({ ...it, alpha: false })); eq(await pixel(app, 500, 300), [255, 255, 255, 255]);
  app.view.set({ zoom: 0.1 }); await app.scene.settled(); eq(await pixel(app, 390, 300), [0, 0, 255, 255]);
  eq(app.kinds.svg(it, {}), ''); assert(app.kinds.svg(it, { assets: () => 'data:image/png;base64,AA' }).includes('href="data:image/png')); app.destroy();
});
test('soltar y pegar varios archivos', async () => {
  const app = await mount(['images']);
  const files = [new File([await solid(50, 50, '#f00')], 'a.png', { type: 'image/png' }), new File([await solid(50, 50, '#0f0')], 'b.png', { type: 'image/png' })];
  const data = new DataTransfer(); files.forEach((f) => data.items.add(f));
  const r = app.stage.getBoundingClientRect();
  app.stage.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })); assert(app.root.querySelector('.drop-hint'));
  app.stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data, clientX: r.left + 300, clientY: r.top + 200 }));
  for (let i = 0; i < 60 && app.doc.size < 2; i++) await wait(20);
  eq(app.doc.size, 2); eq(app.kinds.boundsOf(app.doc.all()), { x: 240, y: 175, w: 120, h: 50 }); app.doc.undo(); eq(app.doc.size, 0);
  const typed = new DataTransfer(); typed.items.add(files[0]); const field = document.createElement('input'); app.root.append(field);
  paste(field, typed); await wait(150); eq(app.doc.size, 0);
  const pasted = new DataTransfer(); pasted.items.add(files[0]);
  paste(document.body, pasted);
  for (let i = 0; i < 60 && !app.doc.size; i++) await wait(20);
  eq(app.doc.size, 1); app.destroy();
});
test('recortar desde la acción de selección', async () => {
  const app = await mount(['images']), actions = new Map();
  app.features.selection = { addAction: (a) => actions.set(a.id, a) }; app.events.emit('app:ready');
  const it = await app.features.images.insert(await blobOf(canvas(100, 100, (x) => { x.fillStyle = '#f00'; x.fillRect(0, 0, 100, 100); x.fillStyle = '#0f0'; x.fillRect(25, 25, 50, 50); })), { x: 400, y: 300 });
  actions.get('image-alpha').run(); eq(app.doc.get(it.id).alpha, false); actions.get('image-alpha').run(); eq(app.doc.get(it.id).alpha, true);
  const done = actions.get('image-crop').run(); await wait(80);
  const handle = app.root.querySelector('.crop-handle.se'), fire = (t, x, y) => handle.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 5, clientX: x, clientY: y }));
  fire('pointerdown', 500, 500); fire('pointermove', 450, 450); fire('pointerup', 450, 450);
  [...app.root.querySelectorAll('.dialog-foot .btn')].at(-1).click(); await done;
  const now = app.doc.get(it.id); eq([now.w, now.h], [50, 50]); eq(app.kinds.bounds(now), { x: 350, y: 250, w: 50, h: 50 }); eq(await pixel(app, 390, 290), [0, 255, 0, 255]);
  app.destroy();
});
test('lo copiado en Masmelo lo pega la selección; una imagen de fuera, este módulo', async () => {
  const app = await mount(['images', 'selection']); if (!app.features.selection?.copy) { app.destroy(); return; }
  await app.features.images.insert(await solid(40, 40, '#f00'), { x: 100, y: 100 }); app.features.selection.copy(); await wait(100);
  const saved = JSON.parse(localStorage.getItem('masmelo:clipboard')), file = new File([await solid(50, 50, '#0f0')], 'x.png', { type: 'image/png' });
  const own = new DataTransfer(); own.items.add(file); own.setData('text/html', `<img alt="masmelo:${saved.id}" src="">`);
  paste(document.body, own); await wait(150);
  eq(app.doc.size, 2); assert([...app.doc.all()].every((i) => i.w === 40));
  const out = new DataTransfer(); out.items.add(file); paste(document.body, out);
  for (let i = 0; i < 60 && app.doc.size < 3; i++) await wait(20);
  eq([...app.doc.all()].filter((i) => i.w === 50).length, 1); localStorage.removeItem('masmelo:clipboard'); app.destroy();
});
test('un archivo .masmelo va a la galería y las imágenes que lo acompañan al lienzo', async () => {
  const app = await mount(['images']), got = []; app.features.gallery = { importFile: async (f) => { got.push(f.name); } };
  await app.features.images.importFiles([new File([new Uint8Array([0x1f, 0x8b, 8])], 'Casa.masmelo'), new File([await solid(20, 20, '#f00')], 'a.png')]);
  eq(got, ['Casa.masmelo']); eq(app.doc.size, 1); app.destroy();
});
