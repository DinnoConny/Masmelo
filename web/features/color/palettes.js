// Paletas de 8 colores. Operaciones puras: cada una devuelve una lista nueva.

export const SIZE = 8;

const pal = (id, name, text) => ({ id, name, colors: text.split(' ').map((c) => `#${c}`) });
export const defaultPalettes = () => [
  pal('masmelo', 'Masmelo', 'fff6f1 fbe3dc f6cbc3 eeaea8 dd8d8c b96d72 84505a 4b333a'),
  pal('acuarela', 'Verdes de acuarela', 'eef3e2 d3dfbf adc59b 84a77d 5d8a6b 3f6d5a 2b4f47 1c3331'),
  pal('arena', 'Arena', 'fbf3e4 f0dfc2 e0c59c caa577 a98258 84613f 5d442f 372a20'),
  pal('tinta', 'Grises de tinta', 'f4f3f1 d8d7d5 b4b4b5 8d8f93 686b71 484b52 2e3037 1a1b20'),
  pal('tarde', 'Tarde', 'fde8c8 f9c98f f0a06c d97762 a95a67 74496b 47406a 27304f'),
  pal('agua', 'Agua', 'e9f5f4 c5e3e5 96cad4 64a9c0 3f85a6 2e6488 264768 1c2c44'),
];

const clean = (colors) => Array.from({ length: SIZE }, (_, i) => colors?.[i] ?? null);
export const add = (list, id, name, colors, at = list.length) => [...list.slice(0, at), { id, name, colors: clean(colors) }, ...list.slice(at)];
export const remove = (list, id) => list.filter((p) => p.id !== id);
export const rename = (list, id, name) => list.map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p));
export const setColor = (list, id, i, hex) => list.map((p) => (p.id === id ? { ...p, colors: p.colors.map((c, j) => (j === i ? hex : c)) } : p));

/** Lleva la paleta a la posición `to` de la lista. */
export function movePalette(list, id, to) {
  const item = list.find((p) => p.id === id);
  if (!item) return list;
  const rest = remove(list, id);
  return [...rest.slice(0, to), item, ...rest.slice(to)];
}
/** Arrastrar un color: dentro de la paleta se recoloca; hacia otra, se intercambian. */
export function moveColor(list, from, to) {
  const a = list.find((p) => p.id === from.id), b = list.find((p) => p.id === to.id);
  if (!a || !b || (a === b && from.i === to.i)) return list;
  if (a === b) {
    const colors = [...a.colors], [c] = colors.splice(from.i, 1);
    colors.splice(to.i, 0, c);
    return list.map((p) => (p === a ? { ...a, colors } : p));
  }
  return setColor(setColor(list, a.id, from.i, b.colors[to.i]), b.id, to.i, a.colors[from.i]);
}

/** Recientes: el último primero, sin repetir. */
export const pushRecent = (list, hex, max = 16) => [hex, ...list.filter((c) => c !== hex)].slice(0, max);
