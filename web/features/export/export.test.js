import { test, assert, eq, near, mount, wait } from '../../tests/harness.js';
import { boundsOfPoints, inflate, applyMatrix, mapPoints, multiply, transformRect } from '../../core/geom.js';
import { crc32, latin1 } from './bytes.js';
import { jpegInfo } from './png.js';
import { parsePath } from './path.js';
import { toAci, layerNames } from './dxf.js';
import { fileName, maskTree, pageOrder, strips, visibleFrame } from './plan.js';
import { createRenderer, createTask } from './raster.js';
import { encodePng } from './png.js';
import { openDialog } from './dialog.js';

// Trazo y mancha mínimos: así las pruebas no dependen de ink.
function fakes(app) {
  const list = (it) => { const o = []; for (let i = 0; i < it.points.length; i += 6) o.push([it.points[i], it.points[i + 1]]); return o; };
  const d = (it) => list(it).map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
  app.kinds.register('stroke', {
    draw(ctx, it) { ctx.globalAlpha *= it.opacity; ctx.strokeStyle = it.color; ctx.lineWidth = it.size; ctx.stroke(new Path2D(d(it))); },
    bounds: (it) => inflate(boundsOfPoints(it.points), it.size / 2),
    transform: (it, m) => ({ ...it, points: mapPoints(it.points, (x, y) => applyMatrix(m, x, y)) }),
    hit: () => true, outline: list,
    composite: (it) => (it.brush === 'mask-hard' ? 'destination-out' : 'source-over'),
    svg: (it) => (it.brush === 'airbrush' ? '' : `<path d="${d(it)}" fill="none" stroke="${it.color}" stroke-width="${it.size}" stroke-opacity="${it.opacity}"/>`),
  });
  app.kinds.register('image', {
    draw(ctx, it, env) { ctx.transform(...it.m); const b = env.asset(it.asset); if (b) ctx.drawImage(b, 0, 0, it.w, it.h); },
    bounds: (it) => transformRect(it.m, { x: 0, y: 0, w: it.w, h: it.h }),
    transform: (it, m) => ({ ...it, m: multiply(m, it.m) }), hit: () => true,
    svg: (it, ctx) => `<image transform="matrix(${it.m.join(' ')})" width="${it.w}" height="${it.h}" preserveAspectRatio="none" href="${ctx.assets(it.asset)}"/>`,
  });
}
const line = (x0, y0, x1, y1, more = {}) => ({ type: 'stroke', brush: 'fixed', color: '#ff0000', opacity: 1, size: 20, smoothing: 0, points: [x0, y0, 0.5, 0, 0, 0, x1, y1, 0.5, 0, 0, 8], ...more });
/** Dos capas: una línea roja de 100 × 20 en (0, 0) con un corte en medio, y una azul a media opacidad. */
async function sample(extra) {
  const app = await mount(['export']); fakes(app);
  app.doc.load({
    name: 'Casa & <patio>', settings: { background: '#ffffff' },
    layers: [{ id: 'a', name: 'Líneas & "rojo"', visible: true, opacity: 1 }, { id: 'b', name: 'Azul', visible: true, opacity: 0.5 }, { id: 'c', name: 'Oculta', visible: false, opacity: 1 }],
    items: [
      { id: '1', layer: 'a', z: 1, ...line(0, 10, 100, 10) },
      { id: '2', layer: 'a', z: 2, ...line(50, -5, 50, 25, { brush: 'mask-hard', size: 10, color: '#123456' }) },
      { id: '3', layer: 'b', z: 1, ...line(0, 50, 100, 50, { color: '#0000ff' }) },
      { id: '4', layer: 'c', z: 1, ...line(0, 90, 100, 90, { color: '#00ff00' }) },
      ...(extra ?? []),
    ],
  });
  return { app, render: app.features.export.render };
}
const AREA = { x: 0, y: 0, w: 100, h: 100 };
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
async function decode(blob) {
  const bmp = await createImageBitmap(blob), ctx = document.createElement('canvas').getContext('2d');
  ctx.canvas.width = bmp.width; ctx.canvas.height = bmp.height; ctx.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, at: (x, y) => [...ctx.getImageData(x, y, 1, 1).data] };
}
async function decodeSvg(text, w, h) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  await img.decode();
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.canvas.width = w; ctx.canvas.height = h; ctx.drawImage(img, 0, 0, w, h);
  return (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
}
const close = (a, b, tol = 2) => a.forEach((v, i) => near(v, b[i], tol, `color ${a}`));
const inflateZ = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

