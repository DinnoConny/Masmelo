"""Imágenes en archivos, con el SHA-256 como nombre. Se escriben enteras o no se escriben."""
import hashlib, os, pathlib, re, uuid

from .errors import ApiError, NotFound, TooLarge

ID = re.compile(r"(?:[0-9a-f]{32}|[0-9a-f]{64})\Z")
LIMIT = 60 * 1024 * 1024
CHUNK = 256 * 1024


def image_type(head):
    """Tipo según los primeros bytes; lo que diga el cliente no cuenta."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if head[4:8] == b"ftyp" and head[8:12] in (b"avif", b"avis"):
        return "image/avif"
    if head[:2] == b"BM" and len(head) > 26:
        return "image/bmp"
    return None


def sync_dir(path):
    if os.name == "posix":
        fd = os.open(path, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


class Assets:
    def __init__(self, root):
        self.root = pathlib.Path(root)
        self.tmp = self.root / "tmp"
        self.tmp.mkdir(parents=True, exist_ok=True)
        for old in self.tmp.iterdir():          # restos de un corte
            old.unlink(missing_ok=True)

    def path(self, aid):
        if not ID.match(aid):
            raise ApiError("id de imagen no válido")
        return self.root / aid[:2] / aid

    def put(self, aid, stream, length):
        final = self.path(aid)
        if length > LIMIT:
            raise TooLarge("la imagen pasa de 60 MB")
        tmp = self.tmp / uuid.uuid4().hex
        digest, head, left = hashlib.sha256(), b"", length
        try:
            with open(tmp, "wb") as f:
                while left:
                    chunk = stream.read(min(CHUNK, left))
                    if not chunk:
                        raise ApiError("la imagen llegó incompleta")
                    head = head or chunk[:32]
                    digest.update(chunk)
                    f.write(chunk)
                    left -= len(chunk)
                f.flush()
                os.fsync(f.fileno())
            if not image_type(head):
                raise ApiError("solo se admiten imágenes PNG, JPEG, WebP, GIF, AVIF o BMP", 415)
            if len(aid) == 64 and digest.hexdigest() != aid:
                raise ApiError("el contenido no coincide con su SHA-256")
            final.parent.mkdir(exist_ok=True)
            if not final.exists():
                os.replace(tmp, final)
            sync_dir(final.parent)          # también si ya existía: otra subida pudo no haber llegado aquí
            sync_dir(self.root)
        finally:
            tmp.unlink(missing_ok=True)
        return {"id": aid, "size": length}

    def open(self, aid):
        """(archivo, tipo, tamaño)"""
        try:
            f = open(self.path(aid), "rb")
        except FileNotFoundError:
            raise NotFound("no existe la imagen") from None
        kind = image_type(f.read(32)) or "application/octet-stream"
        f.seek(0)
        return f, kind, os.fstat(f.fileno()).st_size

    def all(self):
        return sorted(p for p in self.root.glob("??/*") if p.is_file() and ID.match(p.name))
