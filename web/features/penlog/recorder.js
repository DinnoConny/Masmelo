// Anota los eventos de lápiz y dedos tal como los manda el navegador, sin interpretarlos.

export const MAX_ROWS = 12000;
const POINTER = { pointerdown: 'pd', pointermove: 'pm', pointerrawupdate: 'pr', pointerup: 'pu', pointercancel: 'pc', gotpointercapture: 'pg', lostpointercapture: 'pl', pointerout: 'po' };
const TOUCH = { touchstart: 'ts', touchmove: 'tm', touchend: 'te', touchcancel: 'tc' };
const OTHER = ['contextmenu', 'selectstart', 'dragstart'];
export const FIELDS = {
  pointer: ['ev', 't', 'id', 'type', 'primary', 'button', 'buttons', 'pressure', 'tiltX', 'tiltY', 'altitude', 'azimuth', 'width', 'height', 'x', 'y', 'coalesced', 'onPad'],
  touch: ['ev', 't', 'id', 'x', 'y', 'force', 'radiusX', 'radiusY', 'rotation', 'touches', 'onPad'],
};

/** Número corto; lo que no es un número finito se guarda con su nombre ('undefined', 'NaN', 'null'). */
export const num = (v, digits = 3) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(digits) : String(v));

export function pointerRow(e, onPad) {
  let many = -1;
  try { if (e.getCoalescedEvents) many = e.getCoalescedEvents().length; } catch { many = -2; }
  return [POINTER[e.type], num(e.timeStamp, 1), e.pointerId, e.pointerType, +e.isPrimary, e.button, e.buttons, num(e.pressure), num(e.tiltX, 1), num(e.tiltY, 1),
    num(e.altitudeAngle), num(e.azimuthAngle), num(e.width, 1), num(e.height, 1), num(e.clientX, 1), num(e.clientY, 1), many, +onPad];
}
export const touchRows = (e, onPad) => [...e.changedTouches].map((t) => [TOUCH[e.type], num(e.timeStamp, 1), t.identifier, num(t.clientX, 1), num(t.clientY, 1),
  num(t.force), num(t.radiusX, 1), num(t.radiusY, 1), num(t.rotationAngle, 1), e.touches.length, +onPad]);

/** Escucha en window, en captura, antes que nadie. inPad(target) dice si el evento cayó en la hoja. */
export function createRecorder(inPad, max = MAX_ROWS) {
  const rows = [];
  let dropped = 0;
  const add = (row) => { if (rows.length < max) rows.push(row); else dropped++; };
  const on = (e) => {
    const pad = inPad(e.target);
    if (POINTER[e.type]) add(pointerRow(e, pad)); else if (TOUCH[e.type]) for (const r of touchRows(e, pad)) add(r); else add([e.type, num(e.timeStamp, 1)]);
  };
  const types = [...Object.keys(POINTER), ...Object.keys(TOUCH), ...OTHER], opts = { capture: true, passive: true };
  return {
    rows,
    get dropped() { return dropped; },
    mark: (text) => add(['mark', num(performance.now(), 1), text]),
    start() { for (const t of types) window.addEventListener(t, on, opts); },
    stop() { for (const t of types) window.removeEventListener(t, on, opts); },
  };
}
