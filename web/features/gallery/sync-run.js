// Arranque de las pruebas con servidor. La CSP real no deja scripts en línea ni otros orígenes,
// así que el resultado se deja en el propio servidor de prueba y dev.py lo recoge.
const logs = [], real = console.error;
console.error = (...a) => { logs.push('consola: ' + a.map((x) => x?.stack ?? String(x)).join(' ')); real(...a); };
document.addEventListener('securitypolicyviolation', (e) => logs.push(`FALLA CSP ${e.violatedDirective} ${e.blockedURI}`));
let text;
try { await import('./sync.test.js'); text = [...await (await import('../../tests/harness.js')).run(), ...logs].join('\n'); }
catch (e) { text = 'FALLA al cargar\n' + (e.stack ?? e); }
await fetch('/api/kv/resultado', { method: 'PUT', body: JSON.stringify({ value: text }) });
document.querySelector('#out').textContent = text;
