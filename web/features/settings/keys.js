// Atajos de teclado: texto legible, conflictos y el editor de la pestaña Atajos.

const KEY_NAMES = {
  ctrl: 'Ctrl', alt: 'Alt', shift: 'Mayús', space: 'Espacio', tab: 'Tab', escape: 'Esc', enter: 'Intro', delete: 'Supr',
  backspace: 'Retroceso', pageup: 'Re Pág', pagedown: 'Av Pág', home: 'Inicio', end: 'Fin', insert: 'Insert',
  arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→',
};
/** 'ctrl+shift+n' → 'Ctrl + Mayús + N'. El signo + también puede ser la tecla. */
export function prettyKey(combo) {
  const plus = combo === '+' || combo.endsWith('++');
  const parts = (plus ? combo.slice(0, -1) : combo).split('+').filter(Boolean);
  if (plus) parts.push('+');
  return parts.map((p) => KEY_NAMES[p] ?? (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join(' + ');
}
/** Teclas repetidas: Map(combo → [id, …]). Si todas dependen del contexto (when), conviven. */
export function findConflicts(list, keysOf) {
  const uses = new Map();
  for (const c of list) for (const k of keysOf(c)) uses.set(k, [...(uses.get(k) ?? []), c.id]);
  const always = new Set(list.filter((c) => !c.when).map((c) => c.id));
  return new Map([...uses].filter(([, ids]) => ids.length > 1 && ids.some((id) => always.has(id))));
}
/** Asigna un atajo a una orden y se lo quita a las demás. Devuelve el nuevo prefs.keys. */
export function assignKey(custom, list, keysOf, id, combo) {
  const next = { ...custom };
  for (const c of list) if (c.id !== id && keysOf(c).includes(combo)) next[c.id] = keysOf(c).filter((k) => k !== combo);
  next[id] = [combo];
  return next;
}
const plain = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function createKeyEditor(app) {
  const { ui, commands, prefs } = app;
  const { h } = ui;
  const custom = () => prefs.get('keys', {});
  let stopRecording = null, query = '';

  function record(button, id, refresh) {
    stopRecording?.();
    button.classList.add('recording'); button.textContent = 'Pulsa una tecla';
    const end = () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', cancel, true); stopRecording = null; refresh(); };
    const cancel = () => end();
    async function onKey(e) {
      e.preventDefault(); e.stopPropagation();
      if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead'].includes(e.key)) return;
      if (e.key === 'Escape') { end(); return; }
      const combo = commands.normalize(e), list = commands.list();
      end();
      const taken = list.filter((c) => c.id !== id && commands.keysOf(c).includes(combo));
      if (taken.length && !await ui.confirm('Atajo en uso', `${prettyKey(combo)} ya es «${taken.map((c) => c.title).join('», «')}». ¿Quieres cambiarlo?`, 'Cambiar')) return;
      prefs.set('keys', assignKey(custom(), list, commands.keysOf, id, combo));
      refresh();
    }
    stopRecording = end;
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => stopRecording === end && document.addEventListener('pointerdown', cancel, true));
  }

  return function render() {
    const body = h('div.keys-list');
    const refresh = () => {
      const list = commands.list().filter((c) => c.title), conflicts = findConflicts(list, commands.keysOf), q = plain(query);
      const groups = new Map();
      for (const c of list) {
        const keys = commands.keysOf(c);
        if (q && !plain(`${c.title} ${c.group ?? ''} ${keys.map(prettyKey).join(' ')}`).includes(q)) continue;
        const g = c.group ?? 'Otros';
        groups.set(g, [...(groups.get(g) ?? []), c]);
      }
      body.replaceChildren(...[...groups].map(([name, cmds]) => h('section', {}, h('h3', {}, name), cmds.map((c) => {
        const keys = commands.keysOf(c), changed = c.id in custom();
        const clash = keys.flatMap((k) => conflicts.get(k) ?? []).filter((id) => id !== c.id);
        const edit = h('button.key-chip', { type: 'button', title: 'Cambiar el atajo', 'aria-label': `Atajo de ${c.title}: ${keys.map(prettyKey).join(', ') || 'ninguno'}` }, keys.length ? keys.map(prettyKey).join('  ·  ') : 'Sin atajo');
        if (!keys.length) edit.classList.add('empty');
        edit.onclick = () => record(edit, c.id, refresh);
        return h('div.key-row', { class: clash.length ? 'clash' : '' },
          h('span.grow', {}, c.title, clash.length > 0 && h('small', {}, `Coincide con «${[...new Set(clash)].map((id) => commands.get(id).title).join('», «')}»`)),
          edit,
          changed ? ui.iconButton('undo', `Restablecer ${c.title}`, () => { const next = custom(); const { [c.id]: _, ...rest } = next; prefs.set('keys', rest); refresh(); })
            : keys.length ? ui.iconButton('close', `Quitar el atajo de ${c.title}`, () => { prefs.set('keys', { ...custom(), [c.id]: [] }); refresh(); }) : h('span.key-gap'));
      }))));
      if (!groups.size) body.append(h('p.muted', {}, 'Ninguna orden coincide.'));
    };
    const search = h('input.field', { type: 'search', placeholder: 'Buscar una orden o una tecla', 'aria-label': 'Buscar atajos', value: query, oninput: () => { query = search.value; refresh(); } });
    refresh();
    return h('div.keys', {}, h('div.keys-head', {}, search,
      h('button.btn', { type: 'button', onclick: async () => { if (await ui.confirm('Restablecer atajos', 'Todos los atajos vuelven a los de fábrica.', 'Restablecer')) { prefs.set('keys', {}); refresh(); } } }, 'Restablecer')), body);
  };
}
