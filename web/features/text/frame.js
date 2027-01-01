// El relleno se adapta a las letras claras sin alterar el color de la tinta.
import { hexToRgb } from '../../core/util.js';

export const FRAMES = [
  { id: 'none', name: 'Sin marco' },
  { id: 'outline', name: 'Contorno' },
  { id: 'paper', name: 'Papel', light: '#fffefa', dark: '#282826' },
  { id: 'honey', name: 'Miel', light: '#fff0bb', dark: '#3c3016' },
  { id: 'mint', name: 'Menta', light: '#d9f3e7', dark: '#18382f' },
  { id: 'rose', name: 'Rosa', light: '#ffe1dc', dark: '#462526' },
];

export function frameOf(item, layout) {
  const frame = FRAMES.find((f) => f.id === item.frame);
  if (!frame || frame.id === 'none') return null;
  const [r, g, b] = hexToRgb(item.color).map((v) => (v / 255) ** 2.2);
  const dark = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22;
  const pad = item.size * 0.55;
  const box = { x: -pad, y: -pad, w: layout.w + 2 * pad, h: layout.h + 2 * pad };
  return { box, radius: pad * 0.8, thickness: item.size * 0.055, fill: dark ? frame.dark : frame.light };
}
