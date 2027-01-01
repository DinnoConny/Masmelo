"""Borde HTTP: rutas, límites, seguridad y transmisión. La lógica vive en los demás módulos."""
import errno, gzip, json, queue, re, sqlite3, sys, threading, time, traceback, zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from . import backups, folders as folders_mod, kv as kv_mod
from .assets import LIMIT as ASSET_LIMIT, Assets, image_type
from .db import dumps
from .drawings import Drawings
from .errors import ApiError, NotFound, TooLarge

BODY_LIMIT = 12 * 1024 * 1024          # JSON ya descomprimido; en memoria ocupa unas diez veces más
THUMB_LIMIT = 2 * 1024 * 1024
LOCAL = {"localhost", "127.0.0.1", "[::1]"}
CSP = "; ".join((
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:",
    "font-src 'self' blob: data:", "connect-src 'self' blob: data:", "worker-src 'self' blob:", "media-src 'self' blob:",
    "manifest-src 'self'", "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'", "object-src 'none'"))
SECURITY = {
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin",
}


class App:
    """Reúne los servicios. La usan el borde HTTP y las pruebas."""

    def __init__(self, db, hub, data_dir, static, origins=()):
        self.db, self.hub, self.static = db, hub, static
        self.drawings = Drawings(db, hub)
        self.folders = folders_mod.Folders(db, hub)
        self.kv = kv_mod.KeyValue(db, hub)
        self.assets = Assets(data_dir / "assets")
        self.origins = {o.rstrip("/").lower() for o in origins if o}
        self.hosts = {urlsplit(o).netloc for o in self.origins}
        self.closing = threading.Event()
        self.big = threading.Semaphore(1)          # cuerpos grandes de uno en uno: la memoria es poca


class ChunkWriter:
    """Escribe en trozos HTTP/1.1. Sirve también como archivo de salida para zipfile y gzip."""

    def __init__(self, wfile):
        self.wfile, self.buffer, self.size = wfile, [], 0

    def write(self, data):
        data = bytes(data)
        self.buffer.append(data)
        self.size += len(data)
        if self.size >= 64 * 1024:
            self.flush()
        return len(data)

    def flush(self):
        if self.size:
            self.wfile.write(b"%x\r\n%s\r\n" % (self.size, b"".join(self.buffer)))
            self.buffer, self.size = [], 0

    def end(self):
        self.flush()
        self.wfile.write(b"0\r\n\r\n")


ROUTES = []
DID = r"/api/drawings/([^/]+)"


def route(method, pattern):
    def add(fn):
        ROUTES.append((method, re.compile(pattern + r"\Z"), fn))
        return fn
    return add


@route("GET", "/api/health")
def health(h):
    h.json({"app": "masmelo", "epoch": h.app.db.epoch, "time": int(time.time() * 1000)})


@route("GET", "/api/drawings")
def drawings_list(h):
    h.json({"epoch": h.app.db.epoch, "drawings": h.app.drawings.list(), "folders": h.app.folders.list(), "purged": h.app.drawings.purged()})


@route("POST", "/api/drawings")
def drawings_create(h):
    h.json(h.app.drawings.create(h.body()), 201)


@route("GET", DID)
def drawings_get(h, did):
    h.stream_json(h.app.drawings.full(did))


@route("GET", DID + "/changes")
def drawings_changes(h, did):
    h.stream_json(h.app.drawings.changes(did, h.number("since", 0)))


@route("PATCH", DID)
def drawings_patch(h, did):
    h.json(h.app.drawings.patch(did, h.body()))


@route("DELETE", DID)
def drawings_delete(h, did):
    h.json(h.app.drawings.trash(did, permanent=h.query.get("permanent") == "1"))


@route("POST", DID + "/duplicate")
def drawings_duplicate(h, did):
    h.json(h.app.drawings.duplicate(did, h.body()), 201)


@route("GET", DID + "/versions")
def versions_list(h, did):
    h.json(h.app.drawings.versions(did))


@route("GET", DID + r"/versions/(\d{1,15})")
def versions_get(h, did, vid):
    data = h.app.drawings.version(did, int(vid))
    if h.accepts_gzip():
        h.send(200, data, "application/json", {"Content-Encoding": "gzip"})
    else:
        h.send(200, gzip.decompress(data), "application/json")


