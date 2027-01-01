"""Dibujos: cada elemento es una fila con su revisión. Gana la última escritura por elemento."""
import json

from . import versions
from .db import check_id, clean_text, dumps, new_id, now, stamp
from .errors import ApiError, Conflict, Gone, NotFound

PAGE = 200
FIELDS = ("name", "folder", "trashed", "settings", "layers")
OPS_KEPT_MS = 180 * 86400_000


def default_layers():
    return [{"id": new_id(), "name": "Capa 1", "visible": True, "locked": False, "opacity": 1, "auto": None}]


def clean_name(value):
    return clean_text(value, "nombre", 200).strip() or "Sin título"


def clean_layers(value):
    if not isinstance(value, list) or not value or len(value) > 2000:
        raise ApiError("capas no válidas")
    for layer in value:
        if not isinstance(layer, dict):
            raise ApiError("capas no válidas")
        check_id(layer.get("id"), "id de capa")
    return value


def clean_meta(meta, at):
    if not isinstance(meta, dict):
        raise ApiError("meta no válido")
    out = {}
    if "name" in meta:
        out["name"] = clean_name(meta["name"])
    if "folder" in meta:
        # Puede llegar antes que la propia carpeta: se guarda igual y la galería lo enseña en la raíz mientras tanto.
        out["folder"] = check_id(meta["folder"], "carpeta") if meta["folder"] is not None else None
    if "trashed" in meta:
        t = meta["trashed"]
        out["trashed"] = None if not t else min(t, at) if isinstance(t, int) and t > 1 else at
    if "settings" in meta:
        if not isinstance(meta["settings"], dict):
            raise ApiError("ajustes no válidos")
        out["settings"] = meta["settings"]
    if "layers" in meta:
        out["layers"] = clean_layers(meta["layers"])
    return out


