// Respuesta a la presión y zona de prueba del lápiz.
// Se aplica al capturar: cambiarla no toca los trazos ya dibujados. Con «Normal» y la curva a 0, la presión queda tal cual.

/** prefs.pressureCurve va de −1 (firme) a 1 (suave). */
export const applyCurve = (p, curve = 0) => (p <= 0 ? 0 : p >= 1 ? 1 : p ** (2 ** (-curve * 1.6)));

/** Cuánto hay que apretar. Suave: basta con poca fuerza. Fuerte: hay que apretar más. */
export const TOUCH = [['soft', 'Suave'], ['normal', 'Normal'], ['hard', 'Fuerte']];
const REACH = { soft: 1.35, normal: 1, hard: 0.78 };
/** Escala la fuerza y dobla al final, sin llegar de golpe al tope. */
export function applyTouch(p, touch = 'normal') {
  const k = REACH[touch] ?? 1, v = Math.min(1, Math.max(0, p));
  if (k === 1) return v;
  return k < 1 ? v * (k + (1 - k) * v ** 4) : v * k <= 0.6 ? v * k : 0.6 + 0.4 * (1 - ((1 - v) / (1 - 0.6 / k)) ** ((k - 0.6) / 0.4));
}
export const respond = (p, prefs) => (prefs.get('pressure', true) ? applyCurve(applyTouch(p, prefs.get('pressureTouch', 'normal')), prefs.get('pressureCurve', 0)) : 0.5);

const degrees = (e) => {
  if (Number.isFinite(e.altitudeAngle)) return 90 - (e.altitudeAngle * 180) / Math.PI;
  const tan = (d) => Math.tan((Math.min(89, Math.max(-89, d || 0)) * Math.PI) / 180);
  return (Math.atan(Math.hypot(tan(e.tiltX), tan(e.tiltY))) * 180) / Math.PI;
};
const percent = (v) => `${Math.round(v * 100)} %`;

/** Zona para probar el lápiz. Dibuja con el pincel de pluma si está; no toca el documento. */
export function createTestPad(app) {
  const { ui, prefs } = app, { h } = ui;
  const canvas = h('canvas.pen-pad', { width: 880, height: 300, 'aria-label': 'Zona de prueba del lápiz' });
  const graph = h('canvas.pen-curve', { width: 240, height: 240, 'aria-hidden': 'true' });
  const meter = (name) => { const bar = h('i'), value = h('b', {}, '–'); return { el: h('div.pen-meter', {}, h('span', {}, name), h('div', {}, bar), value), set(v, text) { bar.style.width = `${Math.min(100, Math.max(0, v * 100))}%`; value.textContent = text; } }; };
  const force = meter('Presión'), lean = meter('Inclinación'), info = h('small.muted', {}, 'Dibuja aquí para probar');
  const ctx = canvas.getContext('2d');
  let points = null, low = 1, high = 0, raf = 0, before = null, start = 0;

  function add(e) {
    const r = canvas.getBoundingClientRect(), pen = e.pointerType === 'pen', raw = pen ? (e.pressure > 0 ? e.pressure : points.at(-4) ?? 0) : 0.5, p = pen ? respond(raw, prefs) : 0.5;
    const tilt = pen ? degrees(e) : 0;
    points.push(e.clientX - r.left, e.clientY - r.top, p, prefs.get('tilt', true) ? tilt / 90 : 0, 0, e.timeStamp - start);
    if (!pen) { info.textContent = 'Con el dedo o el ratón la presión es siempre la misma y el ancho sigue la velocidad'; return; }
    low = Math.min(low, raw); high = Math.max(high, raw);
    force.set(p, raw === p ? percent(raw) : `${percent(raw)} → ${percent(p)}`); lean.set(tilt / 90, `${Math.round(tilt)}°`);
    info.textContent = `En este trazo, de ${percent(low)} a ${percent(high)}`;
    drawGraph(raw);
  }
  function paint() {
    raf = 0;
    if (!points?.length) return;
    const k = canvas.width / (canvas.clientWidth || canvas.width), ink = app.features.ink;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (before) ctx.drawImage(before, 0, 0);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    if (ink?.path) { ctx.fillStyle = '#f1f0ee'; ctx.fill(ink.path(ink.make({ points: points.slice(), brush: 'pen', size: 7, smoothing: 0.25, unit: 1 }))); return; }
    ctx.strokeStyle = '#f1f0ee'; ctx.lineCap = 'round';
    for (let i = 6; i < points.length; i += 6) { ctx.lineWidth = 1 + points[i + 2] * 12; ctx.beginPath(); ctx.moveTo(points[i - 6], points[i - 5]); ctx.lineTo(points[i], points[i + 1]); ctx.stroke(); }
  }
  const later = () => { raf ||= requestAnimationFrame(paint); };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault(); try { canvas.setPointerCapture(e.pointerId); } catch { /* sintético */ }
    before = document.createElement('canvas'); before.width = canvas.width; before.height = canvas.height; before.getContext('2d').drawImage(canvas, 0, 0);
    points = []; start = e.timeStamp; low = 1; high = 0; add(e); later();
  });
  canvas.addEventListener('pointermove', (e) => { if (!points) return; const many = e.getCoalescedEvents?.() ?? []; for (const c of many.length ? many : [e]) add(c); later(); });
  for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { if (!points) return; cancelAnimationFrame(raf); paint(); points = null; drawGraph(); });
  for (const t of ['touchstart', 'touchmove']) canvas.addEventListener(t, (e) => e.preventDefault(), { passive: false });

  function drawGraph(mark = null) {
    const g = graph.getContext('2d'), n = graph.width, pad = 16, s = n - pad * 2, px = (v) => pad + v * s, py = (v) => n - pad - v * s;
    g.clearRect(0, 0, n, n);
    g.lineWidth = 2; g.strokeStyle = '#474745'; g.beginPath(); g.moveTo(px(0), py(0)); g.lineTo(px(1), py(1)); g.stroke();
    g.lineWidth = 5; g.lineCap = 'round'; g.strokeStyle = getComputedStyle(graph).getPropertyValue('--accent') || '#f0b6ac';
    g.beginPath(); for (let i = 0; i <= 40; i++) g.lineTo(px(i / 40), py(respond(i / 40, prefs))); g.stroke();
    if (mark != null) { g.fillStyle = '#f1f0ee'; g.beginPath(); g.arc(px(mark), py(respond(mark, prefs)), 9, 0, 7); g.fill(); }
  }
  drawGraph();
  const el = h('div.pen-test', {}, graph, h('div.pen-pad-wrap', {}, canvas,
    ui.iconButton('trash', 'Limpiar la prueba', () => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); })), h('div.pen-meters', {}, force.el, lean.el), info);
  return { el, redraw: () => drawGraph() };
}
