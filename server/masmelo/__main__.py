"""python -m masmelo [--host 127.0.0.1] [--port 7340] [--data carpeta] [--web carpeta]"""
import argparse, pathlib, re, signal, sqlite3, sys, threading

from importlib.util import find_spec

from . import backups
from .db import Database
from .events import Hub
from .http import App, Server
from .static import Static

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent


if find_spec(f"{__package__}._local") is not None:
    from ._local import default
else:
    def default(key, fallback):
        return fallback


def options(argv=None):
    p = argparse.ArgumentParser(prog="masmelo", description="Servidor de Masmelo")
    p.add_argument("--host", default=default("host", "127.0.0.1"))
    p.add_argument("--port", type=int, default=int(default("port", "7340")))
    p.add_argument("--data", type=pathlib.Path, default=pathlib.Path(default("data", pathlib.Path.home() / ".masmelo")), help="carpeta de datos")
    p.add_argument("--web", type=pathlib.Path, default=pathlib.Path(default("web", ROOT / "web")), help="carpeta web/")
    p.add_argument("--origin", default=default("origin", ""), help="direcciones https permitidas, separadas por comas")
    p.add_argument("--restore", type=pathlib.Path, metavar="COPIA.db", help="pone una copia de la base de datos en su sitio y termina")
    return p.parse_args(argv)


def parse_origins(text):
    out = [s.strip().rstrip("/") for s in text.split(",") if s.strip()]
    for o in out:
        if not re.fullmatch(r"https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?", o):
            raise ValueError(f"El origen no es válido: «{o}». Debe llevar el esquema y nada detrás, por ejemplo https://equipo.red.ts.net")
    return out


def build(data, web, origins=()):
    data = pathlib.Path(data)
    data.mkdir(parents=True, exist_ok=True)
    note = backups.recover(data)
    if note:
        print(note)
    return App(Database(data / "masmelo.db"), Hub(), data, Static(web), origins)


def main(argv=None):
    o = options(argv)
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
    if o.restore:
        o.data.mkdir(parents=True, exist_ok=True)
        try:
            backups.restore(o.restore, o.data / "masmelo.db")
        except (RuntimeError, OSError, sqlite3.Error) as err:
            print(f"No se ha restaurado nada: {err}", file=sys.stderr)
            return 1
        print("Copia restaurada. La base anterior se conserva junto a la nueva.")
        return 0
    if not (o.web / "index.html").is_file():
        print(f"No encuentro la aplicación en {o.web}", file=sys.stderr)
        return 2
    try:
        app = build(o.data, o.web, parse_origins(o.origin))
    except (ValueError, RuntimeError) as err:
        print(f"No se puede arrancar: {err}", file=sys.stderr)
        return 2
    server = Server((o.host, o.port), app)
    daily = backups.Backups(o.data / "masmelo.db", o.data / "backups", log=lambda m: print(m, file=sys.stderr))
    daily.start()
    for name in ("SIGTERM", "SIGINT", "SIGBREAK"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), lambda *_: threading.Thread(target=server.close, daemon=True).start())
    print(f"Masmelo en http://{o.host}:{server.server_port} · datos en {o.data}")
    try:
        server.serve_forever(poll_interval=0.3)
    finally:
        daily.stop()
        app.db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
