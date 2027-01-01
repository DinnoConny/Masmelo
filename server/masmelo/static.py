"""Archivos de la aplicación, con gzip y revalidación por ETag."""
import gzip, hashlib, pathlib, threading
from urllib.parse import unquote

TYPES = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json",
    ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
    ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf", ".pfb": "application/octet-stream",
    ".bcmap": "application/octet-stream", ".icc": "application/vnd.iccprofile", ".txt": "text/plain; charset=utf-8", ".map": "application/json",
}
PACKED = {".html", ".js", ".mjs", ".css", ".svg", ".json", ".webmanifest", ".wasm", ".txt", ".ttf", ".otf", ".pfb", ".icc", ".map"}
CACHE_LIMIT = 24 * 1024 * 1024
REVALIDATE = "no-cache"
# Bibliotecas de terceros: cambian al actualizarlas, no en cada versión de Masmelo.
VENDOR = "public, max-age=604800, stale-while-revalidate=2592000"


class Static:
    def __init__(self, root):
        self.root = pathlib.Path(root).resolve()
        self.cache, self.size, self.lock = {}, 0, threading.Lock()

    def resolve(self, url_path):
        """Ruta real dentro de web/, o None. Solo tipos conocidos y nada oculto."""
        name = unquote(url_path)
        if "\x00" in name or "\\" in name or ":" in name:
            return None
        parts = [p for p in name.split("/") if p]
        if any(p.startswith(".") for p in parts):
            return None
        try:
            path = self.root.joinpath(*parts).resolve()
            if path.is_dir():
                path = path / "index.html"
            if not path.is_relative_to(self.root) or path.suffix.lower() not in TYPES or not path.is_file():
                return None
        except (OSError, ValueError):
            return None
        return path

    def get(self, url_path):
        """(tipo, etag, contenido, contenido en gzip o None, Cache-Control), o None si no existe."""
        path = self.resolve(url_path)
        if not path:
            return None
        st = path.stat()
        key = (str(path), st.st_mtime_ns, st.st_size)
        with self.lock:
            hit = self.cache.get(key)
        if hit:
            return hit
        data = path.read_bytes()
        ext = path.suffix.lower()
        packed = gzip.compress(data, 6, mtime=0) if ext in PACKED and len(data) > 512 else None
        cache = VENDOR if path.relative_to(self.root).parts[0] == "vendor" else REVALIDATE
        entry = (TYPES[ext], f'"{hashlib.sha256(data).hexdigest()[:24]}"', data, packed, cache)
        weight = len(data) + len(packed or b"")
        with self.lock:
            if weight < CACHE_LIMIT // 4:
                if self.size + weight > CACHE_LIMIT:
                    self.cache.clear()
                    self.size = 0
                self.cache[key] = entry
                self.size += weight
        return entry
