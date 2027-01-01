"""Servidor de desarrollo, pruebas y capturas. Solo biblioteca estándar.

  python tools/dev.py serve [puerto]                 sirve web/ en http://127.0.0.1:8777
  python tools/dev.py test [módulo …]                pruebas en Edge sin ventana (sin módulos: todas)
  python tools/dev.py test-sync                      galería contra un servidor real con datos temporales
  python tools/dev.py shot "/index.html" salida.png [ancho alto] [ms]   captura sin ventana
"""
import functools, http.server, pathlib, queue, shutil, subprocess, sys, tempfile, threading

ROOT = pathlib.Path(__file__).resolve().parent.parent / "web"
EDGE = next((p for p in map(pathlib.Path, (
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe")) if p.exists()), None)
TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8",
         ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm"}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **TYPES}
    results: "queue.Queue[str]" = None

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if self.path == "/__result" and self.results is not None:
            self.results.put(body.decode("utf-8"))
            self.send_response(204)
        else:
            self.send_response(404)
        self.end_headers()

    def log_message(self, *args):
        pass


def serve(port, results=None):
    cls = type("H", (Handler,), {"results": results})
    server = type("S", (http.server.ThreadingHTTPServer,), {"request_queue_size": 128})   # con 5, una página de 160 archivos pierde alguno
    return server(("127.0.0.1", port), functools.partial(cls, directory=str(ROOT)))


FIREFOX = pathlib.Path(r"C:\Program Files\Mozilla Firefox\firefox.exe")


USE_FIREFOX = False


def edge(url, *extra, firefox=None):
    """Navegador sin ventana con perfil temporal. Usa --firefox para probar en Firefox."""
    profile = tempfile.mkdtemp(prefix="masmelo-edge-")
    if firefox is None:
        firefox = USE_FIREFOX
    if firefox:
        return subprocess.Popen([str(FIREFOX), "--headless", "--no-remote", "--profile", profile, url],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL), profile
    args = [str(EDGE), "--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", "--mute-audio",
            "--disable-extensions", "--disable-sync", "--disable-background-networking", "--no-default-browser-check",
            f"--user-data-dir={profile}", *extra, url]
    return subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL), profile


def stop(proc, profile):
    subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)
    proc.wait()
    for _ in range(10):
        shutil.rmtree(profile, ignore_errors=True)
        if not pathlib.Path(profile).exists():
            break
        threading.Event().wait(0.2)


def test(suites):
    if not suites:
        suites = sorted(p.parent.name if p.name == f"{p.parent.name}.test.js" else f"{p.parent.name}/{p.name.removesuffix('.test.js')}"
                        for p in ROOT.glob("features/*/*.test.js"))
        suites = ["core", "motion", *suites]
        if (ROOT / "tests/e2e.test.js").exists():
            suites.append("e2e")
    failed = False
    for suite in suites:
        results = queue.Queue()
        httpd = serve(0, results)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        proc, profile = edge(f"http://127.0.0.1:{httpd.server_port}/tests/run.html?suite={suite}", "--window-size=1000,800")
        try:
            text = results.get(timeout=420)
        except queue.Empty:
            text = "FALLA sin respuesta en 420 s"
        finally:
            stop(proc, profile)
            httpd.shutdown()
        failed |= "FALLA" in text
        print(f"== {suite}\n{text}")
    return 1 if failed else 0


def test_sync():
    """Arranca server/ con una carpeta temporal y abre ahí las pruebas: mismo origen, misma CSP."""
    import json, time, urllib.error, urllib.request
    data = tempfile.mkdtemp(prefix="masmelo-datos-")
    server = subprocess.Popen([sys.executable, "-m", "masmelo", "--port", "0", "--data", data, "--web", str(ROOT)], cwd=ROOT.parent / "server",
                              stdout=subprocess.PIPE, encoding="utf-8")
    proc = profile = None
    text = "FALLA sin respuesta en 120 s"
    try:
        base = server.stdout.readline().split(" · ")[0].split(" en ")[1]
        proc, profile = edge(f"{base}/features/gallery/sync-run.html", "--window-size=1000,800")
        end = time.time() + 120
        while time.time() < end:
            try:
                with urllib.request.urlopen(f"{base}/api/kv/resultado", timeout=5) as r:
                    text = json.load(r)["value"]
                    break
            except urllib.error.HTTPError:
                time.sleep(0.3)
    finally:
        if proc:
            stop(proc, profile)
        server.kill()
        server.wait()
        server.stdout.close()
        shutil.rmtree(data, ignore_errors=True)
    print(f"== test-sync\n{text}")
    return 1 if "FALLA" in text else 0


def shot(path, out, width="1280", height="800", ms="6000"):
    httpd = serve(0)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    proc, profile = edge(f"http://127.0.0.1:{httpd.server_port}{path}", f"--window-size={width},{height}",
                         f"--screenshot={pathlib.Path(out).resolve()}", f"--timeout={ms}")
    try:
        proc.wait(timeout=60)
    except subprocess.TimeoutExpired:
        pass
    stop(proc, profile)
    httpd.shutdown()
    return 0 if pathlib.Path(out).exists() else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cmd, *rest = sys.argv[1:] or ["serve"]
    if "--firefox" in rest:
        USE_FIREFOX = True
        rest.remove("--firefox")
    if cmd == "test":
        sys.exit(test(rest))
    if cmd == "test-sync":
        sys.exit(test_sync())
    if cmd == "shot":
        sys.exit(shot(*rest))
    port = int(rest[0]) if rest else 8777
    print(f"Masmelo en http://127.0.0.1:{port}")
    serve(port).serve_forever()
