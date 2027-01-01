// Escritor de PDF: objetos, tabla xref y contenido de página. Las coordenadas del pintor ya son puntos con la Y hacia abajo.

import { latin1, deflate } from './bytes.js';

const num = (v) => { const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
/** Cadena de texto en UTF-16BE con marca, válida para cualquier idioma. */
const hexText = (s) => `<FEFF${[...Array(s.length).keys()].map((i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
const stamp = (d) => `(D:${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z)`;

export function createPdf({ title = '', date = new Date() } = {}) {
  const objects = [null], pages = [];
  const states = new Map(), xobjects = [];
  const reserve = () => objects.push(null) - 1;
  const catalog = reserve(), tree = reserve(), resources = reserve(), info = reserve();

  /** Añade un objeto. stream: Uint8Array; flate: comprimirlo al terminar. */
  function add(dict, stream = null, { flate = false } = {}) { const id = reserve(); objects[id] = { dict, stream, flate }; return id; }
  const xobject = (dict, stream, opts) => { const id = add(`/Type /XObject ${dict}`, stream, opts); xobjects.push(id); return id; };

  /** Estado gráfico compartido: { ca, blend, mask } → nombre. */
  function state({ ca = 1, blend = 'Normal', mask = null }) {
    const key = `/ca ${num(ca)} /CA ${num(ca)} /BM /${blend} /SMask ${mask ? `<< /S /Luminosity /G ${mask} 0 R >>` : '/None'}`;
    if (!states.has(key)) states.set(key, `G${states.size}`);
    return states.get(key);
  }

  /** Imagen sin pérdidas desde filas con filtro PNG ya comprimidas. */
  function image({ width, height, data, colors = 3, smask = null }) {
    return xobject(`/Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8 /ColorSpace /${colors === 1 ? 'DeviceGray' : 'DeviceRGB'}${smask ? ` /SMask ${smask} 0 R` : ''} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent 8 /Columns ${width} >>`, data);
  }
  const jpeg = ({ width, height, components = 3, data }) =>
    xobject(`/Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8 /ColorSpace /${components === 1 ? 'DeviceGray' : 'DeviceRGB'} /Filter /DCTDecode`, data);

  /** Página de w × h puntos. draw(painter) la pinta; puede ser asíncrono. */
  async function page(w, h, draw) {
    // Más de 200 pulgadas no cabe en el límite clásico: se declara una unidad mayor.
    const unit = Math.max(1, Math.ceil(Math.max(w, h) / 14400)), W = w / unit, H = h / unit;
    const px = (x) => num(x / unit), py = (y) => num(H - y / unit), box = `[0 0 ${num(W)} ${num(H)}]`;
    let ops = [];
    const painter = {
      path(segs, { fill, stroke, width = 1, cap = 0, join = 0, miter = 4, dash = [], dashOffset = 0, evenodd = false, fillOpacity = 1, strokeOpacity = 1 }) {
        const shape = segs.map((s) => (s[0] === 'Z' ? 'h' : `${s.slice(1).map((v, i) => (i % 2 ? py(v) : px(v))).join(' ')} ${s[0].toLowerCase()}`)).join('\n');
        const rgb = (c, op) => `${c.map((v) => num(v / 255)).join(' ')} ${op}`;
        if (fill) ops.push('q', `/${state({ ca: fillOpacity })} gs`, rgb(fill, 'rg'), shape, evenodd ? 'f*' : 'f', 'Q');
        if (stroke) {
          ops.push('q', `/${state({ ca: strokeOpacity })} gs`, rgb(stroke, 'RG'), `${px(width)} w ${cap} J ${join} j ${num(miter)} M [${dash.map(px).join(' ')}] ${px(dashOffset)} d`, shape, 'S', 'Q');
        }
      },
      /** Coloca una imagen: m lleva el cuadrado 0..1 (Y hacia abajo) a la página. */
      image(id, m, opacity = 1) {
        const [a, b, c, d, e, f] = m;
        ops.push('q', `/${state({ ca: opacity })} gs`, `${px(a)} ${num(-b / unit)} ${num(-c / unit)} ${px(d)} ${px(e + c)} ${py(f + d)} cm`, `/X${id} Do`, 'Q');
      },
      /** Pinta fn aparte y lo aplica de una vez con opacidad, fusión y máscara (un grupo de maskOf). */
      async group({ opacity = 1, blend = 'Normal', mask = null }, fn) {
        const id = await form(fn);
        ops.push('q', `/${state({ ca: opacity, blend, mask })} gs`, `/X${id} Do`, 'Q');
      },
      /** Máscara de luminosidad: lo blanco se ve. */
      maskOf: (fn) => form(fn),
    };
    async function form(fn) {
      const outer = ops;
      ops = [];
      let inner;
      try { await fn(painter); inner = ops; } finally { ops = outer; }
      return xobject(`/Subtype /Form /BBox ${box} /Resources ${resources} 0 R /Group << /S /Transparency /CS /DeviceRGB /I true >>`, latin1(inner.join('\n')), { flate: true });
    }
    await draw(painter);
    const content = add('', latin1(ops.join('\n')), { flate: true });
    pages.push(add(`/Type /Page /Parent ${tree} 0 R /MediaBox ${box}${unit > 1 ? ` /UserUnit ${unit}` : ''} /Resources ${resources} 0 R /Contents ${content} 0 R /Group << /S /Transparency /CS /DeviceRGB >>`));
  }

  async function finish() {
    objects[catalog] = { dict: `/Type /Catalog /Pages ${tree} 0 R` };
    objects[tree] = { dict: `/Type /Pages /Count ${pages.length} /Kids [${pages.map((p) => `${p} 0 R`).join(' ')}]` };
    objects[resources] = { dict: `/ExtGState << ${[...states].map(([k, n]) => `/${n} << /Type /ExtGState ${k} >>`).join(' ')} >> /XObject << ${xobjects.map((x) => `/X${x} ${x} 0 R`).join(' ')} >>` };
    objects[info] = { dict: `/Title ${hexText(title)} /Producer (Masmelo) /CreationDate ${stamp(date)}` };
    const parts = [], offsets = [];
    let at = 0;
    const push = (p) => { const b = typeof p === 'string' ? latin1(p) : p; parts.push(b); at += b.length; };
    push('%PDF-1.6\n%\xe2\xe3\xcf\xd3\n');
    for (let id = 1; id < objects.length; id++) {
      const { dict, stream, flate } = objects[id];
      const data = stream && flate ? await deflate(stream) : stream;
      offsets.push(at);
      push(`${id} 0 obj\n<< ${dict}${data ? `${flate ? ' /Filter /FlateDecode' : ''} /Length ${data.length}` : ''} >>\n`);
      if (data) { push('stream\n'); push(data); push('\nendstream\n'); }
      push('endobj\n');
    }
    const xref = at;
    push(`xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
    push(`trailer\n<< /Size ${objects.length} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }
  return { page, image, jpeg, finish };
}
