// Tarjeta de un valor: el trazo tal como queda, el deslizador y cuatro valores rápidos.

import { h } from '../../core/ui.js';
import { VALUES } from './geometry.js';
import { gestures } from './gestures.js';
import { s as svg } from './ring.js';

const STAGE = { w: 248, h: 76 };

/** Dibujo pequeño de un valor rápido. */
function mark(id, v, top) {
  if (id !== 'smoothing') {
    const d = id === 'size' ? Math.max(1.5, top > 22 ? 22 * (v / top) ** 0.6 : v) : 18;      // el tamaño real, si cabe
    return h('i', { style: { width: `${d}px`, height: `${d}px`, '--o': id === 'size' ? 1 : v } });
  }
  const pts = Array.from({ length: 23 }, (_, i) => `${1 + i} ${(11 - Math.sin((i / 22) * Math.PI * 2) * 5 + Math.sin(i * 1.7) * 2.4 * (1 - v)).toFixed(1)}`);
  return svg('svg', { viewBox: '0 0 24 22', width: 24, height: 22, class: 'v-wave' }, svg('path', { d: `M${pts.join('L')}` }));
}

/**
 * presets(): los cuatro valores; savePreset(i, v) los cambia. set(v) aplica un valor; slot() es la ranura activa.
 */
export function valueCard(app, sampler, id, { slot, set, presets, savePreset, light }) {
  const v = VALUES[id], { ui } = app;
  const stage = h('canvas.v-stage', { 'aria-hidden': 'true' });
  const slider = ui.slider({ label: v.label, min: 0, max: 1, step: 0.001, value: v.toT(slot()[id]), format: (t) => v.format(v.fromT(t)), parse: (t) => v.toT(v.parse(t)), oninput: (t) => { set(v.fromT(t)); paint(); } });
  slider.classList.add(`v-${id}`);
  const row = h('div.v-presets', { role: 'group', 'aria-label': 'Valores rápidos' });
  const choose = (p) => { set(p); slider.setValue(v.toT(p)); paint(); };
  let field = null;

  function paint() {
    const now = slot(), list = presets().slice(0, 4), top = Math.max(...list);
    const thick = Math.min(160, now.size * app.view.zoom);
    const drawn = id === 'smoothing' ? sampler.wiggle(stage, now, STAGE, light) : sampler.into(stage, now, { ...STAGE, thick }, light);
    if (!drawn && id === 'size') {                        // herramientas sin tinta: su tamaño como círculo
      const ctx = stage.getContext('2d'), k = stage.width / STAGE.w;
      ctx.beginPath(); ctx.arc(stage.width / 2, stage.height / 2, (Math.max(2, Math.min(thick, STAGE.h - 6)) * k) / 2, 0, 7);
      ctx.fillStyle = light ? '#8d8a86' : '#a5a29e'; ctx.fill();
    }
    stage.hidden = !drawn && id !== 'size';
    list.forEach((p, i) => {
      const cell = row.children[i] ?? row.appendChild(h('div.v-cell', {}, h('button.v-preset', { type: 'button', dataset: { part: String(i) } }))), b = cell.firstChild;
      if (b.dataset.value !== `${p} ${top}`) { b.dataset.value = `${p} ${top}`; b.replaceChildren(mark(id, p, top), h('span', {}, v.format(p))); b.setAttribute('aria-label', `${v.label} ${v.format(p)}`); }
      b.setAttribute('aria-pressed', String(Math.abs(p - now[id]) < 0.005));
    });
  }
  /** Mantener un valor rápido: se escribe otro en su sitio. */
  function edit(i) {
    const cell = row.children[i];
    const input = field = h('input.v-field', { type: 'text', inputMode: 'decimal', enterKeyHint: 'done', 'aria-label': `Valor rápido ${i + 1}`, value: v.format(presets()[i]).replace(' %', '') });
    const close = (keep) => {
      if (field !== input) return;
      field = null; input.remove();
      const n = keep ? v.parse(input.value) : NaN;
      if (Number.isFinite(n)) { const value = v.limit(n); savePreset(i, value); choose(value); }
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') close(true); });
    input.addEventListener('blur', () => close(true));
    cell.append(input); input.focus(); input.select();
  }
  gestures(row, { tap: (i) => choose(presets()[+i]), hold: (i) => edit(+i) });
  // El teclado de Android solo sale si el foco llega con el dedo ya levantado.
  row.addEventListener('pointerup', () => { if (field) { field.focus(); field.select(); } });
  paint();
  return h('div.v-card', {}, stage, slider, row, h('small', {}, 'Mantén pulsado un valor para escribir otro'));
}
