// La rueda: disco interior gris con los valores y el color, y alrededor ocho ranuras sueltas. El anillo queda abierto
// a la izquierda, donde van Deshacer y Rehacer. Solo pinta; cada pieza lleva data-part.

import { icons } from '../../core/icons.js';
import { h } from '../../core/ui.js';
import { sector, arc, polar, slotAngle, STEP, DISC, HALF, R0, R1 } from './geometry.js';

const NS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  el.append(...children);
  return el;
}
/** Solo toca el DOM si el valor cambia: el estado se repinta con cada movimiento. */
export const put = (el, k, v) => { const t = String(v); if (el.getAttribute(k) !== t) el.setAttribute(k, t); };
const text = (el, v) => { if (el.textContent !== v) el.textContent = v; };

/** Icono como grupo, no como <svg> anidado: Firefox calcula mal la caja de los anidados. El trazo mide siempre lo mismo. */
function glyph(x, y, size, { line = 1.6 } = {}) {
  const el = s('g', { class: 'w-glyph', 'stroke-width': (line * 24 / size).toFixed(2), transform: `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${(size / 24).toFixed(3)}) translate(-12 -12)` });
  let now = null;
  return Object.assign(el, { show(name) { if (now !== name) { now = name; el.innerHTML = icons[name] ?? icons.brush; } } });
}
const part = (id, role, shape, ...content) => s('g', { class: 'w-part', 'data-part': id, role, tabindex: -1 }, ...[shape].flat(), s('g', { class: 'w-content' }, ...content));
const piece = (d, cls = '') => s('path', { class: `w-piece ${cls}`, d });

const OUT = 5;                                        // lo que sobresale la ranura elegida
// En todas las ranuras la muestra va arriba y su grosor debajo, en horizontal.
const SLOT_R = (R1 + DISC) / 2, INK_Y = -7, BOX = 44;
// Cada valor: zona de contacto, sitio del icono y sitio del número.
const PROPS = { size: [-90, [-25, -44], [13, -44]], opacity: [30, [46, 11], [32, 36]], smoothing: [150, [-46, 11], [-32, 36]] };

