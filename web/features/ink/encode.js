// Evento de entrada → valores guardados del punto. Nunca sale un valor imposible: si falta uno, vale el último bueno.

import { clamp } from '../../core/util.js';

const good = (v, last) => (Number.isFinite(v) ? v : last);

/** respond(p): respuesta a la presión de Ajustes · tilt: usar la inclinación. */
export function createEncoder({ t0, digits, respond, tilt: useTilt }) {
  let last = { x: 0, y: 0, pressure: 0.5, tilt: 0, turn: 0, ms: 0 };
  const fix = (v, d) => +v.toFixed(d);
  /** real: false para un punto adelantado, que no cuenta como último bueno. */
  return function encode(ev, real = true) {
    const pen = ev.pointerType === 'pen', lean = pen && useTilt;
    const now = {
      x: good(ev.x, last.x), y: good(ev.y, last.y), ms: Math.max(0, Math.round(good(ev.time - t0, last.ms))),
      pressure: ev.pressure > 0 && Number.isFinite(ev.pressure) ? Math.min(1, ev.pressure) : last.pressure,
      tilt: lean ? clamp(good(ev.tilt, last.tilt), 0, 1) : 0,
      turn: lean ? good(ev.twist ? (ev.twist * Math.PI) / 180 - Math.PI / 2 : ev.azimuth, last.turn) : 0,
    };
    if (real) last = now;
    return [
      fix(now.x, digits), fix(now.y, digits), pen ? fix(clamp(good(respond(now.pressure), now.pressure), 0, 1), 3) : 0.5,
      fix(now.tilt, 3), fix(now.turn, 2), now.ms,
    ];
  };
}
