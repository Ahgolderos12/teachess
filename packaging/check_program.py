"""Check a running Teachess: the web answers and the bundled engine analyses a game."""

import json
import sys
import time
import urllib.request
from typing import Any

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765"
PGN = """[White "Ana"]
[Black "Luis"]
[Result "1-0"]
[Date "2026.12.30"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0
"""


def call(path: str, body: dict[str, Any] | None = None) -> Any:
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(BASE + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as answer:
        content = answer.read()
        return json.loads(content) if path.startswith("/api") else content.decode()


def wait_for(what: str, seconds: float, ready: Any) -> Any:
    deadline = time.monotonic() + seconds
    problem: OSError | None = None
    while time.monotonic() < deadline:
        try:
            if value := ready():
                return value
        except OSError as exc:  # also an error 500, which is not the same as no answer
            problem = exc
        time.sleep(0.5)
    raise SystemExit(f"Timed out: {what} ({problem})")


def analysed() -> Any:
    games = call("/api/games")["games"]
    if not games:
        return None
    detail = call(f"/api/games/{games[0]['id']}")
    return detail if detail["analyzed_depth"] == status["engine_depth"] else None


started = time.monotonic()
status = wait_for("start", 120, lambda: call("/api/status"))
print(f"Started in {time.monotonic() - started:.1f} s: {status}")
assert status["stockfish"] and not status["coach"]["web_enabled"]
# Each player's own free AI, never the Claude subscription of whoever is using the computer.
assert call("/api/teacher")["choices"] == ["openrouter"]
assert '<div id="root">' in call("/")
call("/api/imports", {"platform": "pgn", "user": "Luis", "pgn": PGN, "analyze": True})
game = wait_for("full analysis", 180, analysed)

assert game["moves"][5]["analysis"]["classification"] == "blunder", game["moves"][5]  # 3… Nf6
print(f"Analysed at depth {game['analyzed_depth']}: 3… Nf6 is a blunder")
