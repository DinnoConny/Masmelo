import gzip, hashlib, io, json, os, pathlib, sqlite3, subprocess, sys, tempfile, threading, time, unittest, zipfile
from unittest import mock

from .support import LAYERS, PNG, WEB, ServerCase, item

from masmelo import backups, versions
from masmelo.__main__ import build, main, parse_origins
from masmelo.static import Static


class Drawings(ServerCase):
    def test_create_patch_and_read_back(self):
        self.drawing()
        out = self.call("PATCH", "/api/drawings/d1", {"opId": "a", "baseRev": 1, "puts": [item("i1"), item("i2", 5)], "meta": {"name": "Otro"}})
        self.assertEqual(out["rev"], 2)
        self.call("PATCH", "/api/drawings/d1", {"opId": "b", "dels": ["i1"]})
        full = self.call("GET", "/api/drawings/d1")
        self.assertEqual([i["id"] for i in full["items"]], ["i2"])
        self.assertEqual((full["name"], full["rev"]), ("Otro", 3))

    def test_retry_with_same_op_does_not_apply_twice(self):
        self.drawing()
        op = {"opId": "a", "puts": [item("i1", 1)]}
        first = self.call("PATCH", "/api/drawings/d1", op)
        self.call("PATCH", "/api/drawings/d1", {"opId": "b", "puts": [item("i1", 2)]})
        again = self.call("PATCH", "/api/drawings/d1", op)
        self.assertEqual(again["rev"], first["rev"])
        self.assertTrue(again["repeated"])
        self.assertEqual(self.call("GET", "/api/drawings/d1")["items"][0]["x"], 2)

    def test_create_is_idempotent(self):
        self.drawing()
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("i1")]})
        self.assertTrue(self.drawing()["existed"])
        self.assertEqual(len(self.call("GET", "/api/drawings/d1")["items"]), 1)

    def test_changes_since(self):
        self.drawing()
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item(f"i{n:04}") for n in range(450)]})
        self.call("PATCH", "/api/drawings/d1", {"opId": "b", "dels": ["i0001"], "puts": [item("i0002", 9)], "meta": {"settings": {"grid": 1}}})
        c = self.call("GET", "/api/drawings/d1/changes?since=2")
        self.assertEqual(([i["id"] for i in c["puts"]], c["dels"], c["meta"]), (["i0002"], ["i0001"], {"settings": {"grid": 1}}))
        everything = self.call("GET", "/api/drawings/d1/changes?since=0")
        self.assertEqual(len({i["id"] for i in everything["puts"]}), 449)
        self.assertEqual(len(everything["puts"]), 449)
        self.assertEqual(len(self.call("GET", "/api/drawings/d1")["items"]), 449)
        self.assertTrue(self.call("GET", "/api/drawings/d1/changes?since=99")["reset"])

    def test_concurrent_writers_lose_nothing(self):
        self.drawing()
        errors = []

        def work(n):
            try:
                for k in range(15):
                    self.call("PATCH", "/api/drawings/d1", {"opId": f"{n}-{k}", "puts": [item(f"w{n}-{k}"), item("shared", n)]})
            except BaseException as err:
                errors.append(err)
        threads = [threading.Thread(target=work, args=(n,)) for n in range(8)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(errors, [])
        full = self.call("GET", "/api/drawings/d1")
        self.assertEqual(len(full["items"]), 8 * 15 + 1)
        self.assertEqual(full["rev"], 1 + 8 * 15)

    def test_bad_operation_changes_nothing(self):
        self.drawing()
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("ok"), {"id": "../x", "type": "stroke"}]}, 400)
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [{"id": "x"}]}, 400)
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "meta": {"layers": []}}, 400)
        full = self.call("GET", "/api/drawings/d1")
        self.assertEqual((full["items"], full["rev"]), ([], 1))

    def test_layer_filled_by_another_device_survives(self):
        self.drawing()
        two = {**LAYERS[0], "id": "L2", "name": "Dos"}
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("i1", layer="L2")], "meta": {"layers": LAYERS + [two]}})
        out = self.call("PATCH", "/api/drawings/d1", {"opId": "b", "meta": {"layers": [{**LAYERS[0], "name": "Mía"}]}})
        self.assertTrue(out["merged"])
        self.assertEqual([l["id"] for l in self.call("GET", "/api/drawings/d1")["layers"]], ["L1", "L2"])
        self.call("PATCH", "/api/drawings/d1", {"opId": "c", "dels": ["i1"], "meta": {"layers": LAYERS}})
        self.assertEqual([l["id"] for l in self.call("GET", "/api/drawings/d1")["layers"]], ["L1"])

    def test_trash_restore_and_permanent_delete(self):
        self.drawing()
        self.call("DELETE", "/api/drawings/d1?permanent=1", expect=409)
        self.call("DELETE", "/api/drawings/d1")
        self.assertTrue(self.call("GET", "/api/drawings")["drawings"][0]["trashed"])
        self.call("PATCH", "/api/drawings/d1", {"opId": "r", "meta": {"trashed": None}})
        self.assertIsNone(self.call("GET", "/api/drawings")["drawings"][0]["trashed"])
        self.call("DELETE", "/api/drawings/d1")
        self.call("DELETE", "/api/drawings/d1?permanent=1")
        self.call("GET", "/api/drawings/d1", expect=410)
        self.call("PATCH", "/api/drawings/d1", {"opId": "z", "puts": [item("i")]}, 410)
        self.assertEqual(self.call("GET", "/api/drawings")["purged"], ["d1"])
        self.call("POST", "/api/drawings", {"id": "d1"}, 410)
        self.call("POST", "/api/drawings", {"id": "d1", "revive": True}, 201)

    def test_duplicate(self):
        self.drawing()
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("i1")]})
        copy = self.call("POST", "/api/drawings/d1/duplicate", {}, 201)
        self.call("PATCH", "/api/drawings/d1", {"opId": "b", "dels": ["i1"]})
        self.assertEqual(len(self.call("GET", f"/api/drawings/{copy['id']}")["items"]), 1)

    def test_versions_and_restore(self):
        self.drawing()
        t = [1_800_000_000_000]
        with mock.patch("masmelo.drawings.now", lambda: t[0]):
            self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("i1"), item("i2")]})
            t[0] += 11 * 60_000
            self.call("PATCH", "/api/drawings/d1", {"opId": "b", "dels": ["i1"], "puts": [item("i3")]})
            t[0] += 60_000
            self.call("PATCH", "/api/drawings/d1", {"opId": "c", "puts": [item("i4")]})
            vs = self.call("GET", "/api/drawings/d1/versions")
            self.assertEqual([v["items"] for v in vs], [2])
            self.assertEqual({i["id"] for i in self.call("GET", f"/api/drawings/d1/versions/{vs[0]['id']}")["items"]}, {"i1", "i2"})
            self.call("POST", f"/api/drawings/d1/versions/{vs[0]['id']}/restore", {})
            self.assertEqual({i["id"] for i in self.call("GET", "/api/drawings/d1")["items"]}, {"i1", "i2"})
            c = self.call("GET", "/api/drawings/d1/changes?since=4")
            self.assertEqual(set(c["dels"]), {"i3", "i4"})
            self.assertEqual([v["items"] for v in self.call("GET", "/api/drawings/d1/versions")], [3, 2])   # lo anterior a restaurar se guarda
            copy = self.call("POST", f"/api/drawings/d1/versions/{vs[0]['id']}/restore", {"copy": True})
        self.assertEqual(len(self.call("GET", f"/api/drawings/{copy['id']}")["items"]), 2)

    def test_unpack_by_chunks(self):
        items = [item(f"i{n}", n, text='a,"items":[ ñ 🎨 ]}' * 20, pad="x" * (200_000 if n == 7 else 10)) for n in range(900)]
        head = {"v": 1, "settings": {"k": 1, "items": [1, 2]}, "name": "n"}
        for some in (items, []):
            got, it = versions.unpack(gzip.compress(json.dumps({**head, "items": some}, ensure_ascii=False, separators=(",", ":")).encode()))
            self.assertEqual((got, list(it)), (head, some))

    def test_thinning(self):
        h, d, now = 3600_000, 86400_000, 20_000 * 86400_000
        times = list(range(now - 200 * d, now, 10 * 60_000))
        kept, alive = set(), []
        for t in times:                                    # como en la vida real: limpiar en cada copia
            alive.append(t)
            drop = set(versions.expired(alive, t))
            alive = [x for x in alive if x not in drop]
        self.assertLess(len(alive), 180)
        self.assertTrue(any(now - 2 * h < t for t in alive) and any(t < now - 150 * d for t in alive))

    def test_thumb(self):
        self.drawing()
        self.assertEqual(self.raw("PUT", "/api/drawings/d1/thumb?rev=3", PNG)[0], 200)
        status, head, data = self.raw("GET", "/api/drawings/d1/thumb")
        self.assertEqual((status, head["Content-Type"], data), (200, "image/png", PNG))
        self.assertEqual(self.raw("GET", "/api/drawings/d1/thumb", headers={"If-None-Match": head["ETag"]})[0], 304)
        self.assertEqual(self.raw("PUT", "/api/drawings/d1/thumb", b"<svg onload=x>")[0], 415)
        self.assertEqual(self.call("GET", "/api/drawings")["drawings"][0]["thumbRev"], 3)


