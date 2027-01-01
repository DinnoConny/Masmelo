// Accesos para lápiz y pantalla táctil. Solo se muestran las herramientas instaladas.
export function installShortcuts(app) {
  const { ui, style, tools, events, commands, selection } = app, { h } = ui;
  const choices = [
    { id: 'edit', command: 'selection.pen', label: 'Editar', icon: 'sel-pen' },
    { id: 'text', command: 'tool.text', label: 'Texto', icon: 'text' },
  ].filter(({ command }) => commands.get(command));
  if (!choices.length) return;

  const isBrush = (slot) => slot?.tool === 'brush' && !slot.brush?.startsWith('mask');
  let previous = style.index;
  events.on('style:change', (slot) => { if (isBrush(slot)) previous = style.index; });

  function toggle({ id, command }) {
    if (app.input.busy) return;
    ui.closeRightPanels();
    ui.closePopover();
    app.features.color?.close?.();
    if (tools.active?.id === id) {
      selection.clear();
      const index = isBrush(style.slots[previous]) ? previous : style.slots.findIndex(isBrush);
      if (index >= 0) style.select(index);
      else style.select(style.slots.findIndex((s) => s.tool !== id));
      return;
    }
    const item = id === 'text' && selection.size === 1 ? selection.items()[0] : null;
    if (id === 'text') selection.clear();
    if (commands.run(command) && item?.type === 'text') app.features.text?.edit?.(item.id);
  }

  const buttons = choices.map((choice) => {
    const button = ui.iconButton(choice.icon, choice.label, () => toggle(choice));
    button.append(h('span.w-shortcut-label', {}, choice.label));
    return button;
  });
  ui.bar('end', h('div.w-shortcuts', { role: 'group', 'aria-label': 'Edición' }, buttons), 35);

  const sync = () => choices.forEach(({ id, command }, i) => {
    const active = tools.active?.id === id;
    const c = commands.get(command), key = commands.keysOf(c)[0];
    buttons[i].setAttribute('aria-pressed', String(active));
    buttons[i].title = active ? 'Volver al pincel' : c.title + (key ? ` (${key.toUpperCase()})` : '');
  });
  events.on('tool:change', sync);
  events.on('prefs:change', ({ key }) => { if (key === 'keys' || key === '*') sync(); });
  sync();
}
