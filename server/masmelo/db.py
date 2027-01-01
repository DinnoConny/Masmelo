"""SQLite en modo WAL con fsync en cada commit: un corte de luz no pierde lo confirmado."""
import contextlib, json, re, sqlite3, threading, time, uuid

from .errors import ApiError

SCHEMA = """
CREATE TABLE IF NOT EXISTS info(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS folders(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', parent TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS drawings(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  trashed_at INTEGER, rev INTEGER NOT NULL, settings TEXT NOT NULL, layers TEXT NOT NULL,
  field_revs TEXT NOT NULL DEFAULT '{}', snap_at INTEGER NOT NULL DEFAULT 0, snap_rev INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS items(
  drawing TEXT NOT NULL REFERENCES drawings(id) ON DELETE CASCADE, id TEXT NOT NULL,
  rev INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, PRIMARY KEY(drawing, id));
CREATE INDEX IF NOT EXISTS items_rev ON items(drawing, rev, id);
CREATE INDEX IF NOT EXISTS items_live ON items(drawing) WHERE deleted = 0;
CREATE TABLE IF NOT EXISTS ops(
  drawing TEXT NOT NULL REFERENCES drawings(id) ON DELETE CASCADE, id TEXT NOT NULL,
  rev INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(drawing, id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS thumbs(
  drawing TEXT PRIMARY KEY REFERENCES drawings(id) ON DELETE CASCADE, rev INTEGER NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS versions(
  id INTEGER PRIMARY KEY AUTOINCREMENT, drawing TEXT NOT NULL REFERENCES drawings(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL, at INTEGER NOT NULL, name TEXT NOT NULL, items INTEGER NOT NULL, data BLOB NOT NULL);
CREATE INDEX IF NOT EXISTS versions_drawing ON versions(drawing, at);
CREATE TABLE IF NOT EXISTS purged(id TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
"""

ID = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")


def now():
    return int(time.time() * 1000)


def new_id():
    return uuid.uuid4().hex


def check_id(value, what="id"):
    if not isinstance(value, str) or not ID.match(value):
        raise ApiError(f"{what} no válido")
    return value


def dumps(value):
    try:
        text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    except ValueError as err:
        raise ApiError("el JSON contiene números no válidos") from err
    # Medio emoji suelto: JavaScript lo permite y UTF-8 no. Se guarda escapado, sin cambiar el dato.
    return re.sub("[\ud800-\udfff]", lambda m: f"\\u{ord(m[0]):04x}", text)


def clean_text(value, what, limit):
    if not isinstance(value, str):
        raise ApiError(f"{what} no válido")
    return value.encode("utf-8", "replace").decode()[:limit]


def stamp(value, fallback, at):
    """Hora del dispositivo, sin dejar que un reloj adelantado quede en el futuro."""
    return int(min(value, at)) if isinstance(value, (int, float)) and value > 0 else fallback


class Database:
    def __init__(self, path):
        self.path = str(path)
        self.lock = threading.RLock()
        self.depth = 0
        self.con = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None, timeout=20)
        self.con.row_factory = sqlite3.Row
        for pragma in ("journal_mode=WAL", "synchronous=FULL", "foreign_keys=ON", "temp_store=MEMORY", "busy_timeout=20000", "cache_size=-16000"):
            self.con.execute(f"PRAGMA {pragma}").fetchall()
        self.con.executescript(SCHEMA)
        self.con.execute("INSERT OR IGNORE INTO info VALUES('epoch', ?)", (new_id(),))

    @property
    def epoch(self):
        """Cambia al restaurar una copia: los dispositivos saben que deben volver a comparar todo."""
        return self.one("SELECT value FROM info WHERE key = 'epoch'")["value"]

    @contextlib.contextmanager
    def tx(self):
        with self.lock:
            if self.depth:
                yield self.con
                return
            self.con.execute("BEGIN IMMEDIATE")
            self.depth += 1
            try:
                yield self.con
                self.con.execute("COMMIT")
            except BaseException:
                if self.con.in_transaction:
                    self.con.execute("ROLLBACK")
                raise
            finally:
                self.depth -= 1

    def one(self, sql, args=()):
        with self.lock:
            return self.con.execute(sql, args).fetchone()

    def all(self, sql, args=()):
        with self.lock:
            return self.con.execute(sql, args).fetchall()

    def close(self):
        with self.lock:
            self.con.close()
