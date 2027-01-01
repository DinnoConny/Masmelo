// Escritor de DXF R12 (AC1009) en ASCII: capas, polilíneas y textos, en milímetros y con la Y hacia arriba.

const MM = 25.4 / 96;
const num = (v) => { const s = (Math.round(v * 1e4) / 1e4).toString(); return s === '-0' ? '0' : s; };

// Paleta ACI: 1-9 fijos, 10-249 por tono (15° por decena) y 250-255 grises.
const ACI = (() => {
  const out = [[1, [255, 0, 0]], [2, [255, 255, 0]], [3, [0, 255, 0]], [4, [0, 255, 255]], [5, [0, 0, 255]], [6, [255, 0, 255]], [8, [128, 128, 128]], [9, [192, 192, 192]]];
  const value = [1, 0.65, 0.5, 0.3, 0.15];
  for (let i = 10; i < 250; i++) {
    const hue = (Math.floor(i / 10) - 1) / 4, v = value[(i % 10) >> 1] * 255, low = i % 2 ? v / 2 : 0;
    const f = (n) => { const k = (n + hue) % 6; return v - (v - low) * Math.max(0, Math.min(k, 4 - k, 1)); };
    out.push([i, [f(5), f(3), f(1)]]);
  }
  [51, 91, 132, 173, 214, 255].forEach((g, i) => out.push([250 + i, [g, g, g]]));
  return out;
})();
/** Color ACI más parecido. El negro y el blanco son el 7, que se ve sobre cualquier fondo. */
export function toAci([r, g, b]) {
  if (Math.max(r, g, b) < 40 || Math.min(r, g, b) > 245) return 7;
  let best = 7, min = Infinity;
  for (const [i, c] of ACI) { const d = 2 * (c[0] - r) ** 2 + 4 * (c[1] - g) ** 2 + 3 * (c[2] - b) ** 2; if (d < min) { min = d; best = i; } }
  return best;
}
/** R12 solo admite A-Z, 0-9, $, - y _ en los nombres, hasta 31 caracteres. */
export function layerNames(names) {
  const used = new Set(['0']);
  return names.map((n) => {
    const base = n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9$_-]+/g, '_').slice(0, 27) || 'CAPA';
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}_${i}`;
    used.add(name);
    return name;
  });
}
const text = (s) => s.replace(/[\x00-\x1f]/g, ' ').replace(/[^\x20-\x7e]/gu, (c) => c.split('').map((ch) => `\\U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(''));

/**
 * { rect, layers } → texto DXF. rect (mundo) define el origen: su esquina inferior izquierda es 0,0.
 * layers: [{ name, visible, entities: [{ points: [[x, y]], closed, rgb } | { text, x, y, height, angle, align: 0 izquierda | 1 centro | 2 derecha, rgb }] }]
 */
export function writeDxf({ rect, layers }) {
  const out = [], g = (code, value) => out.push(code, value);
  const X = (x) => num((x - rect.x) * MM), Y = (y) => num((rect.y + rect.h - y) * MM);
  const names = layerNames(layers.map((l) => l.name));
  g(999, 'Masmelo - milimetros');
  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1009');
  g(9, '$INSUNITS'); g(70, 4);
  g(9, '$MEASUREMENT'); g(70, 1);
  g(9, '$EXTMIN'); g(10, 0); g(20, 0); g(30, 0);
  g(9, '$EXTMAX'); g(10, num(rect.w * MM)); g(20, num(rect.h * MM)); g(30, 0);
  g(0, 'ENDSEC'); g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
  g(0, 'ENDTAB'); g(0, 'TABLE'); g(2, 'LAYER'); g(70, names.length + 1);
  ['0', ...names].forEach((n, i) => { g(0, 'LAYER'); g(2, n); g(70, 0); g(62, i && !layers[i - 1].visible ? -7 : 7); g(6, 'CONTINUOUS'); });
  g(0, 'ENDTAB'); g(0, 'ENDSEC'); g(0, 'SECTION'); g(2, 'ENTITIES');
  layers.forEach((layer, i) => {
    for (const e of layer.entities) {
      if (e.text != null) {
        g(0, 'TEXT'); g(8, names[i]); g(62, toAci(e.rgb)); g(10, X(e.x)); g(20, Y(e.y)); g(30, 0);
        g(40, num(e.height * MM)); g(1, text(e.text)); g(50, num(e.angle));
        if (e.align) { g(72, e.align); g(11, X(e.x)); g(21, Y(e.y)); g(31, 0); }
        continue;
      }
      if (!e.points.length) continue;
      const pts = e.points.length === 1 ? [e.points[0], e.points[0]] : e.points;
      g(0, 'POLYLINE'); g(8, names[i]); g(62, toAci(e.rgb)); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, e.closed ? 1 : 0);
      for (const [x, y] of pts) { g(0, 'VERTEX'); g(8, names[i]); g(10, X(x)); g(20, Y(y)); g(30, 0); }
      g(0, 'SEQEND'); g(8, names[i]);
    }
  });
  g(0, 'ENDSEC'); g(0, 'EOF');
  return `${out.join('\r\n')}\r\n`;
}