/** Lee los trozos de un PNG comprobando cada CRC. */
function pngChunks(b) {
  eq([...b.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const v = new DataView(b.buffer), out = [];
  for (let i = 8; i < b.length;) {
    const len = v.getUint32(i), body = b.subarray(i + 4, i + 8 + len);
    eq(v.getUint32(i + 8 + len), crc32(body), 'crc');
    out.push([String.fromCharCode(...body.subarray(0, 4)), body.slice(4)]); i += 12 + len;
  }
  return out;
}

test('crc y nombres de archivo', () => {
  eq(crc32(latin1('123456789')), 0xcbf43926);
  eq(fileName('Casa: planta/baja?', 'png'), 'Casa planta baja.png');
  eq(fileName('  ..', 'pdf'), 'Dibujo.pdf'); eq(fileName('CON', 'svg'), 'CON_.svg'); eq(fileName('Ñandú 1.5', 'jpg'), 'Ñandú 1.5.jpg');
});
test('trazados SVG: relativos, arcos y abreviados', () => {
  eq(parsePath('m10 10l5-5h5v5z'), [['M', 10, 10], ['L', 15, 5], ['L', 20, 5], ['L', 20, 10], ['Z']]);
  eq(parsePath('M0 0 10 0 10.5.5'), [['M', 0, 0], ['L', 10, 0], ['L', 10.5, 0.5]]);
  eq(parsePath('M0 0C0 0 1 1 2 2S4 4 5 5')[2], ['C', 3, 3, 4, 4, 5, 5]);
  const arc = parsePath('M10 0A10 10 0 01-10 0');
  eq(arc.length, 3); near(arc[1][5], 0); near(arc[1][6], 10); near(arc[2][5], -10);
  let failed = false; try { parsePath('M0 0 Lx'); } catch { failed = true; } assert(failed);
});
test('franjas, máscaras y orden de páginas', () => {
  eq(strips(100, 250, 10000).map((s) => s.rows), [100, 100, 50]);
  const r = (x, y) => ({ x, y, w: 10, h: 10 }), it = (id, x, mask) => ({ id, mask, b: r(x, 0) });
  const rules = { isMask: (i) => !!i.mask, bounds: (i) => i.b };
  const t = maskTree([it(1, 0, true), it(2, 0), it(3, 50, true), it(4, 5, true), it(5, 5, true), it(6, 0)], rules);
  eq(t.depth, 1); eq(t.nodes[0].masks.map((m) => m.id), [4, 5]); eq(t.nodes[1].id, 6);
  eq(pageOrder([{ n: 3, rect: r(0, 20) }, { n: 2, rect: r(20, 0) }, { n: 1, rect: r(0, 2) }]).map((p) => p.n), [1, 2, 3]);
});
test('PNG: tamaño, densidad y colores con fondo y sin él', async () => {
  const { app, render } = await sample();
  const blob = await render({ format: 'png', region: AREA, ppi: 192 }), chunks = pngChunks(await bytesOf(blob));
  eq(chunks[1][0], 'pHYs'); eq(new DataView(chunks[1][1].buffer).getUint32(0), Math.round(192 / 0.0254));
  const img = await decode(blob);
  eq([img.w, img.h], [200, 200]); eq(img.at(20, 20), [255, 0, 0, 255]); eq(img.at(100, 20), [255, 255, 255, 255]); close(img.at(20, 100), [128, 128, 255, 255]); eq(img.at(20, 180), [255, 255, 255, 255]);
  const clear = await decode(await render({ format: 'png', region: AREA, ppi: 96, background: false, visibleOnly: false }));
  eq(clear.at(50, 10)[3], 0); near(clear.at(10, 50)[3], 128, 2); eq(clear.at(10, 90), [0, 255, 0, 255]);
  app.destroy();
});
test('PNG por franjas igual que el del navegador', async () => {
  const { app, render } = await sample();
  for (const background of [true, false]) {
    const a = await decode(await render({ format: 'png', region: AREA, ppi: 96, background })), raw = await render({ format: 'png', region: AREA, ppi: 96, background, bandArea: 1 });
    eq([...new Set(pngChunks(await bytesOf(raw)).map((c) => c[0]))], ['IHDR', 'pHYs', 'IDAT', 'IEND']);
    const b = await decode(raw);
    eq([b.w, b.h], [100, 100]);
    for (const [x, y] of [[10, 10], [50, 10], [10, 50], [99, 99], [0, 0]]) eq(a.at(x, y), b.at(x, y), `${x},${y}`);
  }
  // Cortes entre franjas: degradado conocido de 3 franjas.
  const px = new Uint8Array(4 * 5 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37) & 255));
  const img = await decode(await encodePng({ width: 4, height: 5, ppi: 72, strips: [[0, 2], [2, 4], [4, 5]].map(([p, q]) => ({ pixels: px.subarray(p * 16, q * 16), rows: q - p })) }));
  for (let y = 0; y < 5; y++) for (let x = 0; x < 4; x++) eq(img.at(x, y), [...px.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)]);
  app.destroy();
});
test('JPG con densidad JFIF y fondo blanco; WebP', async () => {
  const { app, render } = await sample(); app.doc.commit('f', (tx) => tx.settings({ background: '#00ff00' }));
  const blob = await render({ format: 'jpg', region: AREA, ppi: 300, background: false }), b = await bytesOf(blob);
  eq(String.fromCharCode(...b.slice(6, 10)), 'JFIF'); eq([...b.slice(13, 18)], [1, 300 >> 8, 300 & 255, 300 >> 8, 300 & 255]);
  eq(jpegInfo(b), { height: 313, width: 313, components: 3, orientation: 1 });
  close((await decode(blob)).at(300, 300), [255, 255, 255, 255], 3);
  const webp = await render({ format: 'webp', region: AREA, ppi: 96 });
  eq(webp.type, 'image/webp'); eq((await decode(webp)).w, 100);
  app.destroy();
});
test('zona visible girada', async () => {
  const { app, render } = await sample();
  app.view.set({ cx: 50, cy: 50, zoom: 2, rot: Math.PI / 2 });
  const f = visibleFrame(app.view.get(), app.view.w, app.view.h, app.view.visible());
  eq(applyMatrix(f.m, 50, 50).map(Math.round), [200, 150]);
  const img = await decode(await render({ format: 'png', region: 'visible', scale: 1 })), [sx, sy] = app.view.toScreen(10, 10).map(Math.round);
  eq([img.w, img.h], [800, 600]); close(img.at(sx, sy), [255, 0, 0, 255]);
  app.destroy();
});