@route("POST", DID + r"/versions/(\d{1,15})/restore")
def versions_restore(h, did, vid):
    h.json(h.app.drawings.restore(did, int(vid), as_copy=bool(h.body().get("copy"))))


@route("PUT", DID + "/thumb")
def thumb_put(h, did):
    data = h.raw(THUMB_LIMIT)
    kind = image_type(data[:32])
    if kind not in ("image/png", "image/webp", "image/jpeg"):
        raise ApiError("miniatura no válida", 415)
    h.json(h.app.drawings.put_thumb(did, data, kind, h.number("rev", 0)))


@route("GET", DID + "/thumb")
def thumb_get(h, did):
    t = h.app.drawings.get_thumb(did)
    h.picture(t["type"], f'"t{t["rev"]}"', "private, no-cache", t["data"])


@route("GET", "/api/folders")
def folders_list(h):
    h.json(h.app.folders.list())


@route("POST", "/api/folders")
def folders_create(h):
    body = h.body()
    h.json(h.app.folders.save(body.get("id"), body, create=True), 201)


@route("PATCH", r"/api/folders/([^/]+)")
def folders_patch(h, fid):
    h.json(h.app.folders.save(fid, h.body()))


@route("DELETE", r"/api/folders/([^/]+)")
def folders_delete(h, fid):
    h.json(h.app.folders.delete(fid))


@route("PUT", r"/api/assets/([^/]+)")
def assets_put(h, aid):
    length = h.length()
    if length > ASSET_LIMIT:
        raise TooLarge("la imagen pasa de 60 MB")
    h.reading = True
    out = h.app.assets.put(aid, h.rfile, length)
    h.unread = False
    h.json(out, 201)


@route("GET", r"/api/assets/([^/]+)")
def assets_get(h, aid):
    f, kind, size = h.app.assets.open(aid)
    with f:
        h.picture(kind, f'"{aid}"', "private, max-age=31536000, immutable", f, size)


@route("GET", r"/api/kv/([^/]+)")
def kv_get(h, key):
    h.json(h.app.kv.get(key))


@route("PUT", r"/api/kv/([^/]+)")
def kv_put(h, key):
    h.json(h.app.kv.put(key, h.body()))


@route("GET", "/api/backup")
def backup(h):
    h.start(200, "application/zip", {"Content-Disposition": f'attachment; filename="masmelo-{time.strftime("%Y-%m-%d")}.zip"',
                                     "Cache-Control": "no-store", "Transfer-Encoding": "chunked"})
    if h.command == "HEAD":
        return
    out = ChunkWriter(h.wfile)
    backups.write_zip(out, h.app.db, h.app.drawings, h.app.assets, h.app.assets.tmp)
    out.end()


