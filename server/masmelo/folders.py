"""Carpetas anidadas. Eliminar una carpeta nunca elimina dibujos: suben un nivel."""
from .db import check_id, clean_text, new_id, now
from .errors import Conflict, NotFound


class Folders:
    def __init__(self, db, hub):
        self.db, self.hub = db, hub

    @staticmethod
    def public(f):
        return {"id": f["id"], "name": f["name"], "description": f["description"], "parent": f["parent"], "createdAt": f["created_at"], "updatedAt": f["updated_at"]}

    def list(self):
        return [self.public(f) for f in self.db.all("SELECT * FROM folders ORDER BY name COLLATE NOCASE")]

    def save(self, fid, body, create=False):
        """Crea o modifica. Crear dos veces el mismo id es lo mismo que modificarlo."""
        fid, at = check_id(fid or new_id()), now()
        body = {**body, **{key: clean_text(body[key], key, limit) for key, limit in (("name", 200), ("description", 2000)) if key in body}}
        with self.db.tx() as con:
            old = con.execute("SELECT * FROM folders WHERE id = ?", (fid,)).fetchone()
            if not old and not create:
                raise NotFound("no existe la carpeta")
            name = (body.get("name", old["name"] if old else "") or "").strip() or "Carpeta"
            description = body.get("description", old["description"] if old else "")
            parent = body.get("parent", old["parent"] if old else None)
            if parent is not None:
                self.check_parent(con, fid, check_id(parent, "carpeta"))
            if old:
                con.execute("UPDATE folders SET name = ?, description = ?, parent = ?, updated_at = ? WHERE id = ?", (name, description, parent, at, fid))
            else:
                con.execute("INSERT INTO folders VALUES(?,?,?,?,?,?)", (fid, name, description, parent, at, at))
            out = self.public(con.execute("SELECT * FROM folders WHERE id = ?", (fid,)).fetchone())
        self.hub.publish(type="list")
        return out

    @staticmethod
    def check_parent(con, fid, parent):
        seen, cur = set(), parent
        while cur is not None:
            if cur == fid or cur in seen:
                raise Conflict("una carpeta no puede estar dentro de sí misma")
            seen.add(cur)
            row = con.execute("SELECT parent FROM folders WHERE id = ?", (cur,)).fetchone()
            if not row:
                raise NotFound("no existe la carpeta de destino")
            cur = row["parent"]

    def delete(self, fid):
        with self.db.tx() as con:
            f = con.execute("SELECT * FROM folders WHERE id = ?", (check_id(fid),)).fetchone()
            if f:
                con.execute("UPDATE folders SET parent = ? WHERE parent = ?", (f["parent"], fid))
                con.execute("""UPDATE drawings SET folder = ?, rev = rev + 1, field_revs = json_set(field_revs, '$.folder', rev + 1)
                    WHERE folder = ?""", (f["parent"], fid))
                con.execute("DELETE FROM folders WHERE id = ?", (fid,))
        self.hub.publish(type="list")
        return {"ok": True}
