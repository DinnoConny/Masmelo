// Datos de trazado SVG → segmentos absolutos ['M', x, y] ['L', x, y] ['C', x1, y1, x2, y2, x, y] ['Z'].

import { applyMatrix } from '../../core/geom.js';

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function tokens(d) {
  const out = [];
  let i = 0, cmd = '';
  const number = /[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iy, flag = /[\s,]*([01])/y, command = /[\s,]*([MLHVCSQTAZ])/iy;
  const read = (re) => { re.lastIndex = i; const m = re.exec(d); if (m) i = re.lastIndex; return m?.[1]; };
  while (i < d.length) {
    const c = read(command);
    if (c) cmd = c;
    else if (!/\S/.test(d.slice(i))) break;
    else if (!cmd || cmd === 'Z' || cmd === 'z') throw new Error('Trazado SVG no válido');
    const key = cmd.toUpperCase(), args = [];
    for (let k = 0; k < ARGS[key]; k++) {
      const v = read(key === 'A' && (k === 3 || k === 4) ? flag : number);
      if (v === undefined) throw new Error('Trazado SVG no válido');
      args.push(Number(v));
    }
    out.push([cmd, args]);
    if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l';
  }
  return out;
}

/** Arco SVG → curvas cúbicas (apéndice F.6 de SVG). */
function arc(x0, y0, rx, ry, deg, large, sweep, x, y) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [['L', x, y]];
  if (x0 === x && y0 === y) return [];
  const phi = (deg * Math.PI) / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2, px = c * dx + s * dy, py = -s * dx + c * dy;
  const grow = Math.sqrt((px / rx) ** 2 + (py / ry) ** 2);
  if (grow > 1) { rx *= grow; ry *= grow; }
  const den = rx * rx * py * py + ry * ry * px * px;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
  const qx = (k * rx * py) / ry, qy = (-k * ry * px) / rx;
  const cx = c * qx - s * qy + (x0 + x) / 2, cy = s * qx + c * qy + (y0 + y) / 2;
  const a0 = Math.atan2((py - qy) / ry, (px - qx) / rx);
  let da = Math.atan2((-py - qy) / ry, (-px - qx) / rx) - a0;
  if (sweep && da < 0) da += 2 * Math.PI; else if (!sweep && da > 0) da -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(da) / (Math.PI / 2) - 1e-9)), t = (4 / 3) * Math.tan(da / n / 4);
  const at = (u, v) => [cx + c * rx * u - s * ry * v, cy + s * rx * u + c * ry * v];
  return Array.from({ length: n }, (_, i) => {
    const a = a0 + (da * i) / n, b = a + da / n, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    return ['C', ...at(ca - t * sa, sa + t * ca), ...at(cb + t * sb, sb - t * cb), ...(i === n - 1 ? [x, y] : at(cb, sb))];
  });
}

export function parsePath(d) {
  const out = [];
  let x = 0, y = 0, sx = 0, sy = 0, last = '', qx = 0, qy = 0;
  const cubic = (x1, y1, x2, y2, ex, ey) => { out.push(['C', x1, y1, x2, y2, ex, ey]); qx = x2; qy = y2; x = ex; y = ey; };
  const quad = (cx, cy, ex, ey) => {
    out.push(['C', x + (2 / 3) * (cx - x), y + (2 / 3) * (cy - y), ex + (2 / 3) * (cx - ex), ey + (2 / 3) * (cy - ey), ex, ey]);
    qx = cx; qy = cy; x = ex; y = ey;
  };
  for (const [cmd, raw] of tokens(d)) {
    const key = cmd.toUpperCase(), rel = cmd !== key;
    const a = raw.map((v, i) => {
      if (!rel) return v;
      if (key === 'H') return v + x;
      if (key === 'V') return v + y;
      if (key === 'A') return i === 5 ? v + x : i === 6 ? v + y : v;
      return v + (i % 2 ? y : x);
    });
    if (key === 'M') { [x, y] = a; sx = x; sy = y; out.push(['M', x, y]); }
    else if (key === 'L') { [x, y] = a; out.push(['L', x, y]); }
    else if (key === 'H') { [x] = a; out.push(['L', x, y]); }
    else if (key === 'V') { [y] = a; out.push(['L', x, y]); }
    else if (key === 'C') cubic(...a);
    else if (key === 'S') cubic(...('CS'.includes(last || '-') ? [2 * x - qx, 2 * y - qy] : [x, y]), ...a);
    else if (key === 'Q') quad(...a);
    else if (key === 'T') quad(...('QT'.includes(last || '-') ? [2 * x - qx, 2 * y - qy] : [x, y]), ...a);
    else if (key === 'A') { out.push(...arc(x, y, ...a)); x = a[5]; y = a[6]; }
    else { out.push(['Z']); x = sx; y = sy; }
    last = key;
  }
  return out;
}

export const transformPath = (segs, m) => segs.map(([c, ...v]) => {
  const out = [c];
  for (let i = 0; i < v.length; i += 2) out.push(...applyMatrix(m, v[i], v[i + 1]));
  return out;
});

const K = 0.5522847498;
export const ellipsePath = (cx, cy, rx, ry) => [
  ['M', cx + rx, cy], ['C', cx + rx, cy + K * ry, cx + K * rx, cy + ry, cx, cy + ry], ['C', cx - K * rx, cy + ry, cx - rx, cy + K * ry, cx - rx, cy],
  ['C', cx - rx, cy - K * ry, cx - K * rx, cy - ry, cx, cy - ry], ['C', cx + K * rx, cy - ry, cx + rx, cy - K * ry, cx + rx, cy], ['Z'],
];
export const rectPath = (x, y, w, h) => [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
export const polyPath = (list, close) => [...list.map(([x, y], i) => [i ? 'L' : 'M', x, y]), ...(close ? [['Z']] : [])];