@route("GET", "/api/events")
def events(h):
    if h.command == "HEAD":
        raise ApiError("método no permitido", 405)
    q = h.app.hub.join()
    if q is None:
        raise ApiError("demasiadas conexiones abiertas", 503)
    try:
        h.close_connection = True
        h.start(200, "text/event-stream", {"Cache-Control": "no-store", "X-Accel-Buffering": "no", "Connection": "close"})
        h.wfile.write(b"retry: 3000\n\n: hola\n\n")
        h.wfile.flush()
        while not h.app.closing.is_set():
            try:
                e = q.get(timeout=20)
            except queue.Empty:
                if q not in h.app.hub.listeners:
                    return
                h.wfile.write(b": .\n\n")          # latido: descubre conexiones muertas
                h.wfile.flush()
                continue
            if e["type"] == "bye":
                return
            h.wfile.write(f"data: {dumps(e)}\n\n".encode())
            h.wfile.flush()
    finally:
        h.app.hub.leave(q)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "Masmelo", ""
    timeout = 75
    wbufsize = 64 * 1024
    disable_nagle_algorithm = True

    @property
    def app(self):
        return self.server.app

    def handle_one(self):
        self.started = self.reading = self.holding = False
        self.unread = self.headers.get("Content-Length", "0") != "0" or "Transfer-Encoding" in self.headers
        try:
            if "Transfer-Encoding" in self.headers:
                raise ApiError("hace falta Content-Length", 411)
            try:
                url = urlsplit(self.path)
            except ValueError:
                raise ApiError("dirección mal formada") from None
            self.query = {k: v[-1] for k, v in parse_qs(url.query).items()}
            self.guard(url.path)
            if url.path.startswith("/api/"):
                self.dispatch(url.path)
            elif self.command in ("GET", "HEAD"):
                self.static(url.path)
            else:
                raise ApiError("método no permitido", 405)
        except ApiError as err:
            self.drain()
            self.fail(err.status, str(err))
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception as err:
            traceback.print_exc(file=sys.stderr)
            full = getattr(err, "sqlite_errorcode", None) == sqlite3.SQLITE_FULL or getattr(err, "errno", None) == errno.ENOSPC
            self.fail(507, "no queda espacio en el servidor") if full else self.fail(500, "error interno")
        finally:
            if self.holding:
                self.app.big.release()
            if self.unread:
                self.close_connection = True

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = handle_one

    # Seguridad -------------------------------------------------------------

    def guard(self, path):
        """Solo la propia aplicación: nada de otros sitios ni de dominios que apunten aquí (DNS rebinding)."""
        host = (self.headers.get("Host") or "").lower()
        name = re.sub(r":\d+\Z", "", host)
        if name not in LOCAL and host not in self.app.hosts:
            raise ApiError("dirección no permitida", 403)
        if not path.startswith("/api/"):
            return
        origin = self.headers.get("Origin")
        if origin is not None:
            o = origin.lower()
            if not (o in self.app.origins or (name in LOCAL and o in (f"http://{host}", f"https://{host}"))):
                raise ApiError("origen no permitido", 403)
        if (self.headers.get("Sec-Fetch-Site") or "none") not in ("same-origin", "none"):
            raise ApiError("petición de otro sitio", 403)

    def dispatch(self, path):
        method = "GET" if self.command == "HEAD" else self.command
        known = False
        for m, pattern, fn in ROUTES:
            match = pattern.match(path)
            if match:
                known = True
                if m == method:
                    return fn(self, *match.groups())
        raise ApiError("método no permitido", 405) if known else NotFound("no existe esa ruta")

    # Cuerpo ----------------------------------------------------------------

    def length(self):
        value = self.headers.get("Content-Length")
        if value is None or not re.match(r"[0-9]{1,12}\Z", value):
            raise ApiError("hace falta Content-Length", 411)
        return int(value)

    def drain(self):
        """Lee y descarta un cuerpo rechazado: si no, el cliente ve un corte de red en vez del motivo."""
        if not self.unread or self.reading or "Transfer-Encoding" in self.headers:
            return
        try:
            left, end = self.length(), time.monotonic() + 10
            if left > 64 * 1024 * 1024:
                return
            while left and time.monotonic() < end:
                chunk = self.rfile.read1(min(left, 256 * 1024))
                if not chunk:
                    return
                left -= len(chunk)
            self.unread = left > 0
        except (ApiError, OSError):
            pass

    def raw(self, limit):
        n = self.length()
        if n > limit:
            raise TooLarge("la petición es demasiado grande")
        self.reading = True
        data = self.rfile.read(n)
        if len(data) != n:
            raise ApiError("la petición llegó incompleta")
        self.unread = False
        return data

    def body(self):
        n = self.length()
        if n == 0:
            return {}
        encoding = (self.headers.get("Content-Encoding") or "identity").lower()
        if encoding not in ("identity", "gzip"):
            raise ApiError("codificación no admitida", 415)
        data = self.raw(BODY_LIMIT)
        if n > 64 * 1024:                    # se suelta al terminar la petición, cuando la memoria ya está libre
            self.app.big.acquire()
            self.holding = True
        if encoding == "gzip":
            try:
                z = zlib.decompressobj(31)
                data = z.decompress(data, BODY_LIMIT + 1)
            except zlib.error as err:
                raise ApiError("gzip no válido") from err
            if len(data) > BODY_LIMIT:
                raise TooLarge("la petición es demasiado grande al descomprimirla")
            if not z.eof:
                raise ApiError("gzip incompleto")
        try:
            out = json.loads(data)
        except (ValueError, RecursionError) as err:
            raise ApiError("JSON no válido") from err
        if not isinstance(out, dict):
            raise ApiError("se esperaba un objeto JSON")
        return out

    def number(self, key, default):
        value = self.query.get(key)
        if value is None:
            return default
        if not re.match(r"[0-9]{1,15}\Z", value):
            raise ApiError(f"{key} no válido")
        return int(value)

    # Respuesta -------------------------------------------------------------

    def accepts_gzip(self):
        return "gzip" in (self.headers.get("Accept-Encoding") or "").lower()

    def start(self, status, kind, headers):
        self.started = True
        if self.unread:
            headers = {**headers, "Connection": "close"}
        self.send_response(status)
        for k, v in {**SECURITY, "Content-Security-Policy": CSP, "Content-Type": kind, **headers}.items():
            self.send_header(k, v)
        self.end_headers()

    def send(self, status, data, kind, headers=None):
        self.start(status, kind, {"Cache-Control": "no-store", "Content-Length": str(len(data)), **(headers or {})})
        if self.command != "HEAD":
            self.wfile.write(data)

    def json(self, value, status=200):
        data = dumps(value).encode()
        if len(data) > 1400 and self.accepts_gzip():
            return self.send(status, gzip.compress(data, 5, mtime=0), "application/json", {"Content-Encoding": "gzip"})
        self.send(status, data, "application/json")

    def stream_json(self, pieces):
        gz = self.accepts_gzip()
        self.start(200, "application/json", {"Cache-Control": "no-store", "Transfer-Encoding": "chunked", **({"Content-Encoding": "gzip"} if gz else {})})
        if self.command == "HEAD":
            return
        out = ChunkWriter(self.wfile)
        sink = gzip.GzipFile(fileobj=out, mode="wb", compresslevel=5, mtime=0) if gz else out
        for p in pieces:
            sink.write(p.encode())
        if gz:
            sink.close()
        out.end()

    def picture(self, kind, etag, cache, source, size=None):
        headers = {"ETag": etag, "Cache-Control": cache, "Content-Security-Policy": "default-src 'none'; sandbox"}
        if self.headers.get("If-None-Match") == etag:
            return self.start(304, kind, headers)
        self.start(200, kind, {**headers, "Content-Length": str(len(source) if size is None else size)})
        if self.command == "HEAD":
            return
        if size is None:
            self.wfile.write(source)
        else:
            while chunk := source.read(256 * 1024):
                self.wfile.write(chunk)

    def static(self, path):
        entry = self.app.static.get(path)
        if not entry:
            raise NotFound("no existe")
        kind, etag, data, packed, cache = entry
        headers = {"ETag": etag, "Cache-Control": cache, "Vary": "Accept-Encoding"}
        if etag in (self.headers.get("If-None-Match") or "").replace("W/", "").split(", "):
            return self.start(304, kind, headers)
        if packed and self.accepts_gzip():
            data, headers = packed, {**headers, "Content-Encoding": "gzip"}
        self.start(200, kind, {**headers, "Content-Length": str(len(data))})
        if self.command != "HEAD":
            self.wfile.write(data)

    def fail(self, status, message):
        if self.started:                     # la respuesta iba a medias: cortar para que no parezca completa
            self.close_connection = True
            return
        try:
            self.send(status, dumps({"error": message}).encode(), "application/json")
        except OSError:
            self.close_connection = True

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    block_on_close = False
    request_queue_size = 64
    # En Windows, SO_REUSEADDR deja que dos programas compartan el puerto.
    allow_reuse_address = sys.platform != "win32"

    MAX_CONNECTIONS = 128

    def __init__(self, address, app):
        self.app = app
        self.slots = threading.BoundedSemaphore(self.MAX_CONNECTIONS)
        super().__init__(address, Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            return self.shutdown_request(request)
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        if not isinstance(sys.exception(), (ConnectionError, TimeoutError)):
            traceback.print_exc(file=sys.stderr)

    def close(self):
        self.app.closing.set()
        self.app.hub.close()
        self.shutdown()
        self.server_close()