class Others(ServerCase):
    def test_folders(self):
        self.call("POST", "/api/folders", {"id": "a", "name": "A"}, 201)
        self.call("POST", "/api/folders", {"id": "b", "name": "B", "parent": "a", "description": "dentro"}, 201)
        self.call("PATCH", "/api/folders/a", {"parent": "b"}, 409)
        self.call("PATCH", "/api/folders/a", {"parent": "a"}, 409)
        self.drawing(folder="b")
        self.call("DELETE", "/api/folders/b")
        d = self.call("GET", "/api/drawings")
        self.assertEqual((d["drawings"][0]["folder"], [f["id"] for f in d["folders"]]), ("a", ["a"]))
        self.assertEqual(self.call("GET", "/api/drawings/d1/changes?since=1")["meta"], {"folder": "a"})

    def test_kv_last_write_wins(self):
        self.call("GET", "/api/kv/objects", expect=404)
        self.call("PUT", "/api/kv/objects", {"value": [1], "updatedAt": 2000})
        self.assertTrue(self.call("PUT", "/api/kv/objects", {"value": [0], "updatedAt": 1000})["stale"])
        self.assertEqual(self.call("GET", "/api/kv/objects")["value"], [1])

    def test_kv_conflict(self):
        first = self.call("PUT", "/api/kv/objects", {"value": [1], "expected": 0})["updatedAt"]
        self.call("PUT", "/api/kv/objects", {"value": [2], "expected": 0}, 409)
        self.assertGreater(self.call("PUT", "/api/kv/objects", {"value": [3], "expected": first})["updatedAt"], first)
        self.call("PUT", "/api/kv/objects", {"value": [4], "expected": first}, 409)
        self.assertEqual(self.call("GET", "/api/kv/objects")["value"], [3])

    def test_assets(self):
        aid = hashlib.sha256(PNG).hexdigest()
        self.assertEqual(self.raw("PUT", f"/api/assets/{aid}", PNG)[0], 201)
        self.assertEqual(self.raw("PUT", f"/api/assets/{aid}", PNG)[0], 201)
        status, head, data = self.raw("GET", f"/api/assets/{aid}")
        self.assertEqual((status, data, head["Content-Type"], head["X-Content-Type-Options"]), (200, PNG, "image/png", "nosniff"))
        self.assertIn("sandbox", head["Content-Security-Policy"])
        self.assertEqual(self.raw("PUT", f"/api/assets/{'0' * 64}", PNG)[0], 400)
        self.assertEqual(self.raw("PUT", f"/api/assets/{'a' * 32}", PNG)[0], 201)
        self.assertEqual(self.raw("PUT", f"/api/assets/{'b' * 32}", b"<svg xmlns='http://www.w3.org/2000/svg'/>")[0], 415)
        for bad in ("..%2f..%2fmasmelo.db", "..", "x", "A" * 64):
            self.assertIn(self.raw("GET", f"/api/assets/{bad}")[0], (400, 404))
            self.assertIn(self.raw("PUT", f"/api/assets/{bad}", PNG)[0], (400, 404))
        self.assertEqual(list((self.data / "assets" / "tmp").iterdir()), [])

    def test_events_reach_other_devices(self):
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.request("GET", "/api/events")
        r = c.getresponse()
        self.assertEqual(r.headers["Content-Type"], "text/event-stream")
        while r.readline().strip() != b": hola":
            pass
        self.drawing()
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("i")]})
        seen = []
        while len(seen) < 2:
            line = r.readline()
            if line.startswith(b"data: "):
                seen.append(json.loads(line[6:]))
        self.assertEqual(seen, [{"type": "list"}, {"type": "drawing", "id": "d1", "rev": 2}])
        c.close()

    def test_backup_zip(self):
        aid = hashlib.sha256(PNG).hexdigest()
        self.raw("PUT", f"/api/assets/{aid}", PNG)
        self.drawing(name="Bosque: uno/dos")
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("i", asset=aid)]})
        status, head, data = self.raw("GET", "/api/backup")
        self.assertEqual((status, head["Content-Type"]), (200, "application/zip"))
        z = zipfile.ZipFile(io.BytesIO(data))
        self.assertIsNone(z.testzip())
        doc = json.loads(gzip.decompress(z.read("dibujos/Bosque uno dos.masmelo")))
        self.assertEqual((doc["format"], doc["version"], doc["doc"]["items"][0]["id"], list(doc["assets"])), ("masmelo", 1, "i", [aid]))
        self.assertEqual(z.read(f"datos/assets/{aid[:2]}/{aid}"), PNG)
        self.assertEqual(z.read("datos/masmelo.db")[:15], b"SQLite format 3")

    def test_daily_backup_rotation_and_restore(self):
        self.drawing()
        b = backups.Backups(self.data / "masmelo.db", self.data / "backups")
        t = time.time()
        self.assertTrue(b.run_if_due(t))
        self.assertIsNone(b.run_if_due(t + 60))
        for n in range(1, 18):
            for f in b.list():
                os.utime(f, (t, t))
            self.assertTrue(b.run_if_due(t + n * 90_000))
        self.assertEqual(len(b.list()), 14)
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            target = pathlib.Path(tmp) / "masmelo.db"
            target.write_bytes(b"anterior")
            backups.restore(b.list()[-1], target)
            con = sqlite3.connect(target)
            self.assertEqual(con.execute("SELECT name FROM drawings").fetchall(), [("Prueba",)])
            self.assertNotEqual(con.execute("SELECT value FROM info WHERE key='epoch'").fetchone()[0], self.app.db.epoch)
            con.close()
            self.assertEqual(len(list(pathlib.Path(tmp).glob("masmelo-antes-*"))), 1)