/** Lector mínimo de PSD. */
function readPsd(b) {
  const v = new DataView(b.buffer); let p = 0;
  const u16 = () => (p += 2, v.getUint16(p - 2)), u32 = () => (p += 4, v.getUint32(p - 4)), i32 = () => (p += 4, v.getInt32(p - 4)), i16 = () => (p += 2, v.getInt16(p - 2)), str = (n) => (p += n, String.fromCharCode(...b.subarray(p - n, p)));
  const plane = (w, h, counts) => {
    const out = new Uint8Array(w * h);
    counts.forEach((n, y) => {
      const end = p + n; let o = y * w;
      while (p < end) { const c = b[p++]; if (c < 128) { out.set(b.subarray(p, p + c + 1), o); p += c + 1; o += c + 1; } else { out.fill(b[p++], o, o + 257 - c); o += 257 - c; } }
      eq(p, end, 'fila'); eq(o, (y + 1) * w, 'ancho de fila');
    });
    return out;
  };
  const rows = (h) => Array.from({ length: h }, u16);
  eq(str(4), '8BPS'); eq(u16(), 1); p += 6;
  const channels = u16(), height = u32(), width = u32(); eq(u16(), 8); eq(u16(), 3); eq(u32(), 0);
  const res = u32(), resEnd = p + res; eq(str(4), '8BIM'); eq(u16(), 1005); p += 2; eq(u32(), 16); const ppi = u32() / 65536; p = resEnd;
  let end = u32(); end += p; const infoLen = u32(), infoEnd = p + infoLen, count = i16();
  eq(infoLen % 2, 0);
  const layers = Array.from({ length: Math.abs(count) }, () => {
    const y = i32(), x = i32(), h = i32() - y, w = i32() - x, ch = Array.from({ length: u16() }, () => [i16(), u32()]);
    eq(str(8), '8BIMnorm'); const opacity = b[p++]; p++; const flags = b[p++]; p++;
    let stop = u32(); stop += p; eq([u32(), u32()], [0, 0]); const n = b[p++], short = str(n); p += 3 - (n % 4);
    eq(str(8), '8BIMluni'); const len = u32(), chars = u32(); let name = ''; const from = p; for (let i = 0; i < chars; i++) name += String.fromCharCode(u16()); eq(from - 4 + len, stop, 'extra'); p = stop;
    return { x, y, w, h, ch, opacity, visible: !(flags & 2), short, name };
  });
  for (const l of layers) { l.data = {}; for (const [id, len] of l.ch) { const to = p + len; eq(u16(), 1); l.data[id] = plane(l.w, l.h, rows(l.h)); eq(p, to, 'canal'); } }
  p = infoEnd; eq(u32(), 0); eq(p, end, 'sección de capas');
  eq(u16(), 1); const counts = Array.from({ length: channels }, () => rows(height)), comp = counts.map((c) => plane(width, height, c));
  eq(p, b.length, 'final');
  return { width, height, channels, ppi, count, layers, comp };
}
test('PSD: capas con nombre, opacidad, visibilidad y compuesta', async () => {
  const { app, render } = await sample();
  const psd = readPsd(await bytesOf(await render({ format: 'psd', region: AREA, ppi: 96, visibleOnly: false })));
  eq([psd.width, psd.height, psd.channels, psd.ppi, psd.count], [100, 100, 3, 96, 4]);
  eq(psd.layers.map((l) => [l.name, l.opacity, l.visible]), [['Fondo', 255, true], ['Líneas & "rojo"', 255, true], ['Azul', 128, true], ['Oculta', 255, false]]);
  const red = psd.layers[1], at = (x, y) => (y - red.y) * red.w + x - red.x;
  eq(red.short, 'Lineas & "rojo"'); eq([red.data[0][at(10, 10)], red.data[-1][at(10, 10)], red.data[-1][at(50, 10)]], [255, 255, 0]); assert(red.h < 30, 'caja ajustada');
  near(psd.comp[0][50 * 100 + 10], 128, 2); eq([0, 1, 2].map((c) => psd.comp[c][90 * 100 + 10]), [255, 255, 255]);
  const clear = readPsd(await bytesOf(await render({ format: 'psd', region: AREA, ppi: 96, background: false })));
  eq([clear.channels, clear.count, clear.comp[3][30 * 100]], [4, -2, 0]);
  app.destroy();
});

