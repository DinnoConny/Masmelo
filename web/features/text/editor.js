// Editor sobre el lienzo: un textarea con la misma matriz, fuente y composición que el texto pintado.

import { multiply, matrixScale, applyMatrix, translation, invert } from '../../core/geom.js';
import { clamp, rgba } from '../../core/util.js';
import { h, icon, drag } from '../../core/ui.js';
import { stackOf, anchorX } from './layout.js';
import { layoutOf, reshape } from './kind.js';
import { frameOf } from './frame.js';

export function createEditor(app, { onClose, onUpdate, change }) {
  const { view, events, stage } = app;
  const host = h('div.text-host', { 'data-ui': '', hidden: true });
  const area = h('textarea.text-area', { rows: 1, autocapitalize: 'sentences', 'aria-label': 'Texto', placeholder: 'Escribe aquí', wrap: 'off' });
  const border = h('div.text-border', { 'aria-hidden': 'true' });
  const handle = (name, title, glyph) => h('div.text-grip', { class: name, title, tabIndex: 0, role: 'group', 'aria-label': title }, icon(glyph, 18));
  const grip = handle('text-resize', 'Ancho del texto. Arrastra o usa las flechas', 'text-width');
  const move = handle('text-move', 'Mover texto. Arrastra o usa las flechas', 'text-move');
  host.append(border, area, grip, move);
  stage.after(host);
  let item = null, original = null, maxWidth = null;

  function place() {
    if (!item) return;
    const l = layoutOf(item), m = multiply(view.matrix, item.m);
    // La fuente va a su tamaño real en pantalla (cursor y selección normales); la matriz solo gira o inclina.
    const k = clamp(matrixScale(m), 1e-6, 2000 / item.size), px = item.size * k;
    const slack = item.width ? 0 : px * (item.text ? 0.6 : 7);
    const shift = anchorX(item.align, slack);
    const matrix = `matrix(${[m[0] / k, m[1] / k, m[2] / k, m[3] / k, m[4], m[5]].join(',')})`;
    const frame = frameOf(item, l);
    const pad = frame ? -frame.box.x * k : 6;
    const width = l.w * k + (item.text ? 0 : slack);
    Object.assign(border.style, {
      width: `${width + pad * 2}px`, height: `${l.h * k + pad * 2}px`,
      transform: `${matrix} translate(${-pad - (item.text ? 0 : shift)}px,${-pad}px)`,
      background: frame?.fill ?? 'none', opacity: item.opacity ?? 1,
      border: frame ? `${frame.thickness * k}px solid ${rgba(item.color, frame.fill ? 0.18 : 1)}` : 'none',
      borderRadius: frame ? `${frame.radius * k}px` : '6px',
    });
    Object.assign(area.style, {
      fontFamily: stackOf(item.font), fontSize: `${px}px`, lineHeight: `${l.lineHeight * k}px`,
      fontWeight: item.bold ? 700 : 400, fontStyle: item.italic ? 'italic' : 'normal', textAlign: item.align,
      color: rgba(item.color, item.opacity ?? 1), whiteSpace: item.width ? 'pre-wrap' : 'pre',
      width: `${l.w * k + slack}px`, height: `${l.h * k}px`,
      transform: `${matrix} translateX(${-shift}px)`,
    });
    const right = item.align !== 'right', x = -(item.text ? 0 : shift);
    const pos = (u, v) => {
      const [a, b] = applyMatrix(m, u / k, v / k);
      return `translate(${a}px,${b}px) rotate(${Math.atan2(m[1], m[0])}rad) translate(-50%, -50%)`;
    };
    const inset = Math.max(15, pad);
    grip.style.transform = pos(x + (right ? width + inset : -inset), l.h * k / 2);
    move.style.transform = pos(x + (right ? -inset : width + inset), -inset);
  }
  function update(patch, adjusting = false) {
    if (!item) return;
    item = reshape(item, patch);
    if (Object.hasOwn(patch, 'width')) maxWidth = null;
    if (maxWidth && layoutOf(item).w > maxWidth) {
      item = reshape(item, { width: maxWidth });
      maxWidth = null;
    }
    place(); onUpdate?.(item, adjusting);
  }
  function control(el, adjust) {
    const start = () => item && { before: item, inverse: view.inverse, limit: maxWidth };
    drag(el, {
      start,
      move: (s, dx, dy) => { if (item && Math.hypot(dx, dy) > 2) adjust(s, dx, dy); },
      end(s, dx, dy, e) {
        if (!item) return;
        if (e.type === 'pointercancel') { item = s.before; maxWidth = s.limit; place(); onUpdate?.(item, true); }
        area.focus({ preventScroll: true });
      },
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.stopPropagation(); area.focus({ preventScroll: true }); return; }
      const delta = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (!delta) return;
      e.stopPropagation(); e.preventDefault(); adjust(start(), ...delta.map((v) => v * (e.shiftKey ? 10 : 1)));
    });
  }
  control(grip, ({ before, inverse }, dx, dy) => {
    const local = multiply(invert(before.m), inverse);
    const grow = (dx * local[0] + dy * local[2]) * (before.align === 'center' ? 2 : before.align === 'right' ? -1 : 1);
    update({ width: Math.max(item.size, layoutOf(before).w + grow) }, true);
  });
  control(move, ({ before, inverse }, dx, dy) => {
    const shift = translation(dx * inverse[0] + dy * inverse[2], dx * inverse[1] + dy * inverse[3]);
    update({ m: multiply(shift, before.m) }, true);
  });
  area.addEventListener('input', () => update({ text: area.value }));
  area.addEventListener('keydown', (e) => {
    e.stopPropagation();                         // los atajos de la aplicación no se disparan al escribir
    if (e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[bi]$/i.test(e.key)) {
      e.preventDefault();
      const key = e.key.toLowerCase() === 'b' ? 'bold' : 'italic';
      if (!e.repeat) change({ [key]: !item[key] });
    }
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); close(); }
  });
  for (const t of ['keyup', 'keypress']) area.addEventListener(t, (e) => e.stopPropagation());
  host.addEventListener('wheel', (e) => { e.preventDefault(); stage.dispatchEvent(new WheelEvent(e.type, e)); }, { passive: false });
  events.on('view:change', place);

  function open(next, { selectAll = false } = {}) {
    close();
    original = next; item = next;
    // Un toque corto sigue creando una etiqueta libre. Al crecer pasa a párrafo.
    maxWidth = !next.id && !next.width ? Math.max(next.size, Math.min(next.size * 28, (view.w - 72) / view.zoom)) : null;
    area.value = next.text;
    host.hidden = false; place();
    area.focus({ preventScroll: true });
    if (selectAll) area.select(); else area.setSelectionRange(area.value.length, area.value.length);
  }
  function close(keep = true) {
    if (!item) return;
    const result = item, before = original;
    item = original = null;
    host.hidden = true; area.blur();
    onClose(keep ? result : before, before);
  }
  return { open, close, update, focus: () => item && area.focus({ preventScroll: true }), get item() { return item; }, area, host };
}
