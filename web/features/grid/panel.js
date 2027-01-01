// Panel Precisión: filas con casilla y una zona de opciones que se despliega debajo.

export function createPanel({ ui }) {
  const { h } = ui;
  const list = h('div.precision-rows');
  const rows = new Map();
  let button = null;
  const panel = ui.panel({
    id: 'precision', title: 'Precisión', content: list, at: { right: 12, bottom: 12 }, width: 288,
    onToggle: (open) => button?.setAttribute('aria-pressed', String(open)),
  });
  button = ui.iconButton('precision', 'Precisión', () => panel.toggle(), { 'aria-pressed': String(panel.open) });
  ui.bar('end', button, 10);

  /**
   * Fila nueva. { id, order, label, get() → bool, set(bool), options?(ancla), shortcuts?: { el, sync() } }
   * Si options devuelve un Element, se despliega bajo la fila; si no, el módulo abre lo que quiera.
   * Devuelve { sync(), refresh(), remove() }.
   */
  function addRow({ id, order = 50, label, get, set, options, shortcuts }) {
    rows.get(id)?.remove();
    const toggle = ui.toggleRow(label, !!get(), (v) => { set(v); sync(); });
    const area = h('div.precision-options', { hidden: true });
    const more = options && ui.iconButton('down', `Opciones de ${label}`, () => {
      if (!area.hidden) return close();
      const el = options(more);
      if (!(el instanceof Element)) return;
      for (const r of rows.values()) if (r !== api) r.close();
      area.replaceChildren(el); area.hidden = false; more.setAttribute('aria-expanded', 'true');
      area.scrollIntoView?.({ block: 'nearest' });
    }, { 'aria-expanded': 'false' });
    const el = h('section.precision-row', { dataset: { order, row: id } }, h('div.precision-head', {}, toggle, more), shortcuts?.el, area);
    const close = () => { area.hidden = true; area.replaceChildren(); more?.setAttribute('aria-expanded', 'false'); };
    const sync = () => { toggle.setValue(!!get()); el.classList.toggle('on', !!get()); shortcuts?.sync(); };
    const api = {
      el, sync, close,
      /** Vuelve a construir las opciones si están a la vista. */
      refresh() { sync(); if (!area.hidden) { const next = options(more); if (next instanceof Element) area.replaceChildren(next); } },
      remove() { el.remove(); rows.delete(id); },
    };
    const next = [...list.children].find((c) => Number(c.dataset.order) > order);
    list.insertBefore(el, next ?? null);
    rows.set(id, api);
    sync();
    return api;
  }
  return { panel, addRow, sync: () => { for (const r of rows.values()) r.sync(); } };
}
