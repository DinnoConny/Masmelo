"""Historial de cada dibujo: copias comprimidas del estado anterior a cada tanda de cambios."""
import gzip, io, json

from .db import dumps
from .errors import NotFound

EVERY = 10 * 60_000
BIG_EVERY = 5_000          # antes de borrar mucho de golpe casi siempre se guarda una copia
HOUR, DAY = 3600_000, 86400_000


def expired(times, now):
    """Qué copias sobran. Todas las de 6 h, una por hora durante 2 días, una por día 60 días, luego una por semana.

    De cada tramo se queda la más antigua: así el resultado no depende de cuándo se limpie.
    """
    drop, kept = [], set()
    for t in sorted(times):
        age = now - t
        if age <= 6 * HOUR:
            continue
        slot = ("h", t // HOUR) if age <= 2 * DAY else ("d", t // DAY) if age <= 60 * DAY else ("w", t // (7 * DAY))
        if slot in kept:
            drop.append(t)
        kept.add(slot)
    return drop


def pack(con, d):
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", compresslevel=5, mtime=0) as gz:
        head = {"v": 1, "id": d["id"], "name": d["name"], "createdAt": d["created_at"], "updatedAt": d["updated_at"],
                "settings": json.loads(d["settings"]), "layers": json.loads(d["layers"])}
        gz.write((dumps(head)[:-1] + ',"items":[').encode())
        count = 0
        for r in con.execute("SELECT data FROM items WHERE drawing = ? AND deleted = 0", (d["id"],)):
            gz.write((("," if count else "") + r["data"]).encode())
            count += 1
        gz.write(b"]}")
    return out.getvalue(), count


def unpack(data):
    """(cabecera, generador de elementos). Por trozos: un dibujo grande no cabe entero en la memoria del contenedor."""
    text = io.TextIOWrapper(gzip.GzipFile(fileobj=io.BytesIO(data)), encoding="utf-8")
    mark, buffer, head, at = ',"items":[', "", None, 0
    while head is None:
        more = text.read(1 << 16)
        buffer += more
        while (at := buffer.find(mark, at)) >= 0:
            try:                                   # los ajustes también podrían tener una lista «items»
                head = json.loads(buffer[:at] + "}")
                break
            except ValueError:
                at += 1
        if head is None:
            if not more:
                raise ValueError("versión dañada")
            at = 0

    def items():
        decode = json.JSONDecoder().raw_decode
        rest, pos, step = buffer[at + len(mark):], 0, 1 << 16
        while True:
            if pos < len(rest) and rest[pos] in ",]":
                if rest[pos] == "]":
                    return
                pos += 1
            try:
                item, pos = decode(rest, pos)
                step = 1 << 16
            except ValueError:
                more = text.read(step)
                if not more:
                    raise
                rest, pos, step = rest[pos:] + more, 0, step * 2
                continue
            yield item
    return head, items()


def snapshot(con, d, at):
    if d["snap_rev"] == d["rev"]:
        return
    data, count = pack(con, d)
    if not count:
        return
    con.execute("INSERT INTO versions(drawing, rev, at, name, items, data) VALUES(?,?,?,?,?,?)", (d["id"], d["rev"], at, d["name"], count, data))
    for t in expired([r["at"] for r in con.execute("SELECT at FROM versions WHERE drawing = ?", (d["id"],))], at):
        con.execute("DELETE FROM versions WHERE drawing = ? AND at = ?", (d["id"], t))
    con.execute("UPDATE drawings SET snap_at = ?, snap_rev = ? WHERE id = ?", (at, d["rev"], d["id"]))


def before_change(con, d, at, big=False):
    if abs(at - d["snap_at"]) >= (BIG_EVERY if big else EVERY):          # abs: el reloj pudo corregirse hacia atrás
        snapshot(con, d, at)


def listing(db, did):
    return [dict(r) for r in db.all("SELECT id, rev, at, name, items, length(data) AS size FROM versions WHERE drawing = ? ORDER BY at DESC, id DESC", (did,))]


def load(db, did, vid):
    v = db.one("SELECT * FROM versions WHERE id = ? AND drawing = ?", (vid, did))
    if not v:
        raise NotFound("no existe esa versión")
    return v
