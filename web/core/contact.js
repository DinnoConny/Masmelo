// Cálculos del contacto del lápiz, sin DOM ni estado propio. Los usa core/input.js.
// Firefox en Android puede decir que el lápiz es un dedo ('touch'), todo el contacto o a mitad de un trazo,
// cambiarle el id y mandar presión o inclinación vacías. Aquí se decide qué valores sirven y qué contacto es cuál.

import { clamp } from './util.js';

export const HOLD = 90;       // ms que un trazo interrumpido espera a que el contacto siga
const REOPEN = 25;            // ms tras soltar: levantar y volver a apoyar de verdad tarda más
export const SLIM = 12;       // px: huella de una punta, mientras no se sepa cómo son los dedos en este equipo
const HAIR = 4;               // px: o es una punta o el equipo no mide las huellas
const RIGHT = Math.PI / 2, TURN = 2 * Math.PI;

const real = Number.isFinite;
export const sizeOf = (e) => Math.max(real(e.width) ? e.width : 0, real(e.height) ? e.height : 0);

/**
 * { tilt 0..1, azimuth rad }, con null en lo que el evento no diga bien. Sin ángulos válidos salen de tiltX y tiltY,
 * como dice la norma. Con el lápiz vertical el rumbo no existe.
 */
export function lean(e) {
  const tan = (deg) => Math.tan((clamp(real(deg) ? deg : 0, -89, 89) * Math.PI) / 180), tx = tan(e.tiltX), ty = tan(e.tiltY);
  const tilts = real(e.tiltX) || real(e.tiltY);
  // Algunos navegadores dejan la altitud en el valor inicial incluso con ejes válidos.
  const axes = !!(tx || ty) && (!real(e.altitudeAngle) || e.altitudeAngle <= 0 || e.altitudeAngle >= RIGHT - 1e-6);
  return {
    tilt: !axes && real(e.altitudeAngle) && e.altitudeAngle > 0 ? clamp(1 - e.altitudeAngle / RIGHT, 0, 1) : tilts ? Math.atan(Math.hypot(tx, ty)) / RIGHT : null,
    azimuth: !axes && real(e.azimuthAngle) ? e.azimuthAngle : tx || ty ? (Math.atan2(ty, tx) + TURN) % TURN : null,
  };
}
/** Presión medida, o null. Sin sensor, los contactos táctiles dicen siempre 0, 0,5 o 1. */
export function pressureOf(e) {
  const p = e.pressure;
  if (!real(p) || p <= 0) return null;
  if (e.pointerType === 'pen') return Math.min(p, 1);
  return e.pointerType === 'touch' && p < 1 && p !== 0.5 ? p : null;
}
/** Un dedo no informa inclinación. */
export const tilted = (e) => (lean(e).tilt ?? 0) > 0.01;
export const isPen = (e) => e.pointerType === 'pen' || (e.pointerType === 'touch' && tilted(e));
// Tolerancia de botones y muestras. Nunca filtra los puntos de un trazo.
export const PEN_SLOP = 20;

// Solo el vuelo real confirma una punta ancha. Un toque anterior no basta.
export const landsAtTip = (e, age, distance) =>
  e.pointerType === 'touch' && age >= 0 && age < 100 && distance <= 24 && sizeOf(e) <= 20;

/** Huella más ancha que aún puede ser la punta. profile: { size, force } de los dedos de este equipo, o null. */
export const narrowest = (profile) => (profile?.size > HAIR ? Math.min(15, profile.size * 0.3) : SLIM);
/**
 * ¿Un contacto 'touch' es el lápiz? 'pen': hay una prueba · 'narrow': huella fina y nada más · 'no': un dedo.
 * near: el lápiz estaba ahí hace nada. others: huellas de los dedos activos; resting: las de la palma ya apartada.
 */
export function penClue(e, { near = false, profile = null, others = [], resting = [] } = {}) {
  if (tilted(e)) return 'pen';
  const size = sizeOf(e), beside = (list) => list.length > 0 && size <= HAIR && list.every((s) => s > SLIM);      // la palma y la punta
  if (others.length) return beside(others) ? 'pen' : 'no';
  if (size > narrowest(profile)) return 'no';
  return near || beside(resting) || (profile && !profile.force && pressureOf(e) != null) ? 'pen' : 'narrow';
}
/** Aprende cómo son los dedos con los dos de un pellizco: [{ size, force }, …]. */
export function learnFingers(profile, pair) {
  const sizes = pair.map((t) => t.size), size = Math.min(...sizes), force = pair.some((t) => t.force);
  if (size <= HAIR && Math.max(...sizes) > SLIM) return profile;                               // uno era la punta
  return { size: +(profile ? profile.size + (size - profile.size) * 0.3 : size).toFixed(1), force: force || !!profile?.force };
}
/** ¿Puede ser (sx, sy) la continuación de este trazo? speed: px/ms, null si aún no se ha movido. */
export function reaches({ last, speed, up, limbo }, sx, sy, time) {
  const gap = Math.max(0, time - last.time), d = Math.hypot(sx - last.sx, sy - last.sy);
  const pace = speed == null ? 8 : Math.max(0.5, speed * 2);
  if (up) return time - up.time <= REOPEN && d <= 16 + pace * gap;
  return gap <= HOLD ? d <= 24 + pace * gap : !limbo && d <= 16;
}
/** Velocidad (px/ms) con la que se soltó: solo cuenta el último tramo. samples: [[x, y, ms], …] */
export function releaseSpeed(samples, time) {
  const recent = samples.filter((s) => time - s[2] <= 80), a = recent[0], b = recent.at(-1);
  if (!a || b[2] - a[2] < 8 || time - b[2] > 50) return { vx: 0, vy: 0 };
  return { vx: (b[0] - a[0]) / (b[2] - a[2]), vy: (b[1] - a[1]) / (b[2] - a[2]) };
}
/** Sigue a un valor ruidoso: los cambios menores que scale entran poco a poco; los grandes, enteros. */
export const ease = (from, to, scale) => from + (to - from) * Math.min(1, 0.35 + Math.abs(to - from) / scale);
