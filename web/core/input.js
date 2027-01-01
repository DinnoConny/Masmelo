// Entrada: lápiz, dedos, ratón y rueda. Decide si un contacto dibuja, mueve la cámara o es un gesto.
//
// Evento que reciben herramientas e interceptores:
// { x, y mundo · sx, sy pantalla · pressure 0..1 · tilt 0..1 · azimuth rad · twist grados · time ms ·
//   pointerType · shift, ctrl, alt · buttons · coalesced: [mismo tipo] · predicted: [mismo tipo] }
// Todos los números son finitos.
//
// El trazo del lápiz no depende de un solo aviso del navegador: si el puntero cambia de tipo o de id,
// se cancela o deja de mandar movimientos, el trazo espera HOLD ms y sigue con lo que llegue cerca de
// la punta (otro puntero o los TouchEvent). Lo dibujado no se descarta. Cálculos en contact.js.
//
// Un contacto 'touch' es el lápiz si hay una prueba (inclinación, la punta estaba ahí, es mucho más fino que la
// palma apoyada). Si solo es fino y un dedo hace lo automático, dibuja; con un segundo contacto pasa a ser un gesto.

import { clamp } from './util.js';
import { HOLD, SLIM, landsAtTip, sizeOf, narrowest, lean, pressureOf, tilted, isPen, penClue, learnFingers, reaches, releaseSpeed, ease } from './contact.js';

const SLOP = 7;             // px que puede temblar un toque
const TAP_MS = 320;
const DRAWN_MS = 350;       // trazo de dedo que ya no se cancela porque otro dedo roce la pantalla
const PALM_MS = 400;        // tras el lápiz, un contacto ancho o junto a otros es la palma
const TIP_NEAR = 90;        // px alrededor de la punta; crece con el tiempo que lleva sin verse
const TOUCH_MATCH = 14;     // px entre el puntero y su TouchEvent
const SILENT = 24;          // ms sin noticias del puntero para seguir con otro contacto
const SETTLE_MS = 150;      // lo que tarda un dedo al apoyarse en dejar su huella entera