/** Comprueba xref, longitudes y cabecera. Devuelve { id → { dict, data } }. */
async function readPdf(blob) {
  const b = await bytesOf(blob), s = new TextDecoder('latin1').decode(b);
  assert(s.startsWith('%PDF-1.')); assert(s.endsWith('%%EOF\n'));
  const start = Number(s.match(/startxref\n(\d+)\n/)[1]); eq(s.slice(start, start + 4), 'xref');
  const count = Number(s.slice(start).match(/^xref\n0 (\d+)/)[1]), lines = s.slice(s.indexOf('\n', start + 5) + 1).slice(0, count * 20), objects = {};
  for (let id = 1; id < count; id++) {
    const entry = lines.slice(id * 20, id * 20 + 20); assert(/^\d{10} 00000 n \n$/.test(entry), entry);
    const at = Number(entry.slice(0, 10)), head = `${id} 0 obj\n`; eq(s.slice(at, at + head.length), head);
    const line = s.indexOf('>>\n', at), len = s.slice(at, line).match(/\/Length (\d+)/), dict = s.slice(at + head.length, line);
    let data = null;
    if (len) { const from = line + 3 + 7; eq(s.slice(line + 3, from), 'stream\n'); data = b.slice(from, from + Number(len[1])); eq(s.slice(from + data.length, from + data.length + 18), '\nendstream\nendobj\n'); }
    objects[id] = { dict, data: data && dict.includes('/FlateDecode') ? await inflateZ(data) : data };
  }
  const text = (o) => new TextDecoder('latin1').decode(o.data);
  return { objects: Object.values(objects), find: (re) => Object.values(objects).filter((o) => re.test(o.dict)), text };
}
test('PDF vectorial: xref, tamaño real, trazos, grupos y máscara', async () => {
  const { app, render } = await sample([{ id: '5', layer: 'b', z: 2, ...line(0, 75, 100, 75, { brush: 'airbrush', size: 4 }) }]);
  const pdf = await readPdf(await render({ format: 'pdf', region: AREA, ppi: 96 }));
  assert(pdf.find(/\/Type \/Page /)[0].dict.includes('/MediaBox [0 0 75 75]'));
  const all = pdf.objects.filter((o) => o.data && !/Image/.test(o.dict)).map(pdf.text).join('\n');
  assert(all.includes('0 67.5 m\n75 67.5 l\nS'), 'línea roja en puntos y con la Y hacia arriba'); assert(all.includes('1 0 0 RG') && all.includes('15 w'));
  const gs = pdf.find(/ExtGState/)[0].dict; assert(gs.includes('/ca 0.5') && gs.includes('/Luminosity'));
  const img = pdf.find(/\/Subtype \/Image/); eq(img.length, 2); const main = img.find((o) => o.dict.includes('/SMask')); eq(main.data.length, 6 * (1 + 100 * 3));
  assert(pdf.find(/\/Title <FEFF/).length === 1);
  app.destroy();
});
test('PDF aplanado: JPEG opaco o imagen con máscara de transparencia', async () => {
  const { app, render } = await sample();
  const a = await readPdf(await render({ format: 'pdf', vector: false, region: AREA, ppi: 192 })), jpg = a.find(/DCTDecode/)[0];
  eq(jpegInfo(jpg.data).width, 200); assert(a.text(a.objects.find((o) => o.data && !/Image/.test(o.dict))).includes('75 0 0 75 0 0 cm'));
  const b = await readPdf(await render({ format: 'pdf', vector: false, region: AREA, ppi: 96, background: false }));
  eq(b.find(/\/SMask \d+ 0 R/).length, 1); eq(b.find(/DeviceGray/)[0].data.length, 100 * 101);
  app.destroy();
});
async function photo(w, h, color, type = 'image/png') {
  const ctx = document.createElement('canvas').getContext('2d'); ctx.canvas.width = w; ctx.canvas.height = h; ctx.fillStyle = color; ctx.fillRect(0, 0, w, h);
  return new Promise((r) => ctx.canvas.toBlob(r, type));
}
async function withPages() {
  const { app, render } = await sample(), jpg = await photo(40, 60, '#808000', 'image/jpeg'), { id } = await app.assets.put(jpg);
  const page = (n, x, y) => ({ type: 'image', layer: 'a', asset: id, w: 40, h: 60, m: [5, 0, 0, 5, x, y], opacity: 1, page: { doc: 'd', name: 'x', n, w: 595, h: 892.5 } });
  app.doc.commit('p', (tx) => { tx.put(page(3, 1000, 400)); tx.put(page(2, 1300, 0)); tx.put(page(1, 1000, 0)); });
  return { app, render, id, jpg };
}
test('PDF de páginas: una por imagen, en orden y con su tamaño', async () => {
  const { app, render } = await withPages();
  const pdf = await readPdf(await render({ format: 'pdf', region: 'pages', ppi: 96 })), list = pdf.find(/\/Type \/Page /);
  eq(list.length, 3); assert(list[0].dict.includes('/MediaBox [0 0 595 892.5]'), list[0].dict);
  eq(pdf.find(/DCTDecode/).length, 1, 'la foto se guarda una vez y sin recomprimir');
  eq(app.features.export && (await render({ format: 'pdf', region: 'pages', vector: false, ppi: 72 })).type, 'application/pdf');
  app.destroy();
});
test('SVG: XML válido, capas, máscara, imagen incrustada y colores', async () => {
  const { app, render } = await sample([{ id: '5', layer: 'b', z: 2, ...line(0, 75, 100, 75, { brush: 'airbrush', size: 4 }) }]);
  const { id } = await app.assets.put(await photo(8, 8, '#00ffff'));
  app.doc.commit('i', (tx) => tx.put({ type: 'image', layer: 'a', asset: id, w: 8, h: 8, m: [1, 0, 0, 1, 90, 90], opacity: 1 }));
  const text = await (await render({ format: 'svg', region: AREA, ppi: 96, visibleOnly: false })).text(), xml = new DOMParser().parseFromString(text, 'image/svg+xml'), svg = xml.documentElement;
  assert(!xml.querySelector('parsererror')); eq(svg.getAttribute('viewBox'), '0 0 100 100'); eq(svg.getAttribute('width'), '26.458mm');
  eq(xml.querySelector('title').textContent, 'Casa & <patio>');
  const layers = [...svg.children].filter((e) => e.getAttribute('inkscape:groupmode')); eq(layers.map((l) => l.getAttribute('inkscape:label')), ['Líneas & "rojo"', 'Azul', 'Oculta']);
  eq(layers[1].getAttribute('opacity'), '0.5'); assert(layers[2].getAttribute('style').includes('display:none')); eq(xml.querySelectorAll('mask').length, 1); eq(xml.querySelectorAll('image').length, 2);
  const at = await decodeSvg(text, 200, 200);
  eq(at(20, 20), [255, 0, 0, 255]); eq(at(100, 20), [255, 255, 255, 255]); close(at(20, 100), [128, 128, 255, 255]); eq(at(188, 188), [0, 255, 255, 255]); eq(at(20, 170), [255, 255, 255, 255]);
  app.destroy();
});
test('DXF: pares código/valor, capas y polilíneas en milímetros', async () => {
  eq([toAci([255, 0, 0]), toAci([0, 0, 0]), toAci([255, 255, 255]), toAci([0, 0, 250])], [1, 7, 7, 5]); eq(layerNames(['Línea 1', 'linea 1', '0']), ['LINEA_1', 'LINEA_1_2', '0_2']);
  const { app, render } = await sample(), text = await (await render({ format: 'dxf', region: AREA, visibleOnly: false })).text();
  const lines = text.trimEnd().split('\r\n'); eq(lines.length % 2, 0);
  const pairs = Array.from({ length: lines.length / 2 }, (_, i) => [Number(lines[2 * i]), lines[2 * i + 1]]);
  assert(pairs.every(([c]) => Number.isInteger(c))); eq(pairs.at(-1), [0, 'EOF']);
  const n = (v) => pairs.filter(([c, x]) => c === 0 && x === v).length;
  eq([n('SECTION'), n('ENDSEC'), n('POLYLINE'), n('VERTEX'), n('SEQEND'), n('LAYER')], [3, 3, 3, 6, 3, 4]);
  const i = pairs.findIndex(([c, v]) => c === 0 && v === 'VERTEX'); eq(pairs[i + 3], [20, '23.8125']); eq(pairs[i + 1], [8, 'LINEAS_ROJO_']);
  assert(pairs.some(([c, v]) => c === 62 && v === '-7'), 'capa oculta apagada');
  app.destroy();
});
test('.masmelo: ida y vuelta con imágenes', async () => {
  const { app, render, id, jpg } = await withPages(), blob = await render({ format: 'masmelo' });
  eq([...(await bytesOf(blob)).slice(0, 2)], [0x1f, 0x8b]);
  const back = await app.features.export.unpack(blob);
  eq(back.doc, app.doc.toJSON()); eq([...back.assets.keys()], [id]); eq([...await bytesOf(back.assets.get(id))], [...await bytesOf(jpg)]);
  let error = ''; try { await app.features.export.unpack(new Blob(['hola'])); } catch (e) { error = e.message; } assert(error.includes('no es un dibujo'));
  app.destroy();
});
test('selección: solo lo elegido, con su máscara', async () => {
  const { app, render } = await sample(); app.selection.set(['1']);
  const img = await decode(await render({ format: 'png', ppi: 96, background: false }));
  eq([img.w, img.h], [124, 24]); eq(img.at(22, 12), [255, 0, 0, 255]); eq(img.at(62, 12)[3], 0);
  app.destroy();
});
test('errores y cancelación', async () => {
  const { app, render } = await sample();
  const fails = async (o, re) => { try { await render(o); } catch (e) { assert(re.test(e.message) || re.test(e.name), e.message); return; } assert(false, 'debía fallar'); };
  await fails({ region: 'selection' }, /No hay nada/); await fails({ region: 'pages', format: 'pdf' }, /No hay nada/); await fails({ format: 'gif' }, /desconocido/);
  await fails({ format: 'jpg', region: { x: 0, y: 0, w: 9000, h: 9000 }, ppi: 600 }, /demasiado grande/);
  await fails({ format: 'png', region: AREA, signal: AbortSignal.abort() }, /AbortError/);
  const stop = new AbortController(), big = render({ format: 'png', region: { x: 0, y: 0, w: 5000, h: 8000 }, ppi: 96, signal: stop.signal, onProgress: (f) => { if (f > 0) stop.abort(); } });
  let name = ''; try { await big; } catch (e) { name = e.name; } eq(name, 'AbortError');
  app.destroy();
});
test('PNG de 20000 px de ancho, por franjas y columnas', async () => {
  const { app, render } = await sample();
  const b = pngChunks(await bytesOf(await render({ format: 'png', region: { x: 0, y: 0, w: 20000, h: 20 }, ppi: 96 }))), head = new DataView(b[0][1].buffer);
  eq([head.getUint32(0), head.getUint32(4), b[0][1][9]], [20000, 20, 2]);
  const raw = await inflateZ(await bytesOf(new Blob(b.filter((c) => c[0] === 'IDAT').map((c) => c[1])))); eq(raw.length, 20 * 60001);
  app.destroy();
});
test('diálogo: opciones, vista previa y aviso de tamaño', async () => {
  const { app } = await sample(), closing = app.features.export.open(); await wait(200);
  const q = (s) => app.root.querySelector(`.export-dialog ${s}`);
  assert(q('.export-stage canvas'), 'vista previa'); assert(q('.export-info').textContent.includes('px')); assert(!/(^|\n)0($|\n)/.test(q('.dialog-body').parentElement.lastChild.textContent));
  q('[data-value="svg"]').click(); assert(!q('.export-tuning').textContent.includes('Resolución')); eq(app.prefs.get('export').format, 'svg');
  q('[data-value="jpg"]').click(); assert(q('.slider'));
  app.doc.commit('lejos', (tx) => tx.put({ ...line(20000, 20000, 20100, 20000), layer: 'a' })); q('[data-value="jpg"]').click();
  assert(q('.export-note').classList.contains('error')); assert(q('.btn.primary').disabled);
  q('[aria-label="Cerrar"]').click(); await closing; assert(!app.root.querySelector('.export-dialog'));
  app.destroy();
});
