// Pintado de la guía sobre el lienzo, en coordenadas de pantalla.

const ROSE = '#d9776a', SOFT = '#f0b6ac', HALO = 'rgba(255,255,255,.75)', FAINT = 'rgba(255,255,255,.3)';

/** view: { toScreen, w, h }. shape: { type, corners, circle?, oval?, tails, handles, lock }, todo en el mundo. */
export function paintGuide(ctx, view, shape, held) {
  const S = (p) => view.toScreen(...p);
  const double = (trace, width = 1.75, halo = HALO) => {
    for (const [w, c] of [[width + 2.5, halo], [width, ROSE]]) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); trace(); ctx.stroke(); }
  };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  const reach = Math.hypot(view.w, view.h);
  ctx.setLineDash([2, 8]);
  for (const [from, dir] of shape.tails) {
    const a = S(from), b = S([from[0] + dir[0], from[1] + dir[1]]), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const far = reach + Math.hypot(a[0] - view.w / 2, a[1] - view.h / 2);
    if (far > 20000) continue;
    double(() => { ctx.moveTo(...a); ctx.lineTo(a[0] + ((b[0] - a[0]) / l) * far, a[1] + ((b[1] - a[1]) / l) * far); }, 1.25, FAINT);
  }
  ctx.setLineDash([]);

  const turn = shape.handles.find((k) => k.kind === 'turn'), move = shape.handles.find((k) => k.kind === 'move');
  ctx.setLineDash([2, 4]);
  for (const k of [...shape.handles.filter((h) => h.kind === 'size'), { at: move.at, x: move.x, y: move.y }, { at: turn.at, x: turn.x, y: turn.y }]) {
    const a = S(k.at), b = S([k.x, k.y]);
    double(() => { ctx.moveTo(...a); ctx.lineTo(...b); }, 1, FAINT);
  }
  ctx.setLineDash([]);

  const line = shape.line.map(S);
  double(() => { line.forEach((p) => ctx.lineTo(...p)); if (shape.closed) ctx.closePath(); });

  for (const k of shape.handles) {
    const [x, y] = S([k.x, k.y]), on = held === k.id;
    disc(ctx, x, y, k.kind === 'size' ? 8 : 13, on || (k.kind === 'move' && shape.lock) ? SOFT : '#ffffff');
    ctx.strokeStyle = ROSE; ctx.lineWidth = 1.75; ctx.stroke();
    if (k.kind === 'size') continue;
    ctx.strokeStyle = '#33201c'; ctx.lineWidth = 1.6; ctx.beginPath();
    if (k.kind === 'move') { ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6); }
    else { ctx.arc(x, y, 5.5, -0.5, 4); ctx.moveTo(x + 5.6, y - 6.4); ctx.lineTo(x + 5, y - 2.6); ctx.lineTo(x + 1.2, y - 3.2); }
    ctx.stroke();
  }
}
function disc(ctx, x, y, r, fill) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 1;
  ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.restore();
}
