// Imágenes de los elementos. El id es el SHA-256 del contenido: la misma imagen se guarda una vez.
// features/gallery conecta el almacén real con setBackend({ save(id, blob), load(id) → Blob|null }).
//
// Decodificada, una hoja A4 ocupa ~14 MB: se conservan las últimas usadas hasta un tope de bytes.

const MB = 1024 * 1024;
const GRACE = 5000;          // ms: lo recién dibujado no se suelta, aunque lo visible pase del tope
const HOLD = 120000;         // ms que ready() protege lo que va a usar una exportación

/** limits: { budget (bytes), grace, hold } */
export function createAssets(events, limits) {
  const { budget, grace, hold } = { budget: (matchMedia('(pointer: coarse)').matches ? 128 : 256) * MB, grace: GRACE, hold: HOLD, ...limits };
  const blobs = new Map();           // solo lo que el almacén aún no ha confirmado
  const bitmaps = new Map();         // id → { bmp, bytes, until }, de la menos usada a la más reciente
  const held = new Map();            // id → hasta cuándo lo protege ready()
  const loading = new Map(), failed = new Map();
  const awaitingPaint = new Set();   // una notificación por recurso, aunque ready() haya iniciado la carga
  let backend = null, total = 0;

  async function idOf(blob) {
    const buf = await blob.arrayBuffer();
    if (crypto.subtle) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
      return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // Sin HTTPS no hay crypto.subtle: dos FNV de 64 bits dan un id estable suficiente.
    const bytes = new Uint8Array(buf);
    const fnv = (seed) => { let h = seed; for (const b of bytes) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n); return h.toString(16).padStart(16, '0'); };
    return fnv(0xcbf29ce484222325n) + fnv(0x84222325cbf29ce4n);
  }
  const getBlob = async (id) => blobs.get(id) ?? (await backend?.load(id)) ?? null;

  /** Devuelve la imagen y la marca como recién usada. */
  function use(id) {
    const e = bitmaps.get(id);
    if (!e) return null;
    e.until = Math.max(e.until, performance.now() + grace);
    bitmaps.delete(id); bitmaps.set(id, e);
    return e.bmp;
  }
  function store(id, bmp) {
    if (bitmaps.has(id)) bmp.close();
    else { const bytes = bmp.width * bmp.height * 4; bitmaps.set(id, { bmp, bytes, until: 0 }); total += bytes; }
    const out = use(id);
    trim();
    return out;
  }
  function trim() {
    const now = performance.now();
    for (const [id, e] of bitmaps) {
      if (total <= budget) return;
      if (e.until > now || held.get(id) > now) continue;
      bitmaps.delete(id); held.delete(id); total -= e.bytes; e.bmp.close();
    }
  }
  /** Una sola carga por imagen, aunque la pidan el lienzo y una exportación a la vez. */
  function load(id) {
    if (bitmaps.has(id)) return Promise.resolve(use(id));
    if (!loading.has(id)) {
      loading.set(id, getBlob(id).then((b) => (b ? createImageBitmap(b) : null)).then((bmp) => bmp && store(id, bmp)).finally(() => loading.delete(id)));
    }
    return loading.get(id);
  }
  /** ImageBitmap si ya está listo; si no, null y lo carga. Al terminar emite 'asset:ready'. No guardarlo: puede soltarse. */
  function bitmap(id) {
    const ready = use(id);
    if (ready || awaitingPaint.has(id) || performance.now() < (failed.get(id) ?? 0)) return ready;
    awaitingPaint.add(id);
    const missed = () => failed.set(id, performance.now() + 5000);
    load(id).then((bmp) => { if (bmp) { failed.delete(id); events.emit('asset:ready', id); } else missed(); })
      .catch((err) => { missed(); console.error('[imagen]', id, err); })
      .finally(() => awaitingPaint.delete(id));
    return null;
  }
  return {
    /** Guarda una imagen y devuelve { id, width, height }. */
    async put(blob) {
      const id = await idOf(blob);
      const bmp = use(id) ?? store(id, await createImageBitmap(blob)), size = { id, width: bmp.width, height: bmp.height };
      blobs.set(id, blob);
      if (backend) { await backend.save(id, blob); blobs.delete(id); }
      return size;
    },
    bitmap, blob: getBlob,
    /** Espera a que las imágenes estén listas y las protege un rato. Devuelve una función para soltarlas antes. */
    async ready(ids) {
      let until = 0;
      const keep = () => { until = performance.now() + hold; for (const id of ids) held.set(id, until); };
      keep(); await Promise.all(ids.map(load)); keep();
      return () => { for (const id of ids) if (held.get(id) === until) held.delete(id); trim(); };
    },
    setBackend(b) { backend = b; },
    get bytes() { return total; },
  };
}
