"""Datos sueltos del usuario: objetos guardados y paletas."""
import json, re

from .db import dumps, now, stamp
from .errors import ApiError, Conflict, NotFound

KEY = re.compile(r"[A-Za-z0-9_.-]{1,64}\Z")


class KeyValue:
    def __init__(self, db, hub):
        self.db, self.hub = db, hub

    @staticmethod
    def check(key):
        if not KEY.match(key):
            raise ApiError("clave no válida")
        return key

    def get(self, key):
        r = self.db.one("SELECT * FROM kv WHERE key = ?", (self.check(key),))
        if not r:
            raise NotFound("sin datos")
        return {"value": json.loads(r["value"]), "updatedAt": r["updated_at"]}

    def put(self, key, body):
        """expected: el updatedAt que leyó el dispositivo (0 si no había nada). Si ya es otro, 409 y que vuelva a mezclar."""
        self.check(key)
        if "value" not in body:
            raise ApiError("falta value")
        expected, at = body.get("expected"), now()
        at = stamp(body.get("updatedAt"), at, at)
        with self.db.tx() as con:
            r = con.execute("SELECT updated_at FROM kv WHERE key = ?", (key,)).fetchone()
            if expected is not None:
                if expected != (r["updated_at"] if r else 0):
                    raise Conflict("otro dispositivo lo cambió")
                at = max(at, r["updated_at"] + 1) if r else at
            elif r and r["updated_at"] > at:
                return {**self.get(key), "stale": True}
            con.execute("INSERT OR REPLACE INTO kv VALUES(?,?,?)", (key, dumps(body["value"]), at))
        self.hub.publish(type="kv", key=key, updatedAt=at)
        return {"updatedAt": at}
