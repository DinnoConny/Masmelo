// Papel: fondos de fábrica y texturas generadas. La textura es un relieve translúcido en
// mosaico, así que sirve sobre cualquier color de fondo.

export const BACKGROUNDS = [
  { id: 'white', name: 'Blanco', background: '#ffffff', paper: 'plain' },
  { id: 'cream', name: 'Crema', background: '#fbf3e1', paper: 'plain' },
  { id: 'kraft', name: 'Kraft', background: '#c7a67e', paper: 'kraft' },
  { id: 'gray', name: 'Gris', background: '#d5d4d1', paper: 'plain' },
  { id: 'soft-black', name: 'Negro suave', background: '#262524', paper: 'plain' },
  { id: 'blueprint', name: 'Blueprint', background: '#1f4f7d', paper: 'blueprint' },
  { id: 'darkprint', name: 'Darkprint', background: '#1b2530', paper: 'blueprint' },
  { id: 'textured', name: 'Papel texturizado', background: '#f6f2e9', paper: 'paper' },
  { id: 'watercolor', name: 'Acuarela', background: '#faf8f2', paper: 'watercolor' },
  { id: 'transparent', name: 'Transparente', background: 'transparent', paper: 'plain' },
];
export const TEXTURES = [['plain', 'Lisa'], ['paper', 'Papel'], ['watercolor', 'Acuarela'], ['kraft', 'Kraft'], ['blueprint', 'Plano']];

const SIZE = 512;
// octaves: [celdas por lado, peso]; relief: fuerza del sombreado; blotch: manchas suaves; fibers: cantidad.
const RECIPES = {
  paper: { octaves: [[64, 0.5], [128, 0.8], [256, 0.9]], relief: 0.11, blotch: 0.012, fibers: 90, fiber: 0.05 },
  watercolor: { octaves: [[18, 0.5], [36, 1], [72, 0.7], [180, 0.35]], relief: 0.15, blotch: 0.012, fibers: 0, fiber: 0 },
  kraft: { octaves: [[40, 0.3], [128, 0.8], [256, 1]], relief: 0.12, blotch: 0.05, fibers: 420, fiber: 0.16 },
  blueprint: { octaves: [[128, 0.5], [256, 0.7]], relief: 0.09, blotch: 0.07, fibers: 50, fiber: 0.05 },
};

/** Azar repetible a partir de una semilla (xorshift). */
export function random(seed) {
  let a = (seed | 0) || 1;
  return () => { a ^= a << 13; a ^= a >>> 17; a ^= a << 5; return (a >>> 0) / 4294967296; };
}
/** Ruido de valor que casa por los bordes: size × size con cells celdas por lado, −1..1. */
export function tileNoise(size, cells, rnd) {
  const grid = Float32Array.from({ length: cells * cells }, () => rnd() * 2 - 1), out = new Float32Array(size * size);
  const ix = new Int32Array(size), fx = new Float32Array(size);
  for (let i = 0; i < size; i++) { const p = (i * cells) / size, f = p - Math.floor(p); ix[i] = Math.floor(p); fx[i] = f * f * (3 - 2 * f); }
  for (let y = 0, o = 0; y < size; y++) {
    const r0 = ix[y] * cells, r1 = ((ix[y] + 1) % cells) * cells, v = fx[y];
    for (let x = 0; x < size; x++, o++) {
      const c0 = ix[x], c1 = (c0 + 1) % cells, u = fx[x];
      const a = grid[r0 + c0] * (1 - u) + grid[r0 + c1] * u, b = grid[r1 + c0] * (1 - u) + grid[r1 + c1] * u;
      out[o] = a * (1 - v) + b * v;
    }
  }
  return out;
}

const tiles = new Map();
/** Mosaico de una textura, o null si es lisa. */
export function tile(name) {
  const recipe = RECIPES[name];
  if (!recipe) return null;
  if (tiles.has(name)) return tiles.get(name);
  const rnd = random(name.length * 7919 + name.charCodeAt(0)), n = SIZE;
  const height = new Float32Array(n * n);
  for (const [cells, weight] of recipe.octaves) { const o = tileNoise(n, cells, rnd); for (let i = 0; i < o.length; i++) height[i] += o[i] * weight; }
  const spots = tileNoise(n, 7, rnd), spots2 = tileNoise(n, 17, rnd);
  const c = document.createElement('canvas'); c.width = c.height = n;
  const ctx = c.getContext('2d'), img = ctx.createImageData(n, n);
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    // Luz desde arriba a la izquierda sobre el relieve.
    const right = height[y * n + ((x + 1) % n)], down = height[((y + 1) % n) * n + x];
    const v = (right - height[i] + down - height[i]) * 0.5 * recipe.relief * 1.6 + (spots[i] + spots2[i] * 0.6) * recipe.blotch;
    const o = i * 4, light = v > 0 ? 255 : 0;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = light;
    img.data[o + 3] = Math.min(70, Math.abs(v) * 255);
  }
  ctx.putImageData(img, 0, 0);
  ctx.lineCap = 'round';
  for (let k = 0; k < recipe.fibers; k++) {
    const x = rnd() * n, y = rnd() * n, a = rnd() * 7, len = 6 + rnd() * 22, bend = (rnd() - 0.5) * 10;
    ctx.strokeStyle = `rgba(${rnd() < 0.55 ? '40,25,10' : '255,250,240'},${(recipe.fiber * (0.4 + rnd())).toFixed(3)})`;
    ctx.lineWidth = 0.5 + rnd() * 0.7;
    for (const ox of [0, -n, n]) for (const oy of [0, -n, n]) {
      const px = x + ox, py = y + oy;
      if (px < -40 || px > n + 40 || py < -40 || py > n + 40) continue;
      const cos = Math.cos(a), sin = Math.sin(a);
      ctx.beginPath(); ctx.moveTo(px, py);
      ctx.quadraticCurveTo(px + (cos * len) / 2 - sin * bend, py + (sin * len) / 2 + cos * bend, px + cos * len, py + sin * len);
      ctx.stroke();
    }
  }
  tiles.set(name, c);
  return c;
}

/** Unidades del mundo por píxel del mosaico: el grano sigue al dibujo sin crecer ni desaparecer. */
export const grainStep = (zoom) => 2 ** -Math.round(Math.log2(zoom));

/** Pinta la textura sobre region (mundo); ctx ya está en coordenadas del mundo. */
export function paintPaper(ctx, name, region, zoom) {
  const t = tile(name);
  if (!t) return;
  const k = grainStep(zoom);
  ctx.scale(k, k);
  ctx.fillStyle = ctx.createPattern(t, 'repeat');
  ctx.fillRect(region.x / k, region.y / k, region.w / k, region.h / k);
}

/** Muestra de un fondo para los botones. */
export function swatch(background, paper, w = 64, h = 44) {
  const c = document.createElement('canvas'); c.width = w * 2; c.height = h * 2;
  const ctx = c.getContext('2d');
  if (background === 'transparent') {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = '#dcdad6';
    for (let y = 0; y < c.height; y += 16) for (let x = ((y / 16) % 2) * 16; x < c.width; x += 32) ctx.fillRect(x, y, 16, 16);
  } else { ctx.fillStyle = background; ctx.fillRect(0, 0, c.width, c.height); }
  paintPaper(ctx, paper, { x: 0, y: 0, w: c.width, h: c.height }, 1);
  return c;
}
