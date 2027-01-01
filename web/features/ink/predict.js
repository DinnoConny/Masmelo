// Adelanto propio: Firefox no predice. Alarga la punta unos 14 ms siguiendo el rumbo y la curva del lápiz.
// Solo es para la vista. Se apaga al frenar, al girar fuerte y cuando no hay tiempos fiables.

const LEAD = 14;            // ms: cerca de un cuadro
const SPAN = 12;            // ms mínimos para medir una velocidad
const KEEP = 90;
const MAX = 20;             // px
const SHARP = 0.7;          // rad entre una medida y la siguiente
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** push(ev) por cada punto real; ahead() → eventos adelantados (ninguno o uno). */
export function createPredictor(unit) {
  const seen = [];
  /** Índice del punto al menos SPAN ms antes de i. */
  const before = (i) => { let j = i - 1; while (j >= 0 && seen[i].time - seen[j].time < SPAN) j--; return j; };
  return {
    push(ev) { seen.push(ev); while (seen.length > 2 && (ev.time - seen[0].time > KEEP || seen.length > 48)) seen.shift(); },
    ahead() {
      const i = seen.length - 1, j = i > 0 ? before(i) : -1, k = j > 0 ? before(j) : -1;
      if (k < 0) return [];
      const [c, b, a] = [seen[i], seen[j], seen[k]], t1 = c.time - b.time, t2 = b.time - a.time;
      const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y, s1 = Math.hypot(vx, vy) / unit / t1, s2 = Math.hypot(ux, uy) / unit / t2;
      if (!(s1 > 0.12) || !(s2 > 0)) return [];
      const turn = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      const gain = clamp((s1 / s2 - 0.6) / 0.3, 0, 1) * clamp(1.5 * (1 - Math.abs(turn) / SHARP), 0, 1);
      const length = Math.min(s1 * LEAD * gain, MAX) * unit;
      if (length < 0.5 * unit) return [];
      const dir = Math.atan2(vy, vx) + clamp((turn * (t1 + LEAD)) / (t1 + t2), -0.5, 0.5);
      return [{ ...c, x: c.x + Math.cos(dir) * length, y: c.y + Math.sin(dir) * length, time: c.time + LEAD }];
    },
  };
}
