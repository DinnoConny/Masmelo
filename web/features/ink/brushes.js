// Catálogo de pinceles: comportamiento (spec) y ficha para la rueda.

const fast = (v) => 1 - Math.exp(-v / 1.5);             // velocidad px/ms → 0..1
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const ease = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const one = () => 1;
const NIB = -Math.PI / 4;

/**
 * Respuesta a la presión → factor de ancho. Un lápiz real se mueve entre 0,25 y 0,85: ahí va casi todo el recorrido.
 * 0,25 → 0,36 · 0,4 → 0,66 · 0,55 → 1 (mano normal) · 0,7 → 1,35 · 0,85 → 1,62 · 1 → 1,72
 */
export const press = (p) => 0.14 + 1.58 * ease(clamp01(p) ** 1.05);
/** El lápiz tumbado sombrea; la inclinación normal de escribir (hasta unos 35°) casi no cuenta. */
const shade = (t) => ease((t - 0.33) / 0.5);

// mode: 'line' ancho fijo · 'strip' banda variable · 'pencil' banda con grano · 'nib' bisel · 'soft' sellos · 'water' · 'area' · 'dots'
// radius(presión, inclinación, velocidad, rumbo, { steady, raw }) → fracción de size/2
//   steady: presión constante (ratón, dedo): la vida sale de la velocidad · raw: trazo sin suavizar
// reach(presión máx., inclinación máx.) → cota de esa fracción · flow(radio) → carga del aerógrafo
const nib = (dir, a, b) => a + b * (dir == null ? 0.5 : Math.abs(Math.sin(dir - NIB)));
const linear = (p) => 0.05 + 2 * p, free = (p) => press(p) ** 1.15;
export const SPECS = {
  pen: {
    mode: 'strip', slope: 0.05, taper: 1.6, reach: (p) => Math.max(1.15, 1.06 * press(p)),
    radius: (p, t, v, dir, o) => (o?.steady ? 1.15 - 0.8 * fast(v) : press(p) * (1.06 - 0.22 * fast(v))),
  },
  fountain: {
    mode: 'strip', slope: 0.07, taper: 1.4, reach: (p) => Math.max(1.25, 1.22 * press(p)),
    radius: (p, t, v, dir, o) => (o?.steady ? (0.4 + 0.85 * fast(v)) * nib(dir, 0.78, 0.22) : press(p) * (0.9 + 0.2 * fast(v)) * nib(dir, 0.7, 0.4)),
  },
  // Sin suavizar es lineal: los trozos cortados guardan su ancho exacto como presión (ver kind.js, centerline).
  dynamic: { mode: 'strip', radius: (p, t, v, dir, o) => (o?.raw ? linear(p) : free(p)), reach: (p) => Math.max(linear(p), free(p)), toRaw: (p) => clamp01((free(p) - 0.05) / 2) },
  fixed: { mode: 'line', radius: one, reach: one },
  wire: { mode: 'line', wire: true, radius: one, reach: one },
  'pencil-soft': {
    mode: 'pencil', grain: 'soft', scale: 0.9, radius: (p, t) => 0.5 + 0.55 * press(p) + 5 * shade(t), reach: (p, t) => 0.5 + 0.55 * press(p) + 5 * shade(t),
    level: (p, t, v) => clamp01(0.1 + 0.52 * press(p) - 0.14 * fast(v) - 0.34 * shade(t)),
  },
  'pencil-hard': {
    mode: 'pencil', grain: 'hard', scale: 0.6, radius: (p, t) => 0.6 + 0.4 * press(p) + 2.6 * shade(t), reach: (p, t) => 0.6 + 0.4 * press(p) + 2.6 * shade(t),
    level: (p, t, v) => clamp01(0.06 + 0.5 * press(p) - 0.14 * fast(v) - 0.28 * shade(t)),
  },
  marker: { mode: 'nib', radius: (p) => 0.86 + 0.14 * press(p), reach: (p) => 1.03 * (0.86 + 0.14 * press(p)), angle: (t, a) => (t > 0.08 ? a + Math.PI / 2 : NIB) },
  airbrush: { mode: 'soft', radius: (p) => 0.7 + 0.35 * press(p), reach: (p) => 0.7 + 0.35 * press(p), flow: (r) => Math.min(1, 0.8 * Math.max(0.1, (r - 0.7) / 0.35) ** 1.6) },
  watercolor: { mode: 'water', composite: 'multiply', radius: (p) => 0.6 + 0.42 * press(p), reach: (p) => 0.6 + 0.42 * press(p) },
  fill: { mode: 'area', solid: true, radius: one, reach: one },
  dotted: { mode: 'dots', radius: one, reach: one },
  // Solo para reproducir dibujos anteriores. No se ofrecen como pinceles.
  'mask-hard': { mode: 'line', composite: 'destination-out', radius: one, reach: one },
  'mask-soft': { mode: 'soft', composite: 'destination-out', radius: one, reach: one },
};
// Primera versión: los trazos guardados sin ink: 2 se siguen dibujando exactamente igual.
const FIRST = {
  pen: { ...SPECS.pen, radius: (p, t, v) => 1.15 - 0.8 * fast(v), reach: () => 1.15 },
  fountain: { ...SPECS.fountain, radius: (p, t, v, dir) => (0.4 + 0.85 * fast(v)) * nib(dir, 0.78, 0.22), reach: () => 1.25 },
  dynamic: { mode: 'strip', radius: (p) => 0.08 + 1.25 * p, reach: (p) => 0.08 + 1.25 * p },
  'pencil-soft': {
    ...SPECS['pencil-soft'], radius: (p, t) => 0.55 + 0.75 * p + 3 * t * t, reach: (p, t) => 0.55 + 0.75 * p + 3 * t * t,
    level: (p, t, v) => clamp01(0.12 + 1.05 * p - 0.22 * fast(v) - 0.35 * t),
  },
  'pencil-hard': {
    ...SPECS['pencil-hard'], radius: (p, t) => 0.6 + 0.4 * p + 1.6 * t * t, reach: (p, t) => 0.6 + 0.4 * p + 1.6 * t * t,
    level: (p, t, v) => clamp01(0.1 + 0.95 * p - 0.2 * fast(v) - 0.25 * t),
  },
  marker: { ...SPECS.marker, radius: one, reach: () => 1.03 },
  airbrush: { mode: 'soft', radius: (p) => 0.75 + 0.5 * p, reach: (p) => 0.75 + 0.5 * p },
  watercolor: { ...SPECS.watercolor, radius: (p) => 0.7 + 0.6 * p, reach: (p) => 0.7 + 0.6 * p },
};
export const LAW = 2;
export const lawOf = (item) => (item.ink === LAW ? LAW : 1);
export const specOf = (id, law = LAW) => (law === 1 && FIRST[id]) || (SPECS[id] ?? (law === 1 ? FIRST.pen : SPECS.pen));
export const specFor = (item) => specOf(item.brush, lawOf(item));
export const isMask = (id) => !!id?.startsWith('mask');

