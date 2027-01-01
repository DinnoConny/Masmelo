"""Copia diaria de la base de datos y descarga de todo en un ZIP."""
import base64, gzip, json, os, pathlib, re, sqlite3, threading, time, uuid, zipfile

from .assets import sync_dir
from .db import new_id
from .errors import ApiError

KEEP = 14
EVERY = 24 * 3600


def copy_database(source, target):
    """Copia consistente con la API de SQLite. Solo toma su nombre final si está entera y sana."""
    target = pathlib.Path(target)
    tmp = target.with_name(f"{target.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        src = sqlite3.connect(source, timeout=20)
        dst = sqlite3.connect(tmp)
        try:
            src.backup(dst, pages=-1)          # de una vez: por partes vuelve a empezar con cada cambio
            dst.execute("PRAGMA journal_mode=DELETE").fetchall()
            if dst.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise RuntimeError("la copia no pasa la comprobación de integridad")
        finally:
            dst.close()
            src.close()
        with open(tmp, "rb+") as f:
            os.fsync(f.fileno())
        os.replace(tmp, target)
        sync_dir(target.parent)
    finally:
        tmp.unlink(missing_ok=True)
    return target


class Backups:
    def __init__(self, db_path, folder, log=print):
        self.db_path, self.folder, self.log = str(db_path), pathlib.Path(folder), log
        self.folder.mkdir(parents=True, exist_ok=True)
        for old in self.folder.glob("*.tmp"):
            old.unlink(missing_ok=True)
        self.wake = threading.Event()
        self.thread = None

    def list(self):
        return sorted(self.folder.glob("masmelo-*.db"), key=lambda f: (f.stat().st_mtime, f.name))

    def run_if_due(self, at=None):
        at = at or time.time()
        past = [f.stat().st_mtime for f in self.list()]
        if any(0 <= at - t < EVERY for t in past):          # una fecha futura es de un reloj mal puesto: no cuenta
            return None
        made = copy_database(self.db_path, self.folder / time.strftime("masmelo-%Y%m%d-%H%M%S.db", time.localtime(at)))
        for old in self.list()[:-KEEP]:
            old.unlink(missing_ok=True)
        return made

    def loop(self):
        while True:
            try:
                self.run_if_due()
            except Exception as err:          # una copia fallida no toca las anteriores y se reintenta
                self.log(f"copia diaria: {err}")
            if self.wake.wait(1800):
                return

    def start(self):
        self.thread = threading.Thread(target=self.loop, name="copias", daemon=True)
        self.thread.start()

    def stop(self):
        self.wake.set()
        if self.thread:
            self.thread.join(5)


def restore(backup, db_path):
    """Pone una copia en el sitio de la base. La base anterior se conserva con otro nombre."""
    backup, db_path = pathlib.Path(backup), pathlib.Path(db_path)
    if not backup.is_file():
        raise RuntimeError(f"no existe la copia {backup}")
    if backup.resolve() == db_path.resolve():
        raise RuntimeError("la copia es la propia base de datos")
    fresh = db_path.with_name("restaurando.db")
    if db_path.exists():
        settle(db_path)
    try:
        # Primero se prepara y comprueba la nueva; la actual no se toca hasta el final.
        copy_database(backup, fresh)
        con = sqlite3.connect(fresh)
        try:
            if {"info", "drawings", "items"} - {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}:
                raise RuntimeError("el archivo no es una copia de Masmelo")
            con.execute("PRAGMA synchronous=FULL")
            with con:
                con.execute("INSERT OR REPLACE INTO info VALUES('epoch', ?)", (new_id(),))
        finally:
            con.close()
        name = f"{db_path.stem}-antes-{time.strftime('%Y%m%d-%H%M%S')}.db"
        for suffix in ("-wal", "-shm", ""):          # los dos primeros solo quedan si la base estaba dañada
            old = pathlib.Path(f"{db_path}{suffix}")
            if old.exists():
                os.replace(old, db_path.with_name(name + suffix))
        os.replace(fresh, db_path)
        sync_dir(db_path.parent)
    finally:
        fresh.unlink(missing_ok=True)


def recover(data):
    """Antes de abrir: una base que falta nunca se sustituye en silencio por una vacía."""
    db_path, fresh = data / "masmelo.db", data / "restaurando.db"
    if db_path.exists():
        return None
    if fresh.exists():                       # corte al final de una restauración: la copia ya estaba comprobada
        con = sqlite3.connect(fresh)
        try:
            con.execute("PRAGMA synchronous=FULL")
            with con:
                con.execute("INSERT OR REPLACE INTO info VALUES('epoch', ?)", (new_id(),))
        finally:
            con.close()
        os.replace(fresh, db_path)
        sync_dir(data)
        return "Se ha terminado una restauración que quedó a medias."
    left = sorted([*data.glob("masmelo-antes-*.db"), *data.glob("masmelo.db-wal"), *(data / "backups").glob("masmelo-*.db")], key=lambda f: f.stat().st_mtime)
    if left:
        raise RuntimeError(f"falta {db_path}, pero hay datos anteriores. Lo más reciente es {left[-1]}. "
                           "Para usar una copia: python -m masmelo --data <carpeta> --restore <copia>. No se crea una base vacía.")
    return None


def settle(db_path):
    """Integra el WAL en la base. Falla si otro proceso la tiene abierta."""
    con = sqlite3.connect(db_path, timeout=1)
    try:
        con.execute("PRAGMA journal_mode=DELETE").fetchall()
    except sqlite3.OperationalError as err:
        raise RuntimeError("la base de datos está en uso: detén el servidor antes de restaurar") from err
    except sqlite3.DatabaseError:
        pass                                         # dañada: se apartará tal cual
    finally:
        con.close()


def safe_name(text):
    return re.sub(r'[\\/:*?"<>|\s\x00-\x1f]+', " ", text).strip(" .")[:80] or "Sin título"


def write_drawing(out, drawings, assets, did):
    """Un archivo .masmelo: gzip de { format, version, doc, assets: { id: { type, data } } }."""
    used = set()
    with gzip.GzipFile(fileobj=out, mode="wb", compresslevel=5, mtime=0) as gz:
        gz.write(b'{"format":"masmelo","version":1,"doc":')
        for piece in drawings.full(did):
            used.update(re.findall(r'"([0-9a-f]{64}|[0-9a-f]{32})"', piece))
            gz.write(piece.encode())
        gz.write(b',"assets":{')
        first = True
        for aid in sorted(used):
            try:
                f, kind, _ = assets.open(aid)
            except Exception:
                continue
            with f:
                gz.write(f'{"" if first else ","}{json.dumps(aid)}:{{"type":"{kind}","data":"'.encode())
                while chunk := f.read(3 * 64 * 1024):
                    gz.write(base64.b64encode(chunk))
                gz.write(b'"}')
            first = False
        gz.write(b"}}")


README = """Copia completa de Masmelo
=========================

dibujos/        un archivo .masmelo por dibujo: se importan desde la galería de la aplicación.
datos/          base de datos e imágenes, para restaurar el servidor entero:
                  1. detener el servidor
                  2. copiar datos/assets en la carpeta de datos
                  3. python -m masmelo --data <carpeta de datos> --restore datos/masmelo.db
"""


def write_zip(out, db, drawings, assets, tmp_dir):
    tmp = pathlib.Path(tmp_dir) / f"{uuid.uuid4().hex}.db"
    try:
        copy_database(db.path, tmp)
        with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
            z.writestr("LEEME.txt", README)
            names = set()
            for d in drawings.list():
                base = name = safe_name(d["name"])
                n = 2
                while name.lower() in names:
                    name, n = f"{base} ({n})", n + 1
                names.add(name.lower())
                folder = "dibujos/papelera" if d["trashed"] else "dibujos"
                try:
                    drawings.row(d["id"])
                except ApiError:                # se eliminó mientras se hacía la copia
                    continue
                with z.open(f"{folder}/{name}.masmelo", "w", force_zip64=True) as entry:
                    write_drawing(entry, drawings, assets, d["id"])
            with z.open(zipfile.ZipInfo("datos/masmelo.db", time.localtime()[:6]), "w", force_zip64=True) as entry, open(tmp, "rb") as f:
                while chunk := f.read(1 << 20):
                    entry.write(chunk)
            for path in assets.all():
                z.write(path, f"datos/assets/{path.parent.name}/{path.name}")
    finally:
        tmp.unlink(missing_ok=True)