export function createRing(sampler) {
  const half = STEP / 2;
  const slots = Array.from({ length: 8 }, (_, i) => {
    const mid = slotAngle(i), [x, y] = polar(SLOT_R, mid);
    const number = s('text', { class: 'w-number', x, y: y + 14 }), name = s('title');
    const icon = glyph(x, y + INK_Y, 20), lone = glyph(x, y, 24);
    const fill = s('path', { class: 'w-fill', d: sector(R1, DISC + OUT, mid - half, mid + half, 5, 0) });
    const normal = sector(R1, DISC, mid - half, mid + half, 0, 0), hit = piece(normal);
    return { el: part(`slot:${i}`, 'button', hit, name, number, icon, lone), hit, normal, fill, number, icon, lone, name };
  });
  const edge = (i) => s('path', { class: 'w-edge', d: arc(R1, slotAngle(i) - half, slotAngle(i) + half) });
  const edges = slots.map((_, i) => edge(i));
  const first = slotAngle(0) - half, last = slotAngle(7) + half, [ax, ay] = polar(R1, first), [bx, by] = polar(DISC, first), [cx, cy] = polar(DISC, last), [dx, dy] = polar(R1, last);
  const open = `M${ax} ${ay}L${bx} ${by}A${DISC} ${DISC} 0 1 1 ${cx} ${cy}L${dx} ${dy}A${R1} ${R1} 0 1 0 ${ax} ${ay}Z`;
  const spokes = slots.slice(1).map((_, i) => { const a = slotAngle(i) + half; return `M${polar(R1, a).join(' ')}L${polar(DISC, a).join(' ')}`; }).join('');

  const props = Object.fromEntries(Object.entries(PROPS).map(([id, [mid, at, to]]) => {
    const icon = glyph(...at, 19, { line: 1.5 }), value = s('text', { x: to[0], y: to[1] + 4.6, class: 'w-value' });
    return [id, { el: part(id, 'slider', [piece(sector(R0, R1, mid - 60, mid + 60, 0, 0)), s('path', { class: 'w-wash', d: sector(R0 + 3, R1 - 2, mid - 60, mid + 60, 9, 4) })], icon, value), icon, value }];
  }));
  const dot = s('circle', { r: R0, class: 'w-dot' }), guest = glyph(0, 0, 25);
  const color = part('color', 'button', s('circle', { r: R0 + 3, class: 'w-piece' }), dot, guest);
  const arrows = [['undo', 198], ['redo', 162]].map(([id, a]) => {
    const icon = glyph(...polar(94, a), 23, { line: 1 });
    icon.show(`w-${id}`);
    return { id, el: part(id, 'button', piece(sector(R1, DISC, a - half, a + half, 0, 0)), icon) };
  });

  const box = { viewBox: `${-HALF} ${-HALF} ${HALF * 2} ${HALF * 2}` };
  const under = s('svg', { ...box, class: 'w-svg', 'aria-hidden': 'true' }, s('path', { class: 'w-ring', d: open }), s('path', { class: 'w-lines', d: spokes }),
    ...slots.map((x) => x.fill), s('circle', { r: R1, class: 'w-inner' }), ...edges);
  // El asa queda detrás de las ranuras para no robarles el contacto en su borde.
  const rim = s('circle', { r: DISC + 4, class: 'w-rim', 'data-part': 'rim', 'aria-hidden': 'true' });
  const svg = s('svg', { ...box, class: 'w-svg' }, rim, ...slots.map((x) => x.el), ...arrows.map((a) => a.el), ...Object.values(props).map((p) => p.el), color);
  const inks = h('canvas.w-inks', { 'aria-hidden': 'true' });
  const el = h('div.wheel', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Rueda de herramientas' }, under, inks, svg);

  // ---- ranuras ----
  let st = null, base = 1, lifted = -1, aimed = null, frame = 0;
  const activeIndex = () => aimed ?? (st.guest ? -1 : st.index);
  function paintInks() {
    cancelAnimationFrame(frame); frame = 0;
    if (!st) return;
    const k = base * Math.min(3, devicePixelRatio || 1), side = Math.round(HALF * 2 * k), ctx = inks.getContext('2d'), on = activeIndex();
    if (inks.width !== side) inks.width = inks.height = side;
    ctx.clearRect(0, 0, side, side);
    st.slots.forEach((t, i) => {
      if (!t.ink) return;
      const mid = slotAngle(i), seen = i === on ? { ...t, color: t.contrast, opacity: Math.max(0.75, t.opacity) } : t;
      const img = sampler.get(seen, { w: BOX, h: BOX, sw: 39, sh: 24, thick: Math.min(9, t.width) }, k, i === on ? t.contrast !== '#ffffff' : st.light);
      if (!img) return;
      const [x, y] = polar(SLOT_R, mid);
      ctx.globalAlpha = i === lifted ? 0.2 : 1;
      ctx.drawImage(img, Math.round((x + HALF - BOX / 2) * k), Math.round((y + INK_Y + HALF - BOX / 2) * k));
    });
  }
  const repaint = () => { frame ||= requestAnimationFrame(paintInks); };
  function mark() {
    const on = activeIndex();
    slots.forEach((x, i) => {
      const t = st.slots[i], now = i === on;
      put(x.hit, 'd', now ? x.fill.getAttribute('d') : x.normal);
      x.fill.classList.toggle('on', now); x.fill.classList.toggle('faint', t.faint); x.fill.style.fill = now ? t.fill : '';
      x.el.classList.toggle('on', now); x.el.style.color = now ? t.contrast : '';
    });
    repaint();
  }

  /** Mueve la rueda sin rehacerla: mientras dura un gesto solo cambia la transformación. */
  function place({ x, y, scale }) {
    const d = devicePixelRatio || 1, r = HALF * base, snap = (v) => Math.round(v * d) / d;
    el.style.transform = `translate(${snap(x - r)}px, ${snap(y - r)}px)${scale === base ? '' : ` scale(${(scale / base).toFixed(4)})`}`;
  }
  /** Fija el tamaño definitivo. */
  function commit(pos) {
    if (base !== pos.scale || !el.style.width) { base = pos.scale; el.style.width = el.style.height = `${HALF * 2 * base}px`; repaint(); }
    place(pos);
  }

  function update(next) {
    st = next;
    st.slots.forEach((t, i) => {
      const { el: g, number, icon, lone, name } = slots[i], sized = t.uses.size;
      icon.style.display = !t.ink && sized ? '' : 'none'; lone.style.display = !t.ink && !sized ? '' : 'none';
      if (!t.ink) (sized ? icon : lone).show(t.icon);
      text(number, sized ? t.number : ''); text(name, t.name);
      put(g, 'aria-label', t.label); put(g, 'aria-pressed', i === st.index && !st.guest);
      const line = edges[i];
      line.style.stroke = t.edge;
    });
    for (const [id, p] of Object.entries(st.props)) {
      const { el: g, icon, value } = props[id];
      icon.show(p.icon); text(value, p.enabled ? p.short : '');
      put(g, 'aria-label', p.label); put(g, 'aria-valuetext', p.text); put(g, 'aria-valuenow', Math.round(p.t * 100)); put(g, 'aria-valuemin', 0); put(g, 'aria-valuemax', 100);
      put(g, 'aria-disabled', !p.enabled);
    }
    put(dot, 'fill', st.color); dot.classList.toggle('faint', st.faint);
    put(color, 'aria-label', st.colorLabel); color.classList.toggle('guest', !!st.guest); guest.style.color = st.contrast;
    if (st.guest) guest.show(st.guest.icon);
    for (const { id, el: g } of arrows) { put(g, 'aria-label', st.titles[id]); put(g, 'aria-disabled', !(id === 'undo' ? st.canUndo : st.canRedo)); }
    mark();
  }
  return {
    el, place, commit, update,
    /** Al tocar una ranura ya se ve elegida; sin índice vuelve a la de verdad. */
    aim(i) { const next = i ?? null; if (next !== aimed) { aimed = next; if (st) mark(); } },
    lift(i) { lifted = i ?? -1; repaint(); },
    parts: () => [...slots.map((_, i) => `slot:${i}`), 'size', 'opacity', 'smoothing', 'color', 'undo', 'redo'],
  };
}
