"""Revisión independiente: durabilidad, orden, límites y seguridad del borde HTTP."""
import ast, gzip, hashlib, http.client, io, json, os, pathlib, random, shutil, signal, socket, sqlite3, subprocess, sys, tempfile, threading, time, unittest, zipfile
from unittest import mock

from tests.support import LAYERS, PNG, WEB, ServerCase, item
from masmelo import assets as assets_mod, backups, versions

SERVER = pathlib.Path(__file__).resolve().parents[1]
ORIGIN = "https://cuaderno.ejemplo.ts.net"


def png(n):
    return PNG + n.to_bytes(8, "big") * 4000


def sha(data):
    return hashlib.sha256(data).hexdigest()


class Process:
    """Servidor en un proceso aparte, para matarlo de verdad."""

    def __init__(self, data):
        self.proc = subprocess.Popen([sys.executable, "-m", "masmelo", "--port", "0", "--data", str(data), "--web", str(WEB)],
                                     cwd=SERVER, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8",
                                     creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
        line = self.proc.stdout.readline()
        self.port = int(line.split("127.0.0.1:")[1].split()[0])

    def call(self, method, path, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            c.request(method, path, body=body if isinstance(body, bytes) or body is None else json.dumps(body).encode())
            r = c.getresponse()
            data = r.read()
            if r.status >= 300:
                raise AssertionError((r.status, data[:200]))
            return json.loads(data)
        finally:
            c.close()

    def kill(self):
        self.proc.kill()
        self.proc.wait(10)
        self.proc.stdout.close()


class Durability(ServerCase):
    def test_pragmas_de_durabilidad(self):
        get = lambda p: self.app.db.one(f"PRAGMA {p}")[0]
        self.assertEqual((get("journal_mode"), get("foreign_keys")), ("wal", 1))
        self.assertGreaterEqual(get("synchronous"), 2)

    def test_imagen_sincroniza_archivo_antes_de_renombrar_y_carpeta_despues(self):
        calls, fsync, replace = [], os.fsync, os.replace
        data = png(1)
        with mock.patch.object(assets_mod.os, "fsync", lambda fd: (calls.append("fsync"), fsync(fd))), \
             mock.patch.object(assets_mod.os, "replace", lambda a, b: (calls.append("replace"), replace(a, b))), \
             mock.patch.object(assets_mod, "sync_dir", lambda p: calls.append("dir")):
            self.raw("PUT", f"/api/assets/{sha(data)}", data)
        self.assertEqual(calls[:3], ["fsync", "replace", "dir"])

    def test_disco_lleno_en_imagen_no_deja_restos(self):
        data = png(2)
        with mock.patch.object(assets_mod.os, "fsync", side_effect=OSError(28, "No space left on device", "/data/secreto")):
            status, _, body = self.raw("PUT", f"/api/assets/{sha(data)}", data)
        self.assertGreaterEqual(status, 500)
        self.assertNotIn(b"secreto", body)
        self.assertEqual(list(self.app.assets.tmp.iterdir()), [])
        self.assertEqual(self.raw("GET", f"/api/assets/{sha(data)}")[0], 404)
        self.assertEqual(self.raw("PUT", f"/api/assets/{sha(data)}", data)[0], 201)

    def test_disco_lleno_en_base_no_confirma_ni_rompe(self):
        self.drawing()
        self.call("PATCH", "/api/drawings/d1", {"opId": "o1", "puts": [item("a", 1)]})
        pages = self.app.db.one("PRAGMA page_count")[0]
        self.app.db.one(f"PRAGMA max_page_count={pages}")
        big = {"opId": "o2", "puts": [item("a", 2, pad="x" * 400_000)]}
        status, _, _ = self.raw("PATCH", "/api/drawings/d1", json.dumps(big).encode())
        self.assertGreaterEqual(status, 500)
        self.app.db.one("PRAGMA max_page_count=1000000")
        doc = self.call("GET", "/api/drawings/d1")
        self.assertEqual((doc["rev"], doc["items"][0]["x"]), (2, 1))
        out = self.call("PATCH", "/api/drawings/d1", big)
        self.assertNotIn("repeated", out)
        self.assertEqual(self.app.db.one("PRAGMA integrity_check")[0], "ok")

    def test_copia_termina_aunque_se_siga_dibujando(self):
        """Con escrituras continuas la copia diaria no puede volver a empezar sin fin."""
        self.drawing()
        with self.app.db.tx() as con:
            con.executemany("INSERT INTO items VALUES('d1',?,1,0,?)", ((f"i{n}", json.dumps(item(f"i{n}", pad="x" * 60_000))) for n in range(2000)))
        stop, sent = threading.Event(), [0]

        def draw():
            while not stop.is_set():
                sent[0] += 1
                self.app.drawings.patch("d1", {"opId": f"w{sent[0]}", "puts": [item("vivo", sent[0])]})
                time.sleep(0.02)

        target, result = self.data / "copia.db", []
        writer = threading.Thread(target=draw, daemon=True)
        copier = threading.Thread(target=lambda: result.append(backups.copy_database(self.app.db.path, target)), daemon=True)
        writer.start()
        copier.start()
        copier.join(15)
        late = copier.is_alive()
        stop.set()
        writer.join(20)
        copier.join(60)
        self.assertFalse(late, "la copia no avanza mientras hay cambios")
        con = sqlite3.connect(target)
        self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        rev = con.execute("SELECT rev FROM drawings").fetchone()[0]
        self.assertEqual(con.execute("SELECT MAX(rev) FROM items").fetchone()[0], rev)
        con.close()


class Restore(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="masmelo-review-", ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.dir = pathlib.Path(self.tmp.name)
        self.db = self.dir / "masmelo.db"
        con = sqlite3.connect(self.db)
        con.executescript("CREATE TABLE info(key TEXT PRIMARY KEY, value TEXT); INSERT INTO info VALUES('epoch','viejo'); CREATE TABLE drawings(id TEXT); INSERT INTO drawings VALUES('mio');")
        con.close()

    def survives(self, backup):
        with self.assertRaises(Exception):
            backups.restore(backup, self.db)
        self.assertTrue(self.db.exists(), "la base en uso desapareció")
        con = sqlite3.connect(self.db)
        try:
            self.assertEqual(con.execute("SELECT id FROM drawings").fetchall(), [("mio",)])
        finally:
            con.close()

    def test_copia_rota_no_quita_la_base_actual(self):
        bad = self.dir / "rota.db"
        bad.write_bytes(b"esto no es SQLite" * 500)
        self.survives(bad)

    def test_copia_vacia_no_quita_la_base_actual(self):
        empty = self.dir / "vacia.db"
        empty.write_bytes(b"")
        self.survives(empty)

    def test_restaurar_la_propia_base_no_la_vacia(self):
        self.survives(self.db)

    def test_no_restaura_con_el_servidor_en_marcha(self):
        good = self.dir / "buena.db"
        shutil.copy(self.db, good)
        live = sqlite3.connect(self.db)
        live.execute("PRAGMA journal_mode=WAL").fetchall()
        live.execute("SELECT * FROM drawings").fetchall()
        try:
            # En Linux se puede renombrar un archivo abierto, así que Windows no puede ser quien lo impida.
            with mock.patch.object(backups.os, "replace", side_effect=AssertionError("llegó a mover archivos")):
                with self.assertRaises(Exception) as caught:
                    backups.restore(good, self.db)
            self.assertNotIsInstance(caught.exception, AssertionError)
        finally:
            live.close()


class Sync(ServerCase):
    def changes(self, since):
        return self.call("GET", f"/api/drawings/d1/changes?since={since}")

    def test_operacion_repetida_despues_de_otra_no_pisa(self):
        self.drawing()
        a = {"opId": "a", "puts": [item("x", 1)]}
        self.call("PATCH", "/api/drawings/d1", a)
        self.call("PATCH", "/api/drawings/d1", {"opId": "b", "puts": [item("x", 2)]})
        out = self.call("PATCH", "/api/drawings/d1", a)
        self.assertEqual((out["repeated"], out["rev"], out["head"]), (True, 2, 3))
        self.assertEqual(self.call("GET", "/api/drawings/d1")["items"][0]["x"], 2)

    def test_repeticion_simultanea_se_aplica_una_vez(self):
        self.drawing()
        outs = []
        body = {"opId": "misma", "puts": [item("x", 1)]}
        ts = [threading.Thread(target=lambda: outs.append(self.call("PATCH", "/api/drawings/d1", body))) for _ in range(12)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual(sum("repeated" not in o for o in outs), 1)
        self.assertEqual({o["rev"] for o in outs}, {2})

    def test_cambios_nunca_pierden_nada_con_escritores_a_la_vez(self):
        self.drawing()
        stop, errors = threading.Event(), []

        def write(w):
            rnd = random.Random(w)
            for n in range(60):
                iid = f"i{rnd.randrange(400)}"
                body = {"opId": f"{w}-{n}"}
                if rnd.random() < .3:
                    body["dels"] = [iid, f"i{rnd.randrange(400)}"]
                else:
                    body["puts"] = [item(f"i{rnd.randrange(400)}", w * 1000 + n) for _ in range(20)]
                if n % 15 == 0:
                    body["meta"] = {"name": f"n{w}-{n}"}
                try:
                    self.call("PATCH", "/api/drawings/d1", body)
                except BaseException as err:
                    errors.append(err)

        state, rev, name = {}, 1, None

        def follow():
            nonlocal rev, name
            c = self.changes(rev)
            for it in c["puts"]:
                state[it["id"]] = it
            for i in c["dels"]:
                state.pop(i, None)
            name = c["meta"].get("name", name)
            rev = c["rev"]

        writers = [threading.Thread(target=write, args=(w,)) for w in range(5)]
        [t.start() for t in writers]
        while any(t.is_alive() for t in writers):
            follow()
        follow()
        self.assertEqual(errors, [])
        doc = self.call("GET", "/api/drawings/d1")
        self.assertEqual(state, {i["id"]: i for i in doc["items"]})
        self.assertEqual((rev, name), (doc["rev"], doc["name"]))

    def test_texto_con_medio_emoji_se_guarda(self):
        """JSON.stringify envía \\ud83d suelto si se corta un emoji; no puede bloquear la sincronización."""
        self.drawing()
        body = b'{"opId":"o1","puts":[{"id":"t","type":"text","layer":"L1","text":"hola \\ud83d"}],"meta":{"name":"n \\ud83d"}}'
        status, _, out = self.raw("PATCH", "/api/drawings/d1", body)
        self.assertEqual(status, 200, out)
        self.assertEqual(self.call("GET", "/api/drawings/d1")["items"][0]["text"], "hola \ud83d")
        self.call("GET", "/api/drawings")

    def test_numeros_desmedidos_no_dan_error_interno(self):
        self.drawing()
        for body in (b'{"opId":"o1","puts":[],"meta":{"name":"z"},"updatedAt":1e999}', b'{"opId":"o2","puts":[{"id":"a","type":"stroke","x":1e999}]}'):
            self.assertLess(self.raw("PATCH", "/api/drawings/d1", body)[0], 500)
        self.assertLess(self.raw("PUT", "/api/kv/paletas", b'{"value":1,"updatedAt":1e999}')[0], 500)
        self.assertLess(self.raw("POST", "/api/drawings", b'{"items":5}')[0], 500)

    def test_duplicar_no_revive_un_id_eliminado(self):
        self.drawing()
        self.call("POST", "/api/drawings/d1/duplicate", {"id": "d2"}, 201)
        self.call("DELETE", "/api/drawings/d2")
        self.call("DELETE", "/api/drawings/d2?permanent=1")
        self.raw("POST", "/api/drawings/d1/duplicate", b'{"id":"d2"}')
        listing = self.call("GET", "/api/drawings")
        self.assertFalse({d["id"] for d in listing["drawings"]} & set(listing["purged"]), "a la vez vivo y eliminado")


class History(ServerCase):
    def test_restaurar_version_conserva_lo_actual(self):
        self.drawing()
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("x", 1)]})
        with mock.patch.object(versions, "EVERY", 0):
            self.call("PATCH", "/api/drawings/d1", {"opId": "b", "puts": [item("y", 2)]})
        vid = self.call("GET", "/api/drawings/d1/versions")[0]["id"]
        self.call("PATCH", "/api/drawings/d1", {"opId": "c", "puts": [item("z", 3)]})
        self.call("POST", f"/api/drawings/d1/versions/{vid}/restore", {})
        self.assertEqual([i["id"] for i in self.call("GET", "/api/drawings/d1")["items"]], ["x"])
        last = self.call("GET", "/api/drawings/d1/versions")[0]["id"]
        self.assertEqual({i["id"] for i in self.call("GET", f"/api/drawings/d1/versions/{last}")["items"]}, {"x", "y", "z"})

    def test_reloj_atrasado_no_detiene_el_historial(self):
        """Tras un corte el reloj puede arrancar mal; las copias previas no dependen de que avance."""
        self.drawing()
        self.call("PATCH", "/api/drawings/d1", {"opId": "a", "puts": [item("x", 1)]})
        with self.app.db.tx() as con:
            con.execute("UPDATE drawings SET snap_at = ?", (int(time.time() * 1000) + 365 * 86400_000,))
        self.call("PATCH", "/api/drawings/d1", {"opId": "b", "dels": ["x"]})
        self.assertEqual(len(self.call("GET", "/api/drawings/d1/versions")), 1)

    def test_copia_completa_aunque_se_elimine_un_dibujo_a_la_vez(self):
        self.drawing()
        self.drawing("d2")
        listing = self.app.drawings.list

        def then_purge():
            out = listing()
            self.app.drawings.trash("d2")
            self.app.drawings.trash("d2", True)
            return out
        with mock.patch.object(self.app.drawings, "list", then_purge):
            data = self.raw("GET", "/api/backup")[2]
        self.assertIsNone(zipfile.ZipFile(io.BytesIO(data)).testzip())

    def test_borrado_definitivo_exige_papelera(self):
        self.drawing()
        self.call("DELETE", "/api/drawings/d1?permanent=1", expect=409)
        self.call("GET", "/api/drawings/d1")


class Limits(ServerCase):
    def test_gzip_bomba_y_gzip_cortado(self):
        self.drawing()
        h = {"Content-Encoding": "gzip"}
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", gzip.compress(b" " * (200 << 20), 9), h)[0], 413)
        self.assertEqual(self.raw("PATCH", "/api/drawings/d1", gzip.compress(b'{"opId":"a"}')[:-6], h)[0], 400)

    def test_cuerpo_demasiado_grande_recibe_413_y_no_un_corte(self):
        """Si solo ve un corte de red, el cliente lo reintenta sin fin en vez de trocear el envío."""
        self.drawing()
        for _ in range(3):
            self.assertEqual(self.raw("PATCH", "/api/drawings/d1", b" " * (26 << 20))[0], 413)

    def test_cuerpo_incompleto_no_cambia_nada(self):
        self.drawing()
        s = socket.create_connection(("127.0.0.1", self.port))
        s.sendall(b'PATCH /api/drawings/d1 HTTP/1.1\r\nHost: localhost\r\nContent-Length: 500\r\n\r\n{"opId":"a"')
        s.shutdown(socket.SHUT_WR)
        s.recv(1000)
        s.close()
        self.assertEqual(self.call("GET", "/api/drawings/d1")["rev"], 1)

    def test_conexiones_ociosas_no_crean_hilos_sin_fin(self):
        """El contenedor admite 256 procesos e hilos: hay que quedarse por debajo y seguir contestando."""
        before, socks = threading.active_count(), []
        try:
            for _ in range(300):
                s = socket.socket()
                s.settimeout(5)
                try:
                    s.connect(("127.0.0.1", self.port))
                except OSError:
                    s.close()
                    break
                socks.append(s)
            time.sleep(1)
            self.assertLess(threading.active_count() - before, 220)
        finally:
            for s in socks:
                s.close()
        time.sleep(.5)
        self.call("GET", "/api/health")

    def test_avisos_en_vivo_tienen_tope_y_se_liberan(self):
        socks = []
        for _ in range(self.app.hub.LIMIT + 1):
            s = socket.create_connection(("127.0.0.1", self.port))
            s.settimeout(5)
            s.sendall(b"GET /api/events HTTP/1.1\r\nHost: localhost\r\n\r\n")
            socks.append((s, s.recv(4096)))
        self.assertIn(b" 503 ", socks[-1][1].split(b"\r\n")[0])
        for s, _ in socks:
            s.close()
        end = time.time() + 10
        while self.app.hub.listeners and time.time() < end:
            self.app.hub.publish(type="list")
            time.sleep(.05)
        self.assertEqual(len(self.app.hub.listeners), 0)


class Security(ServerCase):
    def request(self, text):
        s = socket.create_connection(("127.0.0.1", self.port))
        s.settimeout(5)
        s.sendall(text)
        out = b""
        try:
            while chunk := s.recv(65536):
                out += chunk
        except OSError:
            pass
        s.close()
        return int(out.split(b" ")[1]) if out else None, out

    def test_rutas_raras_no_salen_de_web(self):
        secret = self.data / "secreto.txt"
        secret.write_text("SECRETO")
        rel = os.path.relpath(secret, WEB).replace("\\", "/") if secret.drive == WEB.drive else "../server/masmelo.container"
        tries = ["/" + rel, "/" + rel.replace("..", "%2e%2e"), "/" + rel.replace("../", "..%2f"), "/" + rel.replace("../", "..%5c"), "/" + rel.replace("..", "%252e%252e"),
                 "/%c0%ae%c0%ae/x.txt", "//" + str(secret).replace("\\", "/"), "/" + str(secret).replace("\\", "/").replace(":", "%3a"), "/index.html::$DATA", "/index.html%00.txt",
                 "/NUL", "/CON.txt", "/aux.js", "/.git/config", "/core/..%2f..%2fserver/masmelo.container", "/%ff%fe.js", "/" + "a" * 5000 + ".js"]
        for path in tries:
            status, out = self.request(f"GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".encode())
            self.assertNotIn(b"SECRETO", out, path)
            self.assertIn(status, (400, 404), path)

    def test_nombre_con_punto_o_espacio_final(self):
        """Windows ignora el punto y el espacio finales: como mucho sale el mismo archivo público."""
        page = self.raw("GET", "/index.html")[2]
        for path in ("/index.html.", "/index.html%20"):
            status, _, out = self.raw("GET", path)
            self.assertTrue(status == 404 or out == page, path)

    def test_url_mal_formada_no_da_error_interno(self):
        for path in ("//[", "http://[x/api/health"):
            status, _ = self.request(f"GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".encode())
            self.assertLess(status, 500, path)

    def test_ids_de_imagen_raros(self):
        for aid in ("..%2f..%2fmasmelo.db", "..", "A" * 64, "a" * 63, "a" * 64 + "%0a", "tmp"):
            for method in ("GET", "PUT"):
                self.assertIn(self.raw(method, f"/api/assets/{aid}", png(1) if method == "PUT" else None)[0], (400, 404), aid)

    def test_svg_y_html_no_entran_como_imagen(self):
        self.drawing()
        for data in (b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", b"<!doctype html><script>1</script>", b"\xef\xbb\xbf<?xml version='1.0'?><svg/>"):
            self.assertEqual(self.raw("PUT", f"/api/assets/{sha(data)}", data, {"Content-Type": "image/png"})[0], 415)
            self.assertEqual(self.raw("PUT", "/api/drawings/d1/thumb", data)[0], 415)

    def test_cabeceras_de_imagenes_y_paginas(self):
        data = png(3)
        self.raw("PUT", f"/api/assets/{sha(data)}", data)
        _, h, _ = self.raw("GET", f"/api/assets/{sha(data)}")
        self.assertEqual((h["Content-Type"], h["X-Content-Type-Options"]), ("image/png", "nosniff"))
        self.assertIn("sandbox", h["Content-Security-Policy"])
        _, h, _ = self.raw("GET", "/")
        self.assertIn("frame-ancestors 'none'", h["Content-Security-Policy"])
        script = [p for p in h["Content-Security-Policy"].split("; ") if p.startswith("script-src")][0]
        self.assertNotIn("unsafe-inline", script)
        self.assertEqual(h["X-Content-Type-Options"], "nosniff")

    def test_detras_de_tailscale_funciona_y_lo_ajeno_no(self):
        host = ORIGIN.removeprefix("https://")
        body = json.dumps({"id": "t1"}).encode()
        ok = {"Host": host, "Origin": ORIGIN, "Sec-Fetch-Site": "same-origin", "X-Forwarded-Proto": "https", "X-Forwarded-Host": host}
        self.assertEqual(self.raw("POST", "/api/drawings", body, ok)[0], 201)
        self.assertEqual(self.raw("GET", "/", None, {"Host": host.upper()})[0], 200)
        bad = [{"Host": "malo.example"}, {"Host": "malo.example", "X-Forwarded-Host": host}, {"Host": f"127.0.0.1.malo.example:{self.port}"},
               {**ok, "Origin": "https://malo.example"}, {**ok, "Origin": "null"}, {**ok, "Origin": ORIGIN + ".malo.example"}, {**ok, "Origin": f"http://{host}"},
               {**ok, "Origin": ORIGIN + ":8443", "Sec-Fetch-Site": "same-site"}, {"Host": host, "Sec-Fetch-Site": "cross-site"},
               {"Host": f"localhost:{self.port}", "Origin": "http://localhost:3000"}]
        for h in bad:
            self.assertEqual(self.raw("POST", "/api/drawings", body, h)[0], 403, h)

    def test_sin_host_se_rechaza(self):
        self.assertIn(self.request(b"GET /api/drawings HTTP/1.0\r\n\r\n")[0], (400, 403))

    def test_error_interno_no_cuenta_detalles(self):
        with mock.patch.object(self.app.drawings, "list", side_effect=RuntimeError(r"C:\Users\alguien\masmelo.db")), mock.patch("traceback.print_exc"):
            status, _, out = self.raw("GET", "/api/drawings")
        self.assertEqual(status, 500)
        self.assertNotIn(b"alguien", out)


class Kill(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="masmelo-review-", ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.data = pathlib.Path(self.tmp.name)

    def start(self):
        p = Process(self.data)
        self.addCleanup(lambda: p.proc.poll() is None and p.kill())
        return p

    def test_matar_varias_veces_no_pierde_lo_confirmado(self):
        acked, pictures = {}, set()
        for round_ in range(4):
            p = self.start()
            p.call("POST", "/api/drawings", {"id": "d1", "layers": LAYERS})
            stop = threading.Event()

            def strokes(w):
                n = 0
                while not stop.is_set():
                    key, n = f"r{round_}w{w}n{n}", n + 1
                    try:
                        p.call("PATCH", "/api/drawings/d1", {"opId": key, "puts": [item(key, n, pad="p" * 3000)]})
                    except Exception:
                        return
                    acked[key] = n

            def images():
                n = 0
                while not stop.is_set():
                    data, n = png(round_ * 10_000 + n), n + 1
                    try:
                        p.call("PUT", f"/api/assets/{sha(data)}", data)
                    except Exception:
                        return
                    pictures.add(sha(data))

            ts = [threading.Thread(target=strokes, args=(w,)) for w in range(3)] + [threading.Thread(target=images)]
            [t.start() for t in ts]
            time.sleep(.6 + round_ * .17)
            p.kill()
            stop.set()
            [t.join(15) for t in ts]
            con = sqlite3.connect(self.data / "masmelo.db")
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            con.close()
        p = self.start()
        have = {i["id"]: i["x"] for i in p.call("GET", "/api/drawings/d1")["items"]}
        self.assertGreater(len(acked), 10)
        self.assertGreater(len(pictures), 4)
        self.assertEqual({k: have.get(k) for k in acked}, acked)
        for aid in pictures:
            self.assertEqual(sha((self.data / "assets" / aid[:2] / aid).read_bytes()), aid)
        for path in (self.data / "assets").glob("??/*"):
            self.assertEqual(sha(path.read_bytes()), path.name)
        self.assertEqual(list((self.data / "assets" / "tmp").iterdir()), [])
        p.kill()

    def test_senal_de_parada_cierra_limpio(self):
        p = self.start()
        p.call("POST", "/api/drawings", {"id": "d1"})
        live = socket.create_connection(("127.0.0.1", p.port))
        live.sendall(b"GET /api/events HTTP/1.1\r\nHost: localhost\r\n\r\n")
        live.recv(100)
        p.proc.send_signal(signal.CTRL_BREAK_EVENT if sys.platform == "win32" else signal.SIGTERM)
        self.assertEqual(p.proc.wait(12), 0)
        live.close()
        p.proc.stdout.close()
        self.assertFalse((self.data / "masmelo.db-wal").exists(), "el WAL no se integró al cerrar")


class Portability(unittest.TestCase):
    def test_sintaxis_de_python_3_13(self):
        for path in (SERVER / "masmelo").glob("*.py"):
            ast.parse(path.read_text(encoding="utf-8"), feature_version=(3, 13))


if __name__ == "__main__":
    unittest.main()
