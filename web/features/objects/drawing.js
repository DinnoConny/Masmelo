// Conexión directa desde Objetos. Tras un arrastre se recupera la herramienta anterior.
export function installDrawing(app, { anchors, nearest, drawAnchors, connect, panel, brush }) {
  const { view, scene, tools, selection, input, commands, events, ui } = app;
  let list = [], active = null, start = null, end = null, figure, previous;
  const enabled = () => tools.active?.id === 'connector';
  const finish = () => { if (enabled()) tools.activate(previous ?? app.style.get().tool); };
  function preview(ctx) {
    if (start && end) {
      const [x, y] = view.toScreen(start.x, start.y), [u, v] = view.toScreen(end.x, end.y);
      ctx.save(); ctx.strokeStyle = brush()?.color ?? '#22201f'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(u, v);
      if (figure === 'flechas/flecha') {
        const a = Math.atan2(v - y, u - x);
        for (const s of [-0.45, 0.45]) { ctx.moveTo(u, v); ctx.lineTo(u - 14 * Math.cos(a + s), v - 14 * Math.sin(a + s)); }
      }
      ctx.stroke(); ctx.restore();
    }
    drawAnchors(ctx, list, active);
  }
  function locate(ev) {
    active = nearest(list, ev);
    end = active ?? { x: ev.x, y: ev.y };
    scene.touchOverlay();
  }
  function begin(ev) {
    locate(ev);
    start = end;
    return {
      onMove: locate,
      onCancel: finish,
      onUp(last) {
        if (!enabled() || !start) return;
        locate(last);
        const a = start, b = end;
        finish();
        if (Math.hypot(a.x - b.x, a.y - b.y) * view.zoom >= 4) connect(figure, a, b);
      },
    };
  }
  tools.register({
    id: 'connector', name: 'Conector', icon: 'obj-arrow', cursor: 'crosshair',
    uses: {}, holdable: false, onHover: locate,
    activate() { selection.clear(); list = anchors(); scene.overlay('obj-ports', preview); },
    deactivate() { start = end = active = null; list = []; scene.overlay('obj-ports', null); },
  });
  input.intercept((ev) => enabled() ? begin(ev) : null, 90);
  events.on('doc:load', finish);
  events.on('doc:change', () => { if (enabled()) { list = anchors(); scene.touchOverlay(); } });
  function activate(id) {
    if (panel.open) panel.toggle(false);
    if (!enabled()) previous = tools.active?.id;
    figure = id;
    tools.activate('connector');
    ui.toast('Arrastra entre dos puntos para conectar. Esc para cancelar.');
  }
  const group = 'Objetos';
  commands.register({ id: 'objects.arrow', title: 'Trazar una flecha', group, keys: ['a'], run: () => activate('flechas/flecha') });
  commands.register({ id: 'objects.line', title: 'Trazar una línea', group, keys: ['l'], run: () => activate('flechas/linea') });
  commands.register({ id: 'objects.cancel', title: 'Cancelar conector', group, keys: ['escape'], when: enabled, run: finish });
}