class Start(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="masmelo-start-", ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.data = pathlib.Path(self.tmp.name)
        app = build(self.data, WEB)
        app.drawings.create({"id": "mio", "layers": LAYERS})
        self.epoch = app.db.epoch
        app.db.close()

    def test_restore_cut_between_renames_is_finished(self):
        os.replace(self.data / "masmelo.db", self.data / "restaurando.db")
        app = build(self.data, WEB)
        self.assertEqual([d["id"] for d in app.drawings.list()], ["mio"])
        self.assertNotEqual(app.db.epoch, self.epoch)
        app.db.close()

    def test_missing_database_is_never_replaced_by_an_empty_one(self):
        (self.data / "backups").mkdir()
        for place in ("masmelo-antes-20270101-000000.db", "backups/masmelo-20270101-000000.db"):
            os.replace(self.data / "masmelo.db", self.data / place)
            self.assertEqual(main(["--data", str(self.data), "--port", "0"]), 2)
            self.assertFalse((self.data / "masmelo.db").exists())
            backups.restore(self.data / place, self.data / "masmelo.db")
            (self.data / place).unlink()

    def test_origin_needs_a_scheme(self):
        for bad in ("equipo.red.ts.net", "https://", "https://a.net/ruta", "ftp://a.net"):
            with self.assertRaises(ValueError):
                parse_origins(bad)
        self.assertEqual(parse_origins(" https://a.net/, http://b:81,"), ["https://a.net", "http://b:81"])
        self.assertEqual(main(["--data", str(self.data), "--origin", "equipo.red.ts.net"]), 2)


class Edge(ServerCase):
    def test_static_files(self):
        status, head, data = self.raw("GET", "/", headers={"Accept-Encoding": "gzip"})
        self.assertEqual((status, head["Content-Type"], head["Content-Encoding"]), (200, "text/html; charset=utf-8", "gzip"))
        self.assertIn(b"Masmelo", gzip.decompress(data))
        self.assertEqual(head["Cache-Control"], "no-cache")
        for need in ("script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:", "default-src 'none'"):
            self.assertIn(need, head["Content-Security-Policy"])
        self.assertEqual(self.raw("GET", "/", headers={"If-None-Match": head["ETag"]})[0], 304)
        self.assertTrue(self.raw("GET", "/core/app.js")[1]["Content-Type"].startswith("text/javascript"))
        self.assertEqual(self.raw("GET", "/manifest.webmanifest")[1]["Content-Type"], "application/manifest+json")

    def test_types_do_not_depend_on_the_system(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "vendor").mkdir()
            expect = {"a.mjs": "text/javascript; charset=utf-8", "a.wasm": "application/wasm", "a.bcmap": "application/octet-stream",
                      "a.icc": "application/vnd.iccprofile", "a.ttf": "font/ttf", "a.pfb": "application/octet-stream"}
            for name in expect:
                (root / "vendor" / name).write_bytes(b"x" * 2000)
            s = Static(root)
            for name, kind in expect.items():
                got = s.get(f"/vendor/{name}")
                self.assertEqual(got[0], kind)
                self.assertIn("max-age=604800", got[4])

    def test_path_traversal(self):
        for path in ("/../server/masmelo/db.py", "/..%2f..%2fserver%2fmasmelo%2fdb.py", "/%2e%2e/%2e%2e/docs/arquitectura.md", "/..%5c..%5cdocs%5carquitectura.md",
                     "/C:/Windows/win.ini", "//etc/passwd", "/core/%00app.js", "/.git/config", "/core/../../tools/dev.py", "/vendor/pdfjs/LICENSE", "/core/app.js:x"):
            self.assertIn(self.raw("GET", path)[0], (400, 404), path)

    def test_other_sites_are_rejected(self):
        ok = f"127.0.0.1:{self.port}"
        cases = [({"Host": "malo.ejemplo"}, 403), ({"Host": ok, "Origin": "https://malo.ejemplo"}, 403), ({"Host": ok, "Origin": "null"}, 403),
                 ({"Host": ok, "Origin": "http://127.0.0.1:1"}, 403), ({"Host": ok, "Sec-Fetch-Site": "cross-site"}, 403), ({"Host": ok, "Sec-Fetch-Site": "same-site"}, 403),
                 ({"Host": ok, "Origin": f"http://{ok}", "Sec-Fetch-Site": "same-origin"}, 200), ({"Host": ok}, 200),
                 ({"Host": "cuaderno.ejemplo.ts.net", "Origin": "https://cuaderno.ejemplo.ts.net"}, 200), ({"Host": "cuaderno.ejemplo.ts.net.malo.com"}, 403)]
        for headers, status in cases:
            got, head, _ = self.raw("GET", "/api/drawings", headers=headers)
            self.assertEqual(got, status, headers)
            self.assertIsNone(head["Access-Control-Allow-Origin"])

    def test_body_limits(self):
        self.drawing()
        gz = {"Content-Encoding": "gzip"}
        ok = gzip.compress(json.dumps({"opId": "g", "puts": [item("g")]}).encode())
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", ok, gz)[0], 200)
        bomb = gzip.compress(b'{"opId":"b","x":"' + b"a" * (30 * 1024 * 1024) + b'"}')
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", bomb, gz)[0], 413)
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", ok[:-9], gz)[0], 400)
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", b"{", None)[0], 400)
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", b"[" * 100_000, None)[0], 400)
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", b"[]", None)[0], 400)
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", None, {"Content-Length": "99999999"})[0], 413)
        self.assertEqual(self.raw("POST", "/api/health", b"{}")[0], 405)


class Crash(unittest.TestCase):
    """Mata el proceso mientras escribe: todo lo confirmado debe seguir y la base debe estar sana."""

    def test_kill_while_writing(self):
        import http.client
        with tempfile.TemporaryDirectory(prefix="masmelo-crash-", ignore_cleanup_errors=True) as tmp:
            acked = []
            for turn in range(3):
                proc = subprocess.Popen([sys.executable, "-m", "masmelo", "--port", "0", "--data", tmp, "--web", str(WEB)],
                                        cwd=pathlib.Path(__file__).resolve().parents[1], stdout=subprocess.PIPE, text=True, encoding="utf-8")
                try:
                    port = int(proc.stdout.readline().split(" · ")[0].rsplit(":", 1)[1])

                    def call(c, method, path, body):
                        c.request(method, path, json.dumps(body))
                        r = c.getresponse()
                        data = r.read()
                        self.assertLess(r.status, 300, data)
                    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                    call(c, "POST", "/api/drawings", {"id": "d", "layers": LAYERS})

                    def work(n):
                        con = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                        k = 0
                        try:
                            while True:
                                ids = [f"t{turn}-{n}-{k}-{j}" for j in range(5)]
                                call(con, "PATCH", "/api/drawings/d", {"opId": f"{turn}-{n}-{k}", "puts": [item(i, pad="x" * 500) for i in ids]})
                                acked.extend(ids)
                                k += 1
                        except (OSError, http.client.HTTPException):
                            pass
                    threads = [threading.Thread(target=work, args=(n,)) for n in range(4)]
                    [t.start() for t in threads]
                    time.sleep(0.8)
                    proc.kill()
                    [t.join() for t in threads]
                    c.close()
                finally:
                    proc.kill()
                    proc.wait()
                    proc.stdout.close()
            con = sqlite3.connect(pathlib.Path(tmp) / "masmelo.db")
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            stored = {r[0] for r in con.execute("SELECT id FROM items")}
            con.close()
            self.assertGreater(len(acked), 20)
            self.assertEqual(set(acked) - stored, set())
            self.assertEqual(len(stored) % 5, 0)            # ninguna operación a medias


if __name__ == "__main__":
    unittest.main()