class Drawings:
    def __init__(self, db, hub):
        self.db, self.hub = db, hub

    # Lectura ---------------------------------------------------------------

    def row(self, did):
        d = self.db.one("SELECT * FROM drawings WHERE id = ?", (did,))
        if d:
            return d
        if self.db.one("SELECT 1 FROM purged WHERE id = ?", (did,)):
            raise Gone("el dibujo se eliminó definitivamente")
        raise NotFound("no existe el dibujo")

    @staticmethod
    def public(d):
        return {"id": d["id"], "name": d["name"], "folder": d["folder"], "createdAt": d["created_at"], "updatedAt": d["updated_at"],
                "trashed": d["trashed_at"], "rev": d["rev"]}

    def list(self):
        rows = self.db.all("""SELECT d.id, d.name, d.folder, d.created_at, d.updated_at, d.trashed_at, d.rev, t.rev AS thumb_rev,
            (SELECT COUNT(*) FROM items i WHERE i.drawing = d.id AND i.deleted = 0) AS items
            FROM drawings d LEFT JOIN thumbs t ON t.drawing = d.id ORDER BY d.updated_at DESC""")
        return [{**self.public(d), "thumbRev": d["thumb_rev"], "items": d["items"]} for d in rows]

    def purged(self):
        return [r["id"] for r in self.db.all("SELECT id FROM purged")]

    def head(self, d):
        return {**self.public(d), "settings": json.loads(d["settings"]), "layers": json.loads(d["layers"])}

    def full(self, did):
        """Dibujo completo por trozos. Lo que cambie mientras se envía tendrá una revisión mayor que la anunciada."""
        d = self.row(check_id(did))

        def stream():
            yield dumps(self.head(d))[:-1] + ',"items":['
            last, first = "", True
            while True:
                rows = self.db.all("SELECT id, data FROM items WHERE drawing = ? AND deleted = 0 AND id > ? ORDER BY id LIMIT ?", (did, last, PAGE))
                if not rows:
                    break
                yield ("" if first else ",") + ",".join(r["data"] for r in rows)
                last, first = rows[-1]["id"], False
            yield "]}"
        return stream()

    def changes(self, did, since):
        d = self.row(check_id(did))
        if since > d["rev"]:
            return iter([dumps({"id": did, "rev": d["rev"], "reset": True})])
        revs = json.loads(d["field_revs"])
        head = self.head(d)
        meta = {k: head[k] for k in FIELDS if revs.get(k, 0) > since}

        def pages(deleted, column):
            rev, last = since, "~"          # «~» va después de cualquier id: la primera página empieza en rev > since
            while True:
                rows = self.db.all(f"SELECT rev, id, {column} AS v FROM items WHERE drawing = ? AND (rev, id) > (?, ?) AND deleted = ? ORDER BY rev, id LIMIT ?",
                                   (did, rev, last, deleted, PAGE))
                if not rows:
                    return
                yield [r["v"] for r in rows]
                rev, last = rows[-1]["rev"], rows[-1]["id"]

        def stream():
            yield dumps({"id": did, "rev": d["rev"], "since": since, "updatedAt": d["updated_at"], "meta": meta})[:-1] + ',"puts":['
            first = True
            for page in pages(0, "data"):
                yield ("" if first else ",") + ",".join(page)
                first = False
            yield '],"dels":['
            first = True
            for page in pages(1, "id"):
                yield ("" if first else ",") + ",".join(dumps(i) for i in page)
                first = False
            yield "]}"
        return stream()

    # Escritura -------------------------------------------------------------

    def create(self, body, items=()):
        """Idempotente por id: repetir la creación devuelve el dibujo que ya existe."""
        at = now()
        items = items or body.get("items") or []
        if "items" in body and not isinstance(body["items"], list):
            raise ApiError("items debe ser una lista")
        did = check_id(body.get("id") or new_id())
        meta = clean_meta({k: body[k] for k in FIELDS if k in body}, at)
        with self.db.tx() as con:
            if con.execute("SELECT 1 FROM drawings WHERE id = ?", (did,)).fetchone():
                return {**self.public(self.row(did)), "existed": True}
            if con.execute("SELECT 1 FROM purged WHERE id = ?", (did,)).fetchone():
                if not body.get("revive"):
                    raise Gone("el dibujo se eliminó definitivamente")
                con.execute("DELETE FROM purged WHERE id = ?", (did,))
            created = stamp(body.get("createdAt"), at, at)
            con.execute("INSERT INTO drawings(id, name, folder, created_at, updated_at, trashed_at, rev, settings, layers, field_revs) VALUES(?,?,?,?,?,?,1,?,?,?)",
                        (did, meta.get("name", "Sin título"), meta.get("folder"), created, stamp(body.get("updatedAt"), created, at),
                         meta.get("trashed"), dumps(meta.get("settings", {})), dumps(meta.get("layers") or default_layers()), dumps({k: 1 for k in FIELDS})))
            self.write(con, self.row(did), items, [], {}, 1)
            out = self.public(self.row(did))
        self.hub.publish(type="list")
        return out

    def patch(self, did, body):
        check_id(did)
        op = check_id(body.get("opId"), "opId")
        puts, dels, at = body.get("puts") or [], body.get("dels") or [], now()
        if not isinstance(puts, list) or not isinstance(dels, list):
            raise ApiError("puts y dels deben ser listas")
        meta = clean_meta(body.get("meta") or {}, at)
        for i in dels:
            check_id(i, "id de elemento")
        with self.db.tx() as con:
            d = self.row(did)
            done = con.execute("SELECT rev FROM ops WHERE drawing = ? AND id = ?", (did, op)).fetchone()
            if done:
                return {"rev": done["rev"], "prev": done["rev"] - 1, "head": d["rev"], "repeated": True}
            if not puts and not dels and not meta:
                return {"rev": d["rev"], "prev": d["rev"], "head": d["rev"]}
            if puts or dels or "layers" in meta:
                versions.before_change(con, d, at, big=len(dels) >= 20)
            rev = d["rev"] + 1
            merged = self.write(con, d, puts, dels, meta, rev)
            if puts or dels or {"name", "settings", "layers"} & meta.keys():
                con.execute("UPDATE drawings SET updated_at = ? WHERE id = ?", (max(d["updated_at"], stamp(body.get("updatedAt"), at, at)), did))
            con.execute("INSERT INTO ops VALUES(?,?,?,?)", (did, op, rev, at))
            if rev % 200 == 0:
                con.execute("DELETE FROM ops WHERE drawing = ? AND at < ?", (did, at - OPS_KEPT_MS))
        self.hub.publish(type="drawing", id=did, rev=rev, **({"list": True} if {"name", "folder", "trashed"} & meta.keys() else {}))
        return {"rev": rev, "prev": rev - 1, "head": rev, **({"merged": True} if merged else {})}

    def write(self, con, d, puts, dels, meta, rev):
        """Aplica un cambio dentro de una transacción. Devuelve True si tuvo que completar las capas.

        puts puede ser un generador; dels, una función que se evalúa después de escribir los puts.
        """
        did = d["id"]

        def rows():
            for it in puts:
                if not isinstance(it, dict) or not isinstance(it.get("type"), str):
                    raise ApiError("elemento no válido")
                yield did, check_id(it.get("id"), "id de elemento"), rev, 0, dumps(it)
            for i in dels() if callable(dels) else dels:
                yield did, i, rev, 1, ""
        con.executemany("""INSERT INTO items(drawing, id, rev, deleted, data) VALUES(?,?,?,?,?)
            ON CONFLICT(drawing, id) DO UPDATE SET rev = excluded.rev, deleted = excluded.deleted, data = excluded.data""", rows())
        merged, sets, args = False, ["rev = ?"], [rev]
        revs = json.loads(d["field_revs"])
        if "layers" in meta:
            # Una capa que otro dispositivo llenó no desaparece porque este no la conociera.
            have = {l["id"] for l in meta["layers"]}
            extra = [l for l in json.loads(d["layers"]) if l["id"] not in have and self.layer_used(con, did, l["id"])]
            merged = bool(extra)
            meta = {**meta, "layers": meta["layers"] + extra}
        columns = {"name": "name", "folder": "folder", "trashed": "trashed_at", "settings": "settings", "layers": "layers"}
        for key, value in meta.items():
            sets.append(f"{columns[key]} = ?")
            args.append(dumps(value) if key in ("settings", "layers") else value)
            revs[key] = rev
        con.execute(f"UPDATE drawings SET {', '.join(sets)}, field_revs = ? WHERE id = ?", (*args, dumps(revs), did))
        return merged

    @staticmethod
    def layer_used(con, did, layer):
        needle = '"layer":' + dumps(layer)
        return con.execute("SELECT 1 FROM items WHERE drawing = ? AND deleted = 0 AND instr(data, ?) LIMIT 1", (did, needle)).fetchone() is not None

    def duplicate(self, did, body):
        at, copy = now(), check_id(body.get("id") or new_id())
        with self.db.tx() as con:
            d = self.row(check_id(did))
            if con.execute("SELECT 1 FROM drawings WHERE id = ?", (copy,)).fetchone():
                return self.public(self.row(copy))
            if con.execute("SELECT 1 FROM purged WHERE id = ?", (copy,)).fetchone():
                raise Gone("ese id es de un dibujo eliminado")
            name = clean_name(body.get("name") or f"{d['name']} (copia)")
            con.execute("INSERT INTO drawings(id, name, folder, created_at, updated_at, rev, settings, layers, field_revs) VALUES(?,?,?,?,?,1,?,?,?)",
                        (copy, name, d["folder"], at, at, d["settings"], d["layers"], dumps({k: 1 for k in FIELDS})))
            con.execute("INSERT INTO items(drawing, id, rev, deleted, data) SELECT ?, id, 1, 0, data FROM items WHERE drawing = ? AND deleted = 0", (copy, did))
            con.execute("INSERT INTO thumbs SELECT ?, 1, type, data FROM thumbs WHERE drawing = ?", (copy, did))
            out = self.public(self.row(copy))
        self.hub.publish(type="list")
        return out

    def trash(self, did, permanent=False):
        with self.db.tx() as con:
            d = self.row(check_id(did))
            if permanent:
                if not d["trashed_at"]:
                    raise Conflict("solo se elimina definitivamente desde la papelera")
                con.execute("DELETE FROM drawings WHERE id = ?", (did,))
                con.execute("INSERT OR REPLACE INTO purged VALUES(?, ?)", (did, now()))
            elif not d["trashed_at"]:
                self.write(con, d, [], [], {"trashed": now()}, d["rev"] + 1)
        self.hub.publish(type="list")
        return {"ok": True}

    # Historial -------------------------------------------------------------

    def versions(self, did):
        self.row(check_id(did))
        return versions.listing(self.db, did)

    def version(self, did, vid):
        return versions.load(self.db, did, vid)["data"]

    def restore(self, did, vid, as_copy=False):
        v = versions.load(self.db, did, vid)
        data, items = versions.unpack(v["data"])
        if as_copy:
            d = self.row(did)
            return self.create({"name": f"{data['name']} (recuperado)", "folder": d["folder"], "settings": data["settings"], "layers": data["layers"]}, items)
        with self.db.tx() as con:
            d = self.row(did)
            versions.snapshot(con, d, now())
            live = {r["id"] for r in con.execute("SELECT id FROM items WHERE drawing = ? AND deleted = 0", (did,))}
            rev = d["rev"] + 1

            def puts():
                for it in items:
                    live.discard(it["id"])
                    yield it
            self.write(con, d, puts(), lambda: sorted(live), {"layers": data["layers"], "settings": data["settings"]}, rev)
            con.execute("UPDATE drawings SET updated_at = ? WHERE id = ?", (now(), did))
        self.hub.publish(type="drawing", id=did, rev=rev)
        return {"rev": rev}

    # Miniaturas ------------------------------------------------------------

    def put_thumb(self, did, data, kind, rev):
        with self.db.tx() as con:
            self.row(check_id(did))
            old = con.execute("SELECT rev FROM thumbs WHERE drawing = ?", (did,)).fetchone()
            rev = max(rev, old["rev"] + 1 if old else 1)
            con.execute("INSERT OR REPLACE INTO thumbs VALUES(?,?,?,?)", (did, rev, kind, data))
        self.hub.publish(type="thumb", id=did, rev=rev)
        return {"thumbRev": rev}

    def get_thumb(self, did):
        t = self.db.one("SELECT * FROM thumbs WHERE drawing = ?", (check_id(did),))
        if not t:
            raise NotFound("sin miniatura")
        return t
