// Opciones flotantes: con la herramienta de texto activa o mientras se escribe.
import { h, icon } from '../../core/ui.js';
import { clamp, round } from '../../core/util.js';
import { FONTS, stackOf, LEADING, LINE, lineOf } from './layout.js';
import { FRAMES } from './frame.js';
import { layoutOf } from './kind.js';
import { applyMatrix, multiply } from '../../core/geom.js';

export function createBar(app, { current, change, editor }) {
  const { ui, tools } = app;
  function choose(button, choices) {
    const menu = ui.menu(button, choices.map(({ label, checked, patch, hint }) => ({
      label, checked, hint, run: () => { change(patch); editor.focus(); },
    })), { side: 'top', className: 'text-menu' });
    menu.el.style.maxHeight = `${Math.max(80, button.getBoundingClientRect().top - 18)}px`;
    menu.place();
    const rows = menu.el.querySelectorAll('.menu-item');
    rows.forEach((row, i) => {
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', String(choices[i].checked));
    });
    return rows;
  }
  const font = h('button.text-font', { type: 'button', title: 'Tipo de letra', 'aria-haspopup': 'menu', onclick: () => {
    const now = current().font;
    const rows = choose(font, FONTS.map((f) => ({ checked: f.id === now, label: f.name, patch: { font: f.id } })));
    rows.forEach((el, i) => { el.querySelector('.grow').style.fontFamily = FONTS[i].stack; });
  } });
  const frame = ui.iconButton('text-frame', 'Marco de texto', () => {
    const rows = choose(frame, FRAMES.map((f) => ({ checked: f.id === (current().frame ?? 'none'), label: f.name, patch: { frame: f.id } })));
    rows.forEach((el, i) => el.append(h('span.text-sample', { 'aria-hidden': 'true', style: { background: FRAMES[i].light ?? 'none', border: i === 1 ? '1px solid currentColor' : '' } }, 'Aa')));
  }, { class: 'text-frame', 'aria-haspopup': 'menu' });
  const leading = ui.iconButton('text-spacing', 'Interlineado', () => {
    choose(leading, LEADING.map(([v, name]) => ({ checked: v === lineOf(current()), label: name, hint: String(v).replace('.', ','), patch: { leading: v } })));
  }, { class: 'text-spacing', 'aria-haspopup': 'menu' });
  const flag = (key, letter, title) => h('button.icon-btn', { type: 'button', title, 'aria-label': title, class: `text-${key}`, onclick: () => change({ [key]: !current()[key] }) }, letter);
  const bold = flag('bold', 'N', 'Negrita'), italic = flag('italic', 'K', 'Cursiva');
  bold.setAttribute('aria-keyshortcuts', 'Control+B'); italic.setAttribute('aria-keyshortcuts', 'Control+I');
  const align = ui.segmented('Alineación', [['left', 'Izquierda', 'align-left'], ['center', 'Centro', 'align-center'], ['right', 'Derecha', 'align-right']], 'left', (v) => change({ align: v }));

  const setSize = (v) => { if (Number.isFinite(v)) change({ size: clamp(round(v, 2), 0.1, 5000) }); };
  const scaleBy = (k) => { const s = current().size * k; setSize(s > 10 ? Math.round(s) : s); };
  const size = h('button.text-size', { type: 'button', title: 'Escribir el tamaño', onclick: async () => {
    const item = editor.item, t = await ui.prompt('Tamaño del texto', String(round(current().size, 2)));
    if (t != null && editor.item === item) setSize(parseFloat(t.replace(',', '.')));
    editor.focus();
  } });
  const sizes = h('div.text-sizes', {}, ui.iconButton('minus', 'Más pequeño', () => scaleBy(1 / 1.1)), size, ui.iconButton('plus', 'Más grande', () => scaleBy(1.1)));

  const native = h('input', { type: 'color', tabIndex: -1, 'aria-hidden': 'true', oninput: () => change({ color: native.value }) });
  const swatch = h('button.text-color', { type: 'button', title: 'Color', 'aria-label': 'Color del texto', onclick: () => {
    const now = current(), set = (color, opacity) => change(opacity == null ? { color } : { color, opacity });
    if (app.features.color?.open) app.features.color.open(swatch, { value: now.color, opacity: now.opacity, onInput: set, onChange: set });
    else { native.value = now.color; native.click(); }
  } }, h('i'));
  const width = h('button.icon-btn', { type: 'button', title: 'Ajustar las líneas a un ancho', 'aria-label': 'Ajustar las líneas a un ancho', onclick: () => {
    const it = editor.item;
    if (it) change({ width: it.width ? null : Math.max(it.size * 4, layoutOf(it).w) });
  } }, icon('text-width'));
  const done = ui.iconButton('check', 'Terminar', () => editor.close());
  done.classList.add('text-done');

  const el = h('div.text-bar', { 'data-ui': '', role: 'toolbar', 'aria-label': 'Opciones de texto', hidden: true },
    h('div.text-row', {}, font, sizes, swatch, native),
    h('div.text-row', {}, bold, italic, align, leading, frame, width), done);
  el.addEventListener('mousedown', (e) => e.preventDefault());    // no quita el cursor del texto
  ui.layer.append(el);
  let lastAlign;

  function sync() {
    const open = !!editor.item;
    el.hidden = !open && tools.active?.id !== 'text';
    if (el.hidden) return;
    const now = current();
    font.textContent = FONTS.find((f) => f.id === now.font)?.name ?? now.font; font.style.fontFamily = stackOf(now.font);
    bold.setAttribute('aria-pressed', String(!!now.bold)); italic.setAttribute('aria-pressed', String(!!now.italic));
    if (lastAlign !== now.align) { align.setValue(now.align); lastAlign = now.align; }
    size.textContent = String(round(now.size, now.size < 10 ? 1 : 0)).replace('.', ',');
    size.setAttribute('aria-label', `Tamaño del texto, ${size.textContent}`);
    font.setAttribute('aria-label', `Tipo de letra, ${font.textContent}`);
    frame.classList.toggle('on', !!now.frame && now.frame !== 'none');
    leading.classList.toggle('on', lineOf(now) !== LINE);
    swatch.style.setProperty('--c', now.color);
    width.hidden = done.hidden = !open; width.setAttribute('aria-pressed', String(!!now.width));
  }

  // La barra sube con el teclado en pantalla y el lienzo se corre si el texto queda tapado.
  const vv = window.visualViewport;
  function lift() {
    el.style.setProperty('--keyboard', `${Math.max(0, innerHeight - (vv?.height ?? innerHeight) - (vv?.offsetTop ?? 0))}px`);
    if (!editor.item) return;
    const r = editor.area.getBoundingClientRect(), base = app.stage.getBoundingClientRect();
    const top = 72, bottom = el.getBoundingClientRect().top - base.top - 18;
    const left = 28, right = app.view.w - 28;
    if (bottom <= top || right <= left) return;
    // Para una nota más alta que la ventana, seguir el cursor en lugar del borde inferior.
    if (r.left >= base.left + left && r.right <= base.left + right && r.top >= base.top + top && r.bottom <= base.top + bottom) return;
    const item = editor.item, pos = editor.area.selectionDirection === 'backward' ? editor.area.selectionStart : editor.area.selectionEnd;
    const l = layoutOf(item), m = multiply(app.view.matrix, item.m);
    const prefix = pos === item.text.length ? l : layoutOf({ ...item, text: item.text.slice(0, pos) });
    const last = prefix.lines.at(-1), row = l.lines[prefix.lines.length - 1] ?? last;
    const [x, y] = applyMatrix(m, row.x + last.w, prefix.h - l.lineHeight / 2);
    const margin = Math.min((bottom - top) / 2, Math.abs(m[3]) * l.lineHeight / 2);
    const dy = r.height < bottom - top
      ? clamp(r.top - base.top, top, bottom - r.height) - (r.top - base.top)
      : clamp(y, top + margin, bottom - margin) - y;
    const dx = r.width < right - left
      ? clamp(r.left - base.left, left, right - r.width) - (r.left - base.left)
      : clamp(x, left, right) - x;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) app.view.panBy(dx, dy);
  }
  editor.area.addEventListener('keyup', (e) => { if (/^(Arrow|Home|End|Page)/.test(e.key)) lift(); });
  vv?.addEventListener('resize', lift); vv?.addEventListener('scroll', lift);
  return { el, sync, lift };
}
