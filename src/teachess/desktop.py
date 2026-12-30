"""Teachess as an installed program (Windows installer): `python -m teachess.desktop`.

Everything it needs comes with it. The games live in the user's own folder, outside the
program's, so installing a newer version keeps them.
"""

import json
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from dataclasses import replace
from pathlib import Path

PROGRAM = Path(__file__).resolve().parents[3]  # <program>/app/src/teachess/desktop.py
PORTS = range(8765, 8775)  # not 8000: that is `teachess serve`
STARTUP_SECONDS = 120


def data_dir() -> Path:
    if custom := os.environ.get("TEACHESS_DATA"):
        return Path(custom)
    base = os.environ.get("LOCALAPPDATA")
    return Path(base) / "Teachess" if base else Path.home() / ".teachess"


def configure(program: Path, data: Path) -> None:
    """Point the settings at the bundled engine and the user's folder, whatever `.env` says."""
    data.mkdir(parents=True, exist_ok=True)
    engine = next(iter(sorted((program / "engine").glob("stockfish*"))), None)
    os.environ.update(
        TEACHESS_DB=str(data / "teachess.sqlite"),
        TEACHESS_ACCOUNTS_DIR=str(data / "accounts"),
        TEACHESS_BACKUP_DIR=str(data / "backups"),
        STOCKFISH_PATH=str(engine or ""),
        ANTHROPIC_API_KEY="",  # never spend somebody's API credits by surprise
    )


def find_port() -> tuple[int, bool]:
    """The port to use, and whether Teachess is already running there."""
    for port in PORTS:
        with socket.socket() as probe:
            probe.settimeout(1)
            if probe.connect_ex(("127.0.0.1", port)) != 0:
                return port, False
        if _is_teachess(port):
            return port, True
    raise SystemExit("No hay ningún puerto libre para abrir Teachess.")


def _is_teachess(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/status", timeout=5) as answer:
            return "games_analyzed" in json.load(answer)
    except (OSError, ValueError):
        return False


def _open_when_ready(port: int) -> None:
    deadline = time.monotonic() + STARTUP_SECONDS
    while time.monotonic() < deadline:
        if _is_teachess(port):
            webbrowser.open(f"http://127.0.0.1:{port}")
            return
        time.sleep(0.3)


def main() -> None:
    open_browser = "--no-browser" not in sys.argv
    port, running = find_port()
    if running:
        if open_browser:
            webbrowser.open(f"http://127.0.0.1:{port}")
        return
    print("Abriendo Teachess…", flush=True)
    configure(PROGRAM, data_dir())

    from teachess import cli  # slow to import: after the first message
    from teachess.api.app import create_app
    from teachess.config import load_settings
    from teachess.ingest.http import make_client
    from teachess.update import LATEST_URL, Updater

    # The Teacher's AI is the player's own Claude Code: not offered to other people.
    config = replace(
        cli.web_config(load_settings(), ["127.0.0.1", "localhost"]),
        teacher_enabled=False,
        # The variable is for trying an update that is not published yet.
        updater=Updater(make_client, os.environ.get("TEACHESS_UPDATE_URL") or LATEST_URL),
    )
    if open_browser:
        threading.Thread(target=_open_when_ready, args=(port,), daemon=True).start()
    print(f"Teachess está en http://127.0.0.1:{port}")
    print("Deja esta ventana abierta mientras lo usas. Para salir, ciérrala.", flush=True)
    cli._run_web(create_app(config), "127.0.0.1", port)


if __name__ == "__main__":
    main()
