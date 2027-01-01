// Los conectores siguen siendo trazos normales. La plantilla permite variar la distancia
// entre extremos sin deformar las puntas ni introducir redondeos acumulativos.
import { STRIDE, mapPoints } from '../../core/geom.js';

const ends = {
  'con-origen': [6, 50, 100, 50], codo: [0, 20, 80, 84], 'codo-doble': [0, 20, 100, 80],
  'codo-curvo': [0, 20, 80, 84], curva: [4, 76, 95, 67], 'curva-en-s': [0, 78, 100, 22],
  retorno: [16, 88, 76, 88], circular: [82, 29, 88, 38], bloque: [0, 50, 100, 50],
  'bloque-curvo': [4, 92, 98, 44], cheuron: [24, 50, 100, 50], 'a-mano': [2, 70, 93, 65],
};
const straight = new Set(['flecha', 'linea', 'flecha-abierta', 'doble-punta', 'con-origen', 'herencia', 'agregacion', 'discontinua']);

function closest(items, x, y) {
  let best = Infinity, at;
  items.forEach(({ points }, part) => {
    for (let i = 0; i < points.length; i += STRIDE) {
      const d = Math.hypot(points[i] - x, points[i + 1] - y);
      if (d < best) { best = d; at = [part, i]; }
    }
  });
  return at;
}
const read = (items, [part, i]) => items[part].points.slice(i, i + 2);
const binding = (v) => v?.id ? { id: v.id, port: v.port, at: v.at } : null;
const delta = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

export function createConnectors(pack) {
  const models = new Map();
  for (const { id, items } of pack.objects) {
    const key = id.split('/')[1];
    if (key === 'ciclo' || key === 'bifurcacion') continue; // no tienen dos extremos
    const [x, y, u, v] = ends[key] ?? [0, 50, 100, 50];
    const indices = [closest(items, x, y), closest(items, u, v)];
    const [a, b] = indices.map((i) => read(items, i));
    models.set(id, { items, indices, a, b, straight: straight.has(key) });
  }

  // El orden de las capas puede ser distinto al de la plantilla, p. ej. las puntas rellenas.
  function endpoints(items) {
    const first = items[0], model = models.get(first?.figure);
    if (!model || items.length !== model.items.length) return null;
    const ordered = [];
    for (const it of items) {
      const part = it.connector?.part;
      if (it.connector?.id !== first.connector?.id || it.figure !== first.figure || !Number.isInteger(part)
        || !model.items[part] || ordered[part] || it.points?.length !== model.items[part].points.length) return null;
      ordered[part] = it;
    }
    return model.indices.map((i) => read(ordered, i));
  }

  function reshape(items, [p, q], a, b) {
    const model = models.get(items[0].figure), [x, y] = model.a, [u, v] = model.b;
    const len = delta(p, q), original = delta(model.a, model.b);
    const angle = Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.atan2(v - y, u - x);
    const cos = Math.cos(angle), sin = Math.sin(angle), k = len / original;
    const head = Math.min(k, items[0].connector.scale || k);
    const project = (X, Y) => {
      let dx = (X - x) * k, dy = (Y - y) * k;
      if (model.straight) {
        // Solo se estira el centro. A cada lado se reservan 26 unidades para las puntas.
        const t = X - x, cap = 26;
        if (t <= cap) dx = t * head;
        else if (original - t <= cap) dx = len - (original - t) * head;
        else dx = cap * head + (t - cap) * (len - 2 * cap * head) / (original - 2 * cap);
        dy = (Y - y) * head;
      }
      return [p[0] + dx * cos - dy * sin, p[1] + dx * sin + dy * cos];
    };
    return items.map((it) => ({
      ...it, connector: { ...it.connector, a, b },
      points: mapPoints(model.items[it.connector.part].points, project),
    }));
  }

  function moveEnd(items, index, at, anchor = null) {
    const pair = endpoints(items);
    if (!pair) return items;
    pair[index] = anchor ? [anchor.x, anchor.y] : at;
    const { a, b } = items[0].connector;
    return reshape(items, pair, index === 0 ? binding(anchor) : a, index === 1 ? binding(anchor) : b);
  }

  function prepare(items, figure, scale, from, to) {
    const model = models.get(figure);
    if (!model) return items;
    const marked = items.map((it, part) => ({ ...it, connector: { id: items[0].id, a: null, b: null, part, scale } }));
    return from && to ? reshape(marked, [[from.x, from.y], [to.x, to.y]], binding(from), binding(to)) : marked;
  }

  return { endpoints, moveEnd, prepare, reshape };
}
