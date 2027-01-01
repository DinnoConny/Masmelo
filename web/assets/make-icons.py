"""Genera logo.png y los PNG de la aplicación desde icon.svg con el navegador de tools/dev.py.

  python web/assets/make-icons.py
"""
import base64
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import queue
import sys
import threading

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "tools"))
import dev

PAGE = b"""<!doctype html>
<script type="module">
  const svg = await (await fetch('/icon.svg')).text();
  async function render(size, maskable = false) {
    const canvas = document.createElement('canvas'), img = new Image();
    canvas.width = canvas.height = size;
    // Fondo de borde a borde y margen para los recortes del sistema.
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    if (maskable) {
      doc.documentElement.setAttribute('viewBox', '-14 -14 124 124');
      const bg = doc.querySelector('rect');
      bg.removeAttribute('rx');
      for (const k of ['x', 'y']) bg.setAttribute(k, -14);
      for (const k of ['width', 'height']) bg.setAttribute(k, 124);
    }
    img.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(doc));
    await img.decode();
    canvas.getContext('2d').drawImage(img, 0, 0, size, size);
    return canvas.toDataURL().split(',')[1];
  }
  const png = [await render(192), await render(512), await render(512, true)];
  await fetch('/__result', { method: 'POST', body: JSON.stringify(png) });
</script>"""


class Icons(dev.Handler):
    results = queue.Queue()

    def do_GET(self):
        if self.path == "/":
            mime, data = "text/html; charset=utf-8", PAGE
        elif self.path == "/icon.svg":
            mime, data = "image/svg+xml", (HERE / "icon.svg").read_bytes()
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.end_headers()
        self.wfile.write(data)


def main():
    with ThreadingHTTPServer(("127.0.0.1", 0), Icons) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        proc, profile = dev.edge(f"http://127.0.0.1:{server.server_port}/", firefox=dev.FIREFOX.exists())
        try:
            pngs = json.loads(Icons.results.get(timeout=30))
        finally:
            dev.stop(proc, profile)
            server.shutdown()
    for name, png in zip(("icon-192", "icon-512", "icon-maskable-512"), pngs, strict=True):
        (HERE / f"{name}.png").write_bytes(base64.b64decode(png, validate=True))
        print(name)
    (HERE.parents[1] / "logo.png").write_bytes((HERE / "icon-512.png").read_bytes())
    print("logo.png")


if __name__ == "__main__":
    main()
