import { test, assert, eq, mount, wait } from '../../tests/harness.js';
import { createRecorder, num, FIELDS } from './recorder.js';

const fire = (el, name, o = {}) => el.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'pen', buttons: 1, pressure: 0.4, clientX: 300, clientY: 300, ...o }));

test('registra en crudo, con tope, y deja de escuchar', () => {
  eq([num(NaN), num(undefined), num(null), num(1.23456)], ['NaN', 'undefined', 'null', 1.235]);
  const rec = createRecorder(() => true, 2);
  rec.start(); fire(document.body, 'pointerdown'); fire(document.body, 'pointermove', { pointerType: 'touch' }); fire(document.body, 'pointerup'); rec.stop(); fire(document.body, 'pointermove');
  eq(rec.rows.map((r) => [r[0], r[3]]), [['pd', 'pen'], ['pm', 'touch']]); eq(rec.dropped, 1); eq(rec.rows[0].length, FIELDS.pointer.length);
});
test('hoja de prueba: se abre, envía y se cierra; si falla, conserva el registro', async () => {
  const app = await mount(['settings', 'penlog']), real = window.fetch, sent = [];
  let ok = false;
  window.fetch = async (url, o) => { sent.push([url, o.method, JSON.parse(o.body)]); return new Response('{}', { status: ok ? 200 : 500 }); };
  const error = console.error; console.error = () => {};
  try {
    app.commands.run('penlog.open');
    const el = app.root.querySelector('.penlog'), send = el.querySelector('.penlog-foot').lastChild, pad = el.querySelector('canvas');
    send.click(); eq(sent.length, 0);
    fire(pad, 'pointerdown'); fire(pad, 'pointermove', { clientX: 400 }); fire(pad, 'pointerup', { clientX: 400 });
    send.click(); await wait(50); assert(app.features.penlog.isOpen, 'tras un fallo sigue abierta');
    ok = true; send.click(); await wait(50); assert(!app.features.penlog.isOpen);
    const [url, method, { value }] = sent[1];
    eq([url, method], ['/api/kv/pen-log', 'PUT']); eq(value.rows.filter((r) => r[0][0] === 'p' && r.at(-1)).map((r) => r[0]), ['pd', 'pm', 'pu']); assert(value.userAgent && value.screen.length === 2);
  } finally { window.fetch = real; console.error = error; app.destroy(); }
});