export function createInput({ stage, view, tools, prefs, events, commands, motion }) {
  const touches = new Map();         // dedos vivos: id → ver finger()
  const interceptors = [];
  let stroke = null;                 // ver begin()
  let gesture = null;                // { max, start, moved, last }
  let penAt = -1e9, hoverAt = -Infinity;
  const penSeen = () => prefs.get('penSeen', false);
  let spacePan = false, pan = null, track = [];

  const tip = { sx: 0, sy: 0, time: -1e9 };                         // última noticia del lápiz, también en el aire
  const grip = { pressure: 0.5, usual: 0.5, tilt: 0, azimuth: 0 };  // últimos valores válidos
  const shadows = new Map();         // táctiles apartados mientras dibuja el lápiz: id → { size, near, wait }
  const live = new Map();            // contactos según los TouchEvent: id → { sx, sy, time, known }
  const pressed = new Set();         // punteros cuyo pointerdown sí llegó
  let downs = [];                    // últimos pointerdown

  const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const gap = (a, b) => Math.hypot(a.sx - b.sx, a.sy - b.sy);
  const num = (v, other = 0) => (Number.isFinite(v) ? v : other);
  /** pen: leer como lápiz aunque el tipo diga otra cosa. contact: apoyado, así que una presión vacía es un hueco. */
  function normal(e, { pen = e.pointerType === 'pen', contact = pen, deep = true, box = stage.getBoundingClientRect() } = {}) {
    const each = (list) => (list ?? []).filter((c) => Number.isFinite(c.clientX + c.clientY)).map((c) => normal(c, { pen, contact, deep: false, box }));
    const many = deep ? each(e.getCoalescedEvents?.()) : [];
    const sx = num(e.clientX - box.left, stroke?.last.sx), sy = num(e.clientY - box.top, stroke?.last.sy), [x, y] = view.toWorld(sx, sy);
    if (pen) {
      const p = pressureOf(e), l = e.pointerType === 'pen' || tilted(e) ? lean(e) : null;
      if (p != null) { grip.pressure = p; grip.usual += (p - grip.usual) * 0.03; }
      grip.tilt = l?.tilt ?? grip.tilt; grip.azimuth = l?.azimuth ?? grip.azimuth;
    }
    const out = {
      x, y, sx, sy, tilt: pen ? grip.tilt : 0, azimuth: pen ? grip.azimuth : 0,
      pressure: !pen ? 0.5 : contact ? grip.pressure : 0,
      twist: num(e.twist), time: num(e.timeStamp, performance.now()), pointerType: pen ? 'pen' : e.pointerType,
      shift: !!e.shiftKey, ctrl: !!(e.ctrlKey || e.metaKey), alt: !!e.altKey, buttons: e.buttons || 0,
    };
    if (deep) {
      if (many.length && gap(many.at(-1), out) > 1) many.push(out);
      out.coalesced = many.length ? many : [out];
      const kept = { ...grip };                         // lo previsto no cuenta como medido
      out.predicted = each(e.getPredictedEvents?.());
      Object.assign(grip, kept);
    }
    return out;
  }
  const noteTip = (sx, sy, time) => { tip.sx = sx; tip.sy = sy; tip.time = time; };
  const forgetTip = () => { penAt = tip.time = -1e9; };

  /** ¿Qué hace un dedo? 'draw' | 'pan' | 'none' | id de herramienta ('select', 'nudge', 'slice'…) */
  function fingerAction() {
    const a = prefs.get('fingerAction', 'auto');
    return a === 'auto' ? (penSeen() ? 'pan' : 'draw') : a;
  }

  // Solo lápiz: ids que ha usado; guess: se supone que es el lápiz por su huella; firm: llegó algún movimiento con
  // presión o botón; doubt: los que vinieron sin nada; limbo: espera de HOLD ms; up: pointerup en espera; lost: el
  // navegador dio el puntero por perdido; main: último aviso de tipo 'pen'; touchId, spare, viaTouch: TouchEvent de reserva.
  const newStroke = (e, target, ev, pen) => ({
    id: e.pointerId, target, start: ev, last: ev, moved: false, holdTimer: 0, speed: null,
    pen, ids: new Set([e.pointerId]), size: sizeOf(e), guess: false, firm: false, trusting: false, doubt: [], limbo: 0, up: null, lost: false, main: null, touchId: null, spare: [], viaTouch: false,
  });
  const capture = (id) => { try { stage.setPointerCapture(id); } catch { /* puntero sintético o ya suelto */ } };
  function begin(e, ev, toolId = null, pen = false) {
    // Interceptores primero: selección, guías, etiquetas. Devuelven un objeto con onMove/onUp/onCancel o null.
    let target = null;
    if (!toolId) for (const { fn } of interceptors) { target = fn(ev); if (target) break; }
    const intercepted = !!target;
    if (!target) {
      if (toolId && !tools.get(toolId)) return;         // falta su módulo: mejor nada que dibujar en vez de borrar
      if (toolId) tools.pushTemporary(toolId);
      target = tools.active;
    }
    if (!target) return;
    const mine = stroke = newStroke(e, target, ev, pen);
    capture(e.pointerId);
    if (!intercepted) target.onDown?.(ev);
    if (stroke !== mine) return;                        // la herramienta lo soltó al empezar
    const action = prefs.get('holdAction', 'select');
    if (!intercepted && !toolId && action !== 'none' && target.holdable !== false && target.id !== action && tools.get(action)) {
      stroke.holdTimer = setTimeout(() => {
        const s = mine;
        if (stroke !== s || s.moved || s.limbo) return;
        s.target.onCancel?.();
        tools.pushTemporary(action);
        s.target = tools.active;
        events.emit('input:hold', s.last);
        s.target.onDown?.({ ...s.last, held: true });
      }, prefs.get('holdMs', 480));
    }
  }
  function endStroke(method, ev) {
    if (!stroke) return;
    const s = stroke;
    stroke = null;
    clearTimeout(s.holdTimer); clearTimeout(s.limbo);
    if (s.pen) { penAt = Math.max(penAt, s.last.time); noteTip(s.last.sx, s.last.sy, penAt); }
    try { s.target[method]?.(ev); } catch (err) { console.error('[herramienta]', err); }
    tools.popTemporary();                               // aunque falle: la herramienta temporal no se queda puesta
  }
  /** Termina el trazo con lo que ya había: se perdió el aviso de soltar. */
  const finishLost = () => { if (stroke) endStroke('onUp', stroke.last); };

  function feed(ev) {
    const s = stroke, dt = ev.time - s.last.time;
    if (dt > 0) { const v = Math.min(12, gap(ev, s.last) / dt); s.speed = s.speed == null ? v : (s.speed + v) / 2; }
    if (!s.moved && gap(ev, s.start) > SLOP) { s.moved = true; clearTimeout(s.holdTimer); }
    s.last = ev;
    s.target.onMove?.(ev);
  }

  // ── Trazo del lápiz ──────────────────────────────────────────────────────
  const touching = (s) => s.touchId != null && live.has(s.touchId);
  const nearShadow = () => [...shadows.values()].some((t) => t.near);
  function feedAll(list) { const s = stroke; for (const ev of list) if (stroke === s && ev.time >= s.last.time) feed(ev); }

  /** Empieza un trazo de lápiz con un pointerdown, o con el primer aviso que llegue si ese se perdió. */
  function penDown(e, guess = false) {
    if (!guess && !penSeen()) prefs.set('penSeen', true);
    penAt = e.timeStamp;
    const [sx, sy] = local(e), at = { sx, sy };
    for (const [id, t] of touches) if (id !== e.pointerId) shadows.set(id, { size: t.size, near: t.size <= SLIM && gap(t, at) <= 30 && e.timeStamp - t.time < SETTLE_MS, wait: [] });
    touches.clear(); gesture = null; pan = null;                // la palma no cuenta
    if (stroke?.pen && !stroke.guess) settle(true); else endStroke('onCancel');      // lo supuesto por su huella no era el lápiz
    shadows.delete(e.pointerId);
    grip.pressure = grip.usual;
    const ev = normal(e, { pen: true });
    noteTip(sx, sy, e.timeStamp);
    begin(e, ev, e.buttons & 32 ? prefs.get('penEraser', 'slice') : e.buttons & 2 ? prefs.get('penButton', 'select') : null, true);
    if (!stroke) return;
    stroke.guess = guess;
    for (const [id, t] of live) if (e.timeStamp - t.time < 100 && gap(t, at) <= TOUCH_MATCH) { stroke.touchId = id; t.known = true; }
  }
  /** Deja el trazo abierto un momento, por si el contacto sigue con otro puntero. */
  function wait() {
    const s = stroke;
    s.limbo ||= setTimeout(() => { if (stroke === s) settle(); }, HOLD);
  }
  /** Nadie continuó el trazo: termina con lo que tiene. */
  function settle(now = false) {
    const s = stroke;
    clearTimeout(s.limbo); s.limbo = 0;
    // Movimientos sin presión ni botones desde el principio y sin aviso de soltar: este lápiz no los informa.
    if (!now && !s.up && !s.lost && !s.firm && s.doubt.length) { s.trusting = true; feedAll(s.doubt.splice(0)); return; }
    feedAll(s.spare.splice(0));
    if (stroke !== s) return;
    if (!s.up) {                                        // si el contacto vuelve a dar señales, será un trazo nuevo
      for (const id of s.ids) pressed.delete(id);
      if (touching(s)) live.get(s.touchId).known = false;
    }
    endStroke('onUp', s.up ?? s.last);
  }
  /** El contacto sigue, con este id. */
  function resume(id) {
    const s = stroke, doubt = s.doubt.splice(0);
    clearTimeout(s.limbo); s.limbo = 0; s.up = null;
    if (!s.lost) feedAll(doubt);
    s.lost = false;
    if (id !== s.id) { s.id = id; s.ids.add(id); shadows.delete(id); capture(id); }
  }
  function confirmPen(s) {
    s.guess = false;
    if (!penSeen()) prefs.set('penSeen', true);
  }
  function penMove(e) {
    const s = stroke;
    if (s.guess && isPen(e)) confirmPen(s);
    else if (s.guess && e.timeStamp - s.start.time < SETTLE_MS && sizeOf(e) > 2 * narrowest(prefs.get('fingerProfile', null))) return toFinger(e);
    if (e.pointerType === 'pen') s.main = { id: e.pointerId, time: e.timeStamp };
    else if (s.main && s.main.id !== e.pointerId && e.timeStamp - s.main.time < SILENT) return;       // el mismo contacto, contado dos veces
    if (s.viaTouch && e.timeStamp <= s.last.time) return;       // ya llegó por el TouchEvent
    const firm = e.pointerType === 'touch' || e.buttons > 0 || e.pressure > 0 || s.trusting || touching(s);
    if (s.up && !e.buttons && !(e.pressure > 0)) return settle();       // soltó y ahora pasa por encima
    if (!firm) {
      s.doubt.push(normal(e, { pen: true }));
      return wait();
    }
    resume(e.pointerId);
    if (stroke !== s) return;
    const ev = normal(e, { pen: true }), first = ev.coalesced[0].time;
    s.firm = true; s.viaTouch = false;
    feedAll(s.spare.splice(0).filter((p) => p.time > s.last.time + 4 && p.time < first - 4));
    if (stroke !== s) return;
    penAt = e.timeStamp;
    feed(ev);
  }
  /** La huella creció: era un dedo apoyándose. Deshace el trazo y hace lo que toque a un dedo. */
  function toFinger(e) {
    const { id, start, last } = stroke;
    endStroke('onCancel'); forgetTip();
    touches.set(id, { ...finger(start.sx, start.sy, start.time, sizeOf(e)), sx: last.sx, sy: last.sy });
    if (fingerAction() === 'pan') { pan = { id, sx: start.sx, sy: start.sy, x0: start.sx, y0: start.sy, start: start.time, touch: true }; track = []; onMove(e); }
  }
  /** ¿Es de este trazo un movimiento? Los de un contacto apartado se guardan por si el del trazo se calla. */
  function joins(e) {
    const s = stroke;
    if (s.ids.has(e.pointerId)) return true;
    const shade = shadows.get(e.pointerId);
    if (shade) {
      if (!shade.near) return false;
      const ev = normal(e, { pen: true });
      const list = shade.wait = [...shade.wait.filter((w) => w.time > s.last.time), ev];
      if (!(s.limbo || e.timeStamp - s.last.time > SILENT) || gap(ev, s.last) < 3) return false;
      resume(e.pointerId);
      if (stroke === s) { s.firm = true; penAt = e.timeStamp; feedAll(list); }
      return false;                                     // ya está puesto
    }
    if (e.pointerType === 'mouse' || touches.has(e.pointerId) || pressed.has(e.pointerId)) return false;
    if (e.pointerType === 'pen' && !(e.buttons > 0 || e.pressure > 0)) return false;
    return reaches(s, ...local(e), e.timeStamp);
  }
  /** Otro pointerdown con un trazo de lápiz abierto. Devuelve true si no hay que hacer nada más con él. */
  function rejoins(e) {
    const s = stroke, [sx, sy] = local(e), d = gap({ sx, sy }, s.last), fits = reaches(s, sx, sy, e.timeStamp);
    if (s.ids.has(e.pointerId) || isPen(e)) {
      if (!fits) { if (e.pointerType !== 'pen') settle(true); return false; }
    } else {
      if (e.pointerType === 'mouse') return true;
      const near = fits && (sizeOf(e) <= SLIM || d <= 24);
      if (s.limbo && !fits && sizeOf(e) <= SLIM) { settle(true); return false; }       // demasiado lejos: será otro trazo
      if (!(near && s.limbo)) {
        // Sin pruebas de que fuera el lápiz, dos contactos separados son un gesto. Una huella ancha junto a una punta es la palma.
        const palm = sizeOf(e) > SLIM && s.size <= 4, drawn = s.moved && e.timeStamp - s.start.time > DRAWN_MS;
        if (s.guess && !palm && !drawn && !(near && (s.moved || d <= 40))) {
          const first = { ...finger(s.start.sx, s.start.sy, s.start.time, s.size), sx: s.last.sx, sy: s.last.sy };
          endStroke('onCancel'); forgetTip();
          touches.set(s.id, first);
          return false;
        }
        shadows.set(e.pointerId, { size: sizeOf(e), near, wait: [] });
        return true;
      }
    }
    if (d < 0.5) resume(e.pointerId); else penMove(e);
    return true;
  }
  /** Soltar o cancelar con un trazo de lápiz abierto. */
  function penUp(e, cancelled) {
    const s = stroke;
    if (!s.ids.has(e.pointerId)) return;
    if (e.pointerId !== s.id) { if (!cancelled && !pressed.has(s.id)) wait(); return; }   // el id iba cambiando
    if (cancelled) { s.lost = true; wait(); return; }
    feedAll(s.doubt.splice(0));
    if (stroke !== s) return;
    s.up = normal(e, { pen: true, contact: false });
    if (touching(s) || nearShadow()) wait(); else settle();     // con TouchEvent, el touchend llega enseguida
  }
  /** ¿Estaba la punta aquí hace nada? */
  function atTip(e) {
    const ms = e.timeStamp - tip.time, [sx, sy] = local(e);
    return ms < PALM_MS && gap({ sx, sy }, tip) <= TIP_NEAR + Math.max(0, ms) / 2;
  }
  const copy = (e, over) => ({
    pointerId: e.pointerId, pointerType: e.pointerType, clientX: e.clientX, clientY: e.clientY, pressure: e.pressure, tiltX: e.tiltX, tiltY: e.tiltY,
    altitudeAngle: e.altitudeAngle, azimuthAngle: e.azimuthAngle, twist: e.twist, buttons: e.buttons, width: e.width, height: e.height, timeStamp: e.timeStamp, ...over,
  });
  /** Un movimiento delata que lo que parecía un dedo, o nada, es el lápiz. Devuelve true si ya lo ha tratado. */
  function startsLate(e) {
    const id = e.pointerId, known = touches.get(id), pen = e.pointerType === 'pen' ? e.buttons > 0 || e.pressure > 0 : e.pointerType === 'touch' && tilted(e);
    if (pen && stroke && !stroke.pen && stroke.id === id && known) {
      stroke.pen = true; confirmPen(stroke); touches.clear(); grip.pressure = grip.usual;
      return false;
    }
    if (stroke) return false;
    if (pen && known) {
      const r = stage.getBoundingClientRect();
      penDown(copy(e, { clientX: known.x0 + r.left, clientY: known.y0 + r.top, timeStamp: known.time }));
      if (stroke?.pen) penMove(e);
      return true;
    }
    // Sin pointerdown: el lápiz andaba por aquí y ahora toca.
    if (known || pressed.has(id) || !(pen ? e.timeStamp - tip.time < PALM_MS : e.pointerType === 'touch' && sizeOf(e) <= SLIM && atTip(e))) return false;
    penDown(e);
    return true;
  }

  // ── TouchEvent: reserva por si faltan los del puntero ────────────────────
  const fromTouch = (t, e, id = `touch-${t.identifier}`) => ({
    pointerId: id, pointerType: 'touch', clientX: t.clientX, clientY: t.clientY, pressure: t.force, altitudeAngle: t.altitudeAngle, azimuthAngle: t.azimuthAngle,
    width: 2 * (t.radiusX || 0), height: 2 * (t.radiusY || 0), buttons: 1, timeStamp: e.timeStamp,
  });
  function syncLive(e) {
    if (!e.touches) return;
    const now = new Set([...e.touches].map((t) => t.identifier));
    for (const id of live.keys()) if (!now.has(id)) live.delete(id);
  }
  function onTouchStart(e) {
    if (e.target.closest?.('[data-ui]')) return;
    e.preventDefault();
    syncLive(e);
    for (const t of e.changedTouches) {
      const [sx, sy] = local(t), close = (p) => gap(p, { sx, sy }) <= TOUCH_MATCH;
      const entry = { sx, sy, time: e.timeStamp, known: downs.some((d) => close(d) && e.timeStamp - d.time < 100) };
      live.set(t.identifier, entry);
      if (t.touchType === 'stylus' && !stroke?.pen) { const hit = [...touches].find(([, p]) => close(p)); if (hit) penDown(fromTouch(t, e, hit[0])); }
      if (stroke?.pen && !touching(stroke) && (close(stroke.start) || close(stroke.last))) { stroke.touchId = t.identifier; entry.known = true; }
    }
  }
  function onTouchMove(e) {
    if (e.target.closest?.('[data-ui]')) return;
    e.preventDefault();
    for (const t of e.changedTouches) {
      const at = live.get(t.identifier), s = stroke;
      if (!at) continue;
      [at.sx, at.sy] = local(t);
      const ghost = fromTouch(t, e);
      if (!at.known && s?.pen && !touching(s) && reaches(s, at.sx, at.sy, e.timeStamp)) { s.touchId = t.identifier; at.known = true; }
      if (!at.known && !s && !touches.size && !pan && sizeOf(ghost) <= SLIM && atTip(ghost)) {       // ni siquiera hubo pointerdown
        penDown(ghost);
        if (stroke) { stroke.touchId = t.identifier; stroke.viaTouch = true; at.known = true; }
        continue;
      }
      if (!s?.pen || s.touchId !== t.identifier) continue;
      if (e.timeStamp <= s.last.time + 1 || gap(at, s.last) < 1.5) { s.spare = []; continue; }        // el puntero ya lo contó
      s.spare.push(normal(ghost, { pen: true }));
      if (!(s.viaTouch || s.limbo || s.spare.length > 1)) continue;      // espera un aviso más al puntero
      const list = s.spare.splice(0);
      resume(s.id);
      if (stroke !== s) continue;
      s.viaTouch = s.firm = true; penAt = e.timeStamp;
      feedAll(list);
    }
  }
  function onTouchEnd(e) {
    for (const t of e.changedTouches) {
      live.delete(t.identifier);
      const s = stroke;
      if (!s?.pen || s.touchId !== t.identifier) continue;
      s.touchId = null;
      if (e.type === 'touchend' && (s.up || s.viaTouch)) settle(true); else wait();
    }
    syncLive(e);
  }

  // ── Pulsar, mover y soltar ───────────────────────────────────────────────
  const finger = (sx, sy, time, size) => ({ sx, sy, x0: sx, y0: sy, time, size, force: false });
  function landsHere(e) {
    const [sx, sy] = local(e);
    return landsAtTip(e, e.timeStamp - hoverAt, gap({ sx, sy }, tip));
  }
  /** Con solo una huella fina, dibuja si el dedo está en automático y no es parte de la palma. */
  function actsAsPen(e) {
    const profile = prefs.get('fingerProfile', null), resting = [...shadows.values()].map((t) => t.size);
    // La huella inclinada puede superar el umbral aprendido de los dedos.
    // Solo se amplía junto a la punta recién detectada, sin otro gesto en curso.
    if (!touches.size && e.timeStamp - tip.time < 100 && sizeOf(e) <= SLIM) {
      const [sx, sy] = local(e);
      if (gap({ sx, sy }, tip) <= 24) return true;
    }
    const clue = penClue(e, { near: atTip(e), profile, others: [...touches.values()].map((t) => t.size), resting });
    if (clue !== 'narrow') return clue === 'pen';
    return !stroke && penSeen() && prefs.get('fingerAction', 'auto') === 'auto' && (!resting.length || profile?.size > 4 || e.timeStamp - penAt >= PALM_MS);
  }
  function onDown(e) {
    if (e.target.closest?.('[data-ui]')) return;
    motion?.stop?.();
    { const [sx, sy] = local(e); downs = [...downs.slice(-4), { sx, sy, time: e.timeStamp }]; }
    if (stroke?.pen && rejoins(e)) return;
    stage.focus?.({ preventScroll: true });
    events.emit('input:down', e);
    if (e.pointerType === 'pen') return penDown(e);
    if (e.pointerType === 'touch') {
      if (e.isTrusted && e.isPrimary) { touches.clear(); shadows.clear(); gesture = null; }   // no hay más dedos: lo demás son restos
      if (!touches.size && hoverAt === tip.time && landsHere(e)) {
        hoverAt = -Infinity;
        return penDown(e);
      }
      if (actsAsPen(e)) return penDown(e, !tilted(e));
      if (e.timeStamp - penAt < PALM_MS) return;
      if (stroke && touches.size === 1 && stroke.moved && e.timeStamp - stroke.start.time > DRAWN_MS) return;   // roce a mitad de un trazo
      const [sx, sy] = local(e);
      touches.set(e.pointerId, finger(sx, sy, e.timeStamp, sizeOf(e)));
      track = [];
      if (touches.size >= 2) {
        if (stroke) endStroke('onCancel');
        pan = null;
        gesture = gesture
          ? { ...gesture, max: Math.max(gesture.max, touches.size), last: null }
          : { max: touches.size, start: e.timeStamp, moved: [...touches.values()].some(strayed), last: null, rot: 0, unlocked: false };
        moveGesture(e.timeStamp);                       // punto de partida: aún no mueve nada
        return;
      }
      if (gesture) return;
      const action = fingerAction();
      if (action === 'none') return;
      if (action === 'pan') {
        const hit = normal(e);
        for (const { fn } of interceptors) { const t = fn(hit); if (t) { stroke = newStroke(e, t, hit, false); return; } }
        pan = { id: e.pointerId, sx, sy, x0: sx, y0: sy, start: e.timeStamp, touch: true };
        const mine = pan, hold = prefs.get('holdAction', 'select');
        if (tools.get(hold)) setTimeout(() => {        // mantener el dedo quieto: seleccionar
          if (pan !== mine || stroke || Math.hypot(mine.sx - mine.x0, mine.sy - mine.y0) > SLOP) return;
          pan = null;
          const ev = { ...hit, sx: mine.sx, sy: mine.sy, held: true };   // el mundo se movió con el dedo: x, y siguen valiendo
          events.emit('input:hold', ev);
          begin(e, ev, hold);
        }, prefs.get('holdMs', 480));
        return;
      }
      return begin(e, normal(e), action === 'draw' ? null : action);
    }
    // ratón
    if (stroke) return;
    if (e.button === 1 || spacePan) {
      const [sx, sy] = local(e);
      pan = { id: e.pointerId, sx, sy, x0: sx, y0: sy, start: e.timeStamp };
      try { stage.setPointerCapture(e.pointerId); } catch { /* */ }
      e.preventDefault();
      return;
    }
    if (e.button === 0) begin(e, normal(e));
  }

  function onMove(e) {
    if (startsLate(e)) return;
    if (stroke?.pen) { if (joins(e)) penMove(e); return; }
    if (e.pointerType === 'pen') {
      noteTip(...local(e), e.timeStamp);
      if (!e.buttons && !(e.pressure > 0)) hoverAt = e.timeStamp;
    }
    // Ratón o lápiz sin botones ni presión: se soltó fuera y no llegó el aviso.
    if (e.pointerType !== 'touch' && !e.buttons && !(e.pointerType === 'pen' && e.pressure > 0)) {
      if (stroke?.id === e.pointerId && stroke.start.buttons) finishLost();
      if (pan?.id === e.pointerId) pan = null;
    }
    const t = e.pointerType === 'touch' && touches.get(e.pointerId);
    if (t) { [t.sx, t.sy] = local(e); t.size = Math.max(t.size, sizeOf(e)); t.force ||= pressureOf(e) != null; }   // también al desplazar: el pellizco arranca de la posición real
    if (pan && e.pointerId === pan.id) {
      const [sx, sy] = local(e);
      view.panBy(sx - pan.sx, sy - pan.sy); pan.sx = sx; pan.sy = sy;
      note(sx, sy, e.timeStamp);
      return;
    }
    if (t && gesture) return moveGesture(e.timeStamp);
    if (stroke && e.pointerId === stroke.id) {
      feed(normal(e));
      return;
    }
    if (!stroke && e.pointerType !== 'touch') { const ev = normal(e, { contact: false, deep: false }); tools.active?.onHover?.(ev); events.emit('input:hover', ev); }
  }

  const note = (x, y, time) => { track = [...track.filter((s) => time - s[2] < 120), [x, y, time]]; };
  const fling = ({ vx, vy }) => { if (Math.hypot(vx, vy) > 0.05) motion?.fling?.({ vx, vy }); };
  const strayed = (t) => Math.hypot(t.sx - t.x0, t.sy - t.y0) > SLOP * 1.6;
  // Pellizco: desplaza, amplía y gira a la vez. El giro exige un mínimo para arrancar y se imanta a 0.
  function moveGesture(time) {
    const [a, b] = [...touches.values()], last = gesture.last;
    if (!a) return;
    if (!b) {                                           // queda un dedo: sigue desplazando
      if (!gesture.moved) return;
      if (last) view.panBy(a.sx - last.cx, a.sy - last.cy);
      gesture.last = { cx: a.sx, cy: a.sy };
      note(a.sx, a.sy, time);
      return;
    }
    gesture.moved ||= [...touches.values()].some(strayed);
    const now = { cx: (a.sx + b.sx) / 2, cy: (a.sy + b.sy) / 2, d: Math.hypot(b.sx - a.sx, b.sy - a.sy), ang: Math.atan2(b.sy - a.sy, b.sx - a.sx) };
    note(now.cx, now.cy, time);
    if (last) {                                         // el temblor de los dedos no llega al zoom ni al giro
      const turn = Math.atan2(Math.sin(now.ang - last.ang), Math.cos(now.ang - last.ang));
      now.d = ease(last.d, now.d, 8);
      now.ang = last.ang + ease(0, turn, 16 / Math.max(now.d, 1));
    }
    gesture.last = now;
    if (!last || !gesture.moved) return;
    const [wx, wy] = view.toWorld(last.cx, last.cy);
    let dr = now.ang - last.ang;
    gesture.rot += dr;
    if (!gesture.unlocked && Math.abs(gesture.rot) > 0.14) { gesture.unlocked = true; dr = 0; }
    const turn = gesture.unlocked && prefs.get('rotateGesture', true) ? dr : 0;
    const scale = prefs.get('zoomGesture', true) && last.d > 0 ? now.d / last.d : 1;
    view.pin(wx, wy, now.cx, now.cy, view.zoom * scale, view.rot + turn);
  }
  function snapRotation() {
    if (!prefs.get('snapRotation', true)) return;
    const q = Math.PI / 2, near = Math.round(view.rot / q) * q;
    if (view.rot !== near && Math.abs(view.rot - near) < 0.06) view.rotateAt(view.w / 2, view.h / 2, near - view.rot);
  }

  function onUp(e, cancelled = false) {
    shadows.delete(e.pointerId);
    if (stroke?.pen) { penUp(e, cancelled); return; }
    if (pan && e.pointerId === pan.id) {
      const tap = !cancelled && Math.hypot(pan.sx - pan.x0, pan.sy - pan.y0) < SLOP && e.timeStamp - pan.start < TAP_MS;
      const touch = pan.touch;
      pan = null; touches.delete(e.pointerId);
      if (tap) events.emit('input:tap', normal(e, { deep: false }));
      else if (touch && !cancelled) fling(releaseSpeed(track, e.timeStamp));
      return;
    }
    if (gesture?.moved && touches.size === 2 && touches.has(e.pointerId)) prefs.set('fingerProfile', learnFingers(prefs.get('fingerProfile', null), [...touches.values()]));
    if (touches.delete(e.pointerId) && gesture) {
      gesture.last = null;
      if (touches.size === 1) { gesture.v = releaseSpeed(track, e.timeStamp); gesture.vAt = e.timeStamp; track = []; }
      if (!touches.size) {
        const g = gesture; gesture = null;
        if (!cancelled && !g.moved && e.timeStamp - g.start < TAP_MS + 80) {
          const act = prefs.get(`tap${Math.min(g.max, 4)}`, { 2: 'undo', 3: 'redo', 4: 'ui.toggle' }[Math.min(g.max, 4)]);
          if (act) commands.run(act);
        } else {
          snapRotation();
          // Los dos dedos no se levantan a la vez: vale la velocidad que llevaban juntos.
          if (!cancelled && g.moved) fling(track.length < 2 && e.timeStamp - g.vAt < 120 ? g.v : releaseSpeed(track, e.timeStamp));
        }
      }
      return;
    }
    if (stroke && e.pointerId === stroke.id) endStroke(cancelled ? 'onCancel' : 'onUp', normal(e));
  }

  function onWheel(e) {
    if (e.target.closest?.('[data-ui]')) return;
    e.preventDefault();
    const [sx, sy] = local(e);
    const unit = [1, 100 / 3, 400][e.deltaMode] ?? 1;   // Firefox cuenta líneas: 3 por muesca, como 100 px
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    const zooming = e.ctrlKey || e.metaKey || (prefs.get('wheel', 'zoom') === 'zoom' && !e.shiftKey && !dx);
    if (zooming) {
      const factor = Math.exp(-(e.ctrlKey ? clamp(dy, -25, 25) * 0.01 : dy * 0.0015));
      // Las muescas del ratón se animan; un panel táctil ya manda pasos finos.
      if (motion?.zoomBy && Math.abs(dy) >= 40) motion.zoomBy(sx, sy, factor); else { motion?.stop?.(); view.zoomAt(sx, sy, factor); }
      return;
    }
    motion?.stop?.();
    view.panBy(e.shiftKey && !dx ? -dy : -dx, e.shiftKey && !dx ? 0 : -dy);
  }

  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerup', (e) => onUp(e));
  stage.addEventListener('pointercancel', (e) => onUp(e, true));
  stage.addEventListener('lostpointercapture', (e) => {
    if (stroke?.id !== e.pointerId) return;
    if (stroke.pen) { stroke.lost = true; wait(); } else finishLost();
  });
  stage.addEventListener('wheel', onWheel, { passive: false });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('touchstart', onTouchStart, { passive: false });
  stage.addEventListener('touchmove', onTouchMove, { passive: false });
  for (const t of ['touchend', 'touchcancel']) stage.addEventListener(t, onTouchEnd, { passive: true });
  // Arrastrar o seleccionar texto le quitaría el puntero al trazo.
  for (const t of ['selectstart', 'dragstart']) stage.addEventListener(t, (e) => { if (!e.target.closest?.('[data-ui], [contenteditable], input, textarea')) e.preventDefault(); });
  window.addEventListener('pointerdown', (e) => pressed.add(e.pointerId), true);
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => pressed.delete(e.pointerId), true);
  // Sin captura, el trazo que pasa sobre un panel manda sus avisos al panel.
  const outside = (fn) => (e) => { if (stroke?.pen && stroke.ids.has(e.pointerId) && !(e.target instanceof Node && stage.contains(e.target))) fn(e); };
  window.addEventListener('pointermove', outside(onMove));
  window.addEventListener('pointerup', outside((e) => onUp(e)));
  window.addEventListener('pointercancel', outside((e) => onUp(e, true)));
  // Con el foco de teclado en un botón, la barra espaciadora lo pulsa.
  const pressing = (t) => t instanceof Element && (!!t.closest('dialog') || !!document.querySelector('dialog[open]') || (!!t.closest('[data-ui]') && t.matches(':focus-visible')));
  window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !commands.typing(e.target) && !pressing(e.target)) { spacePan = true; stage.classList.add('panning'); e.preventDefault(); } });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spacePan = false; stage.classList.remove('panning'); } });
  window.addEventListener('blur', () => { spacePan = false; stage.classList.remove('panning'); touches.clear(); gesture = null; pan = null; });
  // Perder el foco no corta el trazo (el puntero sigue capturado); irse de la aplicación lo termina sin perderlo.
  document.addEventListener('visibilitychange', () => { if (document.hidden) { touches.clear(); gesture = null; pan = null; shadows.clear(); live.clear(); if (stroke?.pen) settle(true); else finishLost(); } });
  events.on('doc:load', () => endStroke('onCancel'));

  return {
    /**
     * fn(ev) → null para dejar pasar, o { onMove, onUp, onCancel } para quedarse el contacto.
     * Mayor prioridad primero: selección 50, guías 40, etiquetas de medida 30, puntos de fuga 20.
     */
    intercept(fn, priority = 0) {
      const entry = { fn, priority };
      interceptors.push(entry);
      interceptors.sort((a, b) => b.priority - a.priority);
      return () => { const i = interceptors.indexOf(entry); if (i >= 0) interceptors.splice(i, 1); };
    },
    get busy() { return !!stroke || !!gesture || !!pan; },
    cancel: () => endStroke('onCancel'),
  };
}
