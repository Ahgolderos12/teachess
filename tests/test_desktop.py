"""Teachess as an installed program."""

import json
import os
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from teachess import desktop
from teachess.config import load_settings


@pytest.fixture
def server() -> Iterator[HTTPServer]:
    class Handler(BaseHTTPRequestHandler):
        body: dict[str, int] = {"games_analyzed": 0}

        def do_GET(self) -> None:
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps(self.body).encode())

        def log_message(self, *_: object) -> None:
            pass

    httpd = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield httpd
    httpd.shutdown()
    httpd.server_close()


def test_opening_it_twice_finds_the_first_one(
    server: HTTPServer, monkeypatch: pytest.MonkeyPatch
) -> None:
    port = server.server_port
    monkeypatch.setattr(desktop, "PORTS", [port])
    assert desktop.find_port() == (port, True)
    server.RequestHandlerClass.body = {}  # type: ignore[attr-defined]  # another program
    with pytest.raises(SystemExit):
        desktop.find_port()


def test_games_are_kept_outside_the_program(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(os, "environ", os.environ.copy())
    monkeypatch.setenv("ANTHROPIC_API_KEY", "somebody's")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))
    monkeypatch.delenv("TEACHESS_DATA", raising=False)
    engine = tmp_path / "program" / "engine" / "stockfish.exe"
    engine.parent.mkdir(parents=True)
    engine.touch()
    desktop.configure(tmp_path / "program", desktop.data_dir())
    settings = load_settings()
    assert settings.stockfish_path == engine
    assert settings.db_path == tmp_path / "local" / "Teachess" / "teachess.sqlite"
    assert settings.db_path.parent.is_dir() and os.environ["ANTHROPIC_API_KEY"] == ""
