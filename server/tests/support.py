"""Servidor real en un puerto libre y una carpeta temporal."""
import gzip, http.client, json, pathlib, sys, tempfile, threading, unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from masmelo.__main__ import build  # noqa: E402
from masmelo.http import Server  # noqa: E402

WEB = pathlib.Path(__file__).resolve().parents[2] / "web"
PNG = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082")


def item(iid, x=0, layer="L1", **extra):
    return {"id": iid, "type": "stroke", "layer": layer, "z": 1, "x": x, **extra}


LAYERS = [{"id": "L1", "name": "Uno", "visible": True, "locked": False, "opacity": 1, "auto": None}]


class ServerCase(unittest.TestCase):
    origins = ("https://cuaderno.ejemplo.ts.net",)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="masmelo-test-", ignore_cleanup_errors=True)
        self.data = pathlib.Path(self.tmp.name)
        self.app = build(self.data, WEB, self.origins)
        self.server = Server(("127.0.0.1", 0), self.app)
        self.port = self.server.server_port
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()

    def tearDown(self):
        self.server.close()
        self.app.db.close()
        self.tmp.cleanup()

    def raw(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            c.request(method, path, body=body, headers=headers or {})
            r = c.getresponse()
            return r.status, r.headers, r.read()
        finally:
            c.close()

    def call(self, method, path, body=None, expect=None, headers=None):
        status, head, data = self.raw(method, path, None if body is None else json.dumps(body).encode(), headers)
        if expect is not None:
            self.assertEqual(status, expect, data[:300])
        else:
            self.assertLess(status, 300, data[:300])
        if head.get("Content-Encoding") == "gzip":
            data = gzip.decompress(data)
        return json.loads(data) if data else None

    def drawing(self, did="d1", **extra):
        return self.call("POST", "/api/drawings", {"id": did, "name": "Prueba", "layers": LAYERS, **extra}, 201)
