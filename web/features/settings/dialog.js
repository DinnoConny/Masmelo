// Ventana de Ajustes: pestañas y secciones que pueden añadir otros módulos.
// Es una superficie propia, no un <dialog> modal, para que el selector de color y los menús queden encima.

const plain = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const TABS = ['Lienzo', 'Interacción', 'Lápiz', 'Atajos', 'Aplicación', 'Ayuda'];

export function createDialog({ ui, root, prefs }) {
  const { h } = ui;
  const sections = new Map(), labels = new Map(TABS.map((t) => [plain(t), t]));
  let host = null, current = 'lienzo', before = null;

  const tabs = h('div.settings-tabs', { role: 'tablist', 'aria-label': 'Ajustes' }), body = h('div.settings-body', { role: 'tabpanel' });

  // Repintar quita el control enfocado: el foco vuelve a la ventana para que Esc y los atajos sigan bien.
  const keepFocus = () => { if (host && (!document.activeElement || document.activeElement === document.body)) (tabs.querySelector('.on') ?? host.firstChild).focus({ preventScroll: true }); };
  function renderTabs() {
    tabs.replaceChildren(...[...labels].map(([id, label]) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(id === current), tabIndex: id === current ? 0 : -1, class: id === current ? 'on' : '',
      onclick: () => select(id),
      onkeydown: (e) => {
        const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!dir) return;
        e.preventDefault();
        const ids = [...labels.keys()]; select(ids[(ids.indexOf(id) + dir + ids.length) % ids.length]); tabs.querySelector('.on').focus();
      },
    }, label)));
    keepFocus();
  }
  function renderBody() {
    const list = [...sections.values()].filter((s) => s.tab === current).sort((a, b) => a.order - b.order);
    const top = body.scrollTop;
    body.replaceChildren(...list.map((s) => {
      let content;
      try { content = s.render(); } catch (err) { console.error(`[ajustes ${s.id}]`, err); content = h('p.muted', {}, 'Esta sección no se pudo mostrar.'); }
      return h('section.settings-section', { dataset: { section: s.id } }, s.title && h('h3', {}, s.title), content);
    }));
    body.scrollTop = top;
    keepFocus();
  }
  function select(id) {
    if (!labels.has(id)) return;
    if (id !== current) body.scrollTop = 0;
    current = id; prefs.set('settings.tab', id);
    if (host) { renderTabs(); renderBody(); }
  }

  function open(tab) {
    const id = plain(tab ?? prefs.get('settings.tab', 'lienzo'));
    current = labels.has(id) ? id : 'lienzo';
    if (!host) {
      ui.closeRightPanels();
      before = document.activeElement;
      ui.closePopover();
      const card = h('div.settings-card', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ajustes', tabIndex: -1 },
        h('div.dialog-head', {}, h('h2', {}, 'Ajustes'), h('span.grow'), ui.iconButton('close', 'Cerrar', close)), h('div.settings-main', {}, tabs, body));
      host = h('div.settings', { 'data-ui': '', onpointerdown: (e) => { if (e.target === host) close(); }, onkeydown: onKey }, card);
      root.append(host);
      window.addEventListener('keydown', stray, true);
      card.focus();
    }
    renderTabs(); renderBody();
    tabs.querySelector('.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  function close() {
    if (!host) return;
    window.removeEventListener('keydown', stray, true);
    host.remove(); host = null;
    body.replaceChildren();
    before?.focus?.();
  }
  // Foco perdido en la página: la ventana sigue siendo la dueña del teclado.
  const stray = (e) => { if (host.querySelector('.recording')) return; if (e.target === document.body || e.target === document.documentElement) onKey(e); };
  // Las teclas no llegan a los atajos del lienzo mientras la ventana está abierta.
  function onKey(e) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const all = [...host.querySelectorAll('button, input, select, a[href], [tabindex="0"]')].filter((el) => !el.disabled && el.tabIndex >= 0 && el.offsetParent);
    const first = all[0], last = all[all.length - 1];
    if (e.shiftKey && (document.activeElement === first || !host.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  return {
    open, close,
    get isOpen() { return !!host; },
    /** { id, tab, order, title?, render() → nodo }. Repetir un id lo sustituye. Devuelve cómo quitarla. */
    addSection({ id, tab = 'Aplicación', order = 50, title = '', render }) {
      const key = plain(tab);
      if (!labels.has(key)) labels.set(key, tab);
      sections.set(id, { id, tab: key, order, title, render });
      if (host) { renderTabs(); if (key === current) renderBody(); }
      return () => { sections.delete(id); if (host) renderBody(); };
    },
    /** Vuelve a pintar la pestaña abierta (todas o solo si es tab). */
    refresh(tab) { if (host && (!tab || plain(tab) === current)) renderBody(); },
  };
}