const INK = ['pen', 'Pluma'];
const brush = (id, name, [family, familyName], [size, opacity, smoothing], presets, description, icon) =>
  ({ id, name, family, familyName, icon: `brush-${id}`, defaults: { size, opacity, smoothing }, presets, description, markup: icon });

export const BRUSHES = [
  brush('pen', 'Pluma', INK, [3, 1, 0.25], [1.5, 3, 5, 9], 'Engorda al apretar y se afina al ir rápido',
    '<path d="M4 16.5C7 8 10.5 8 11 12.5s3.5 4 9-5" stroke-width="2.4"/>'),
  brush('fountain', 'Pluma fuente', INK, [4, 1, 0.25], [2, 4, 7, 12], 'Punta inclinada que se abre al apretar',
    '<path d="M12 3.5l4.5 8.5-3.3 6.5h-2.4L7.5 12z"/><path d="M12 4.5v6"/><circle cx="12" cy="12" r="1.3"/><path d="M8 21h8"/>'),
  brush('dynamic', 'Pluma dinámica', INK, [5, 1, 0.25], [3, 5, 10, 20], 'El ancho sigue la presión',
    '<path d="M3.5 16.5C8 15.5 8 7 12.5 7s3.5 6 8 9c-5 .5-6-4-8-4s-4 5-9 4.5z" fill="currentColor" stroke-width="1"/>'),
  brush('fixed', 'Ancho fijo', INK, [2, 1, 0.25], [1, 2, 4, 8], 'Siempre el mismo ancho',
    '<path d="M4 17L20 7"/><circle cx="4.5" cy="16.7" r="1.8" fill="currentColor"/><circle cx="19.5" cy="7.3" r="1.8" fill="currentColor"/>'),
  brush('wire', 'Alambre', INK, [1, 1, 0.25], [1, 1.5, 2, 3], 'Igual de fino con cualquier zoom',
    '<path d="M3.5 15c3-9 6-9 6-3s3 6 5 0 4-6 6-2" stroke-width="1"/>'),
  brush('pencil-soft', 'Lápiz blando', ['pencil', 'Lápiz'], [4, 0.9, 0.2], [3, 5, 10, 24], 'Grafito ancho con grano; inclínalo para sombrear',
    '<path d="M5 19l1-4.5L15.5 5l3.5 3.5L9.5 18z"/><path d="M6 14.5l3.5 3.5M13.3 7.2l3.5 3.5"/><path d="M5 19l1.8-.4-1.4-1.4z" fill="currentColor"/>'),
  brush('pencil-hard', 'Lápiz duro', ['pencil', 'Lápiz'], [2, 0.85, 0.2], [1, 2, 3, 6], 'Mina fina y clara para bocetar',
    '<path d="M4.5 19.5L8 13l8.5-8.5 3 3L11 16z"/><path d="M8 13l3 3M14 7l3 3"/>'),
  brush('marker', 'Rotulador', ['marker', 'Rotulador'], [26, 0.7, 0.3], [12, 26, 48, 90], 'Punta biselada y color plano',
    '<path d="M9 11V5.5L15 3.5V11M7.5 11h9v9.5h-9zM7.5 15h9"/>'),
  brush('airbrush', 'Aerógrafo', ['airbrush', 'Aerógrafo'], [60, 0.5, 0.3], [30, 60, 120, 240], 'Bordes difuminados',
    '<rect x="8.5" y="10" width="7" height="10.5" rx="2"/><path d="M10 10V7.5h4V10"/><path d="M17.5 5.5h.1M20 3.5h.1M20 7.5h.1M17.5 8.5h.1" stroke-width="2"/>'),
  brush('watercolor', 'Acuarela', ['watercolor', 'Acuarela'], [40, 0.5, 0.3], [20, 40, 80, 160], 'Aguada con borde mojado que se mezcla',
    '<path d="M12 3.5c3.5 4.5 5.8 7.3 5.8 10.7a5.8 5.8 0 01-11.6 0C6.2 10.8 8.5 8 12 3.5z"/><path d="M9.2 14.5a2.9 2.9 0 002.8 2.9"/>'),
  brush('fill', 'Relleno', ['fill', 'Relleno'], [2, 0.8, 0.2], [1, 2, 4, 8], 'Rellena la zona que rodea el trazo',
    '<path d="M5 14C2.5 7 9 3.5 14 5s8 6.5 5 11-11.5 4-14-2z" fill="currentColor" fill-opacity=".45"/>'),
  brush('dotted', 'Línea de puntos', INK, [3, 1, 0.25], [2, 3, 5, 9], 'Puntos a distancia regular',
    '<path d="M4 17h.1M7.8 13.5h.1M11.7 11.5h.1M15.7 10.2h.1M19.5 7.5h.1" stroke-width="3"/>'),
];
