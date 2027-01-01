// Herramientas activas y estilo (las ranuras de la rueda).

/**
 * Herramienta: {
 *   id, name, icon, menu: bool (sale en el menú de herramientas), description,
 *   uses: { size, opacity, smoothing, color } qué controles de la rueda le afectan,
 *   cursor, holdable: false para que mantener pulsado no salte a Selección,
 *   activate(), deactivate(), onDown(ev), onMove(ev), onUp(ev), onCancel(), onHover(ev)
 * }
 */
export function createTools(events) {
  const map = new Map();
  let active = null, stack = [];
  function swap(next) {
    if (next === active) return;
    active?.deactivate?.();
    active = next;
    active?.activate?.();
    events.emit('tool:change', active?.id ?? null);
  }
  return {
    register(tool) { map.set(tool.id, tool); events.emit('tools:change'); },
    get: (id) => map.get(id) ?? null,
    list: () => [...map.values()],
    get active() { return active; },
    activate(id) { stack = []; const t = map.get(id); if (t) swap(t); },
    /** Cambia de herramienta solo mientras dura el contacto (mantener pulsado, goma del lápiz). */
    pushTemporary(id) { const t = map.get(id); if (!t || t === active) return; stack.push(active); swap(t); },
    popTemporary() { if (stack.length) { const back = stack[0]; stack = []; swap(back); } },
  };
}

const slot = (tool, brush, color, size, opacity = 1, smoothing = 0.25) => ({ tool, brush, color, size, opacity, smoothing });

export const defaultSlots = () => [
  slot('brush', 'pen', '#22201f', 3),
  slot('brush', 'pencil-soft', '#4a4745', 4, 0.9, 0.2),
  slot('brush', 'fixed', '#22201f', 2),
  slot('brush', 'marker', '#f2b8a8', 26, 0.7, 0.3),
  slot('brush', 'watercolor', '#8fb5a3', 40, 0.5, 0.3),
  slot('brush', 'fill', '#e9c46a', 2, 0.8, 0.2),
  slot('slice', null, '#000000', 24, 1, 0.1),
  slot('select', null, '#22201f', 20),
];

/**
 * Ranura = { tool, brush, color, size (unidades del mundo), opacity 0..1, smoothing 0..1 }.
 * tool 'brush' usa brush; las demás herramientas lo dejan en null.
 * Evento 'style:change' con la ranura activa.
 */
export function createStyle({ prefs, events, tools }) {
  let slots = prefs.get('slots', null) ?? defaultSlots();
  // Las versiones anteriores guardaban la goma como pincel en cada dispositivo.
  slots = slots.map((s) => s.tool === 'mask' || s.brush?.startsWith('mask')
    ? { ...s, tool: 'slice', brush: null } : s);
  for (const key of ['penEraser', 'penButton', 'holdAction', 'fingerAction']) {
    if (prefs.get(key) === 'mask') prefs.set(key, 'slice');
  }
  let index = slots[prefs.get('slot', 0)] ? prefs.get('slot', 0) : 0;
  const current = () => slots[index];
  const persist = () => { prefs.set('slots', slots); prefs.set('slot', index); events.emit('style:change', current()); };
  const sync = () => { if (tools.active?.id !== current().tool) tools.activate(current().tool); };
  // Cambiar color o grosor no cierra una herramienta abierta por su cuenta (Texto sin ranura, Mano…).
  const picks = (patch) => 'tool' in patch || 'brush' in patch;
  return {
    get slots() { return slots; }, get index() { return index; },
    get: current,
    select(i) { if (slots[i]) { index = i; sync(); persist(); } },
    /** Cambia la ranura activa: set({ color: '#…' }). */
    set(patch) { slots = slots.map((s, i) => (i === index ? { ...s, ...patch } : s)); if (picks(patch)) sync(); persist(); },
    setSlot(i, patch) { slots = slots.map((s, j) => (j === i ? { ...s, ...patch } : s)); if (i === index && picks(patch)) sync(); persist(); },
    reset() { slots = defaultSlots(); index = 0; sync(); persist(); },
    sync,
  };
}

/** Selección compartida: qué elementos están elegidos. La interacción vive en features/selection. */
export function createSelection({ doc, events }) {
  let ids = new Set();
  const set = (next) => {
    const clean = new Set([...next].filter((id) => { const item = doc.get(id); return item && !item.brush?.startsWith('mask'); }));
    if (clean.size === ids.size && [...clean].every((id) => ids.has(id))) return;
    ids = clean;
    events.emit('selection:change', [...ids]);
  };
  events.on('doc:change', () => { if (ids.size) set(ids); });
  events.on('doc:load', () => set([]));
  return {
    get ids() { return [...ids]; }, get size() { return ids.size; },
    has: (id) => ids.has(id),
    items: () => [...ids].map(doc.get).filter(Boolean),
    set, clear: () => set([]),
    add: (more) => set([...ids, ...more]),
    remove: (less) => { const s = new Set(ids); for (const id of less) s.delete(id); set(s); },
  };
}
