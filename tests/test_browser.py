"""The program as it runs inside a web page: the page evaluates and downloads."""

import asyncio
import json
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import chess
import pytest

from teachess import browser
from teachess.browser import Runtime, check_copy
from teachess.db import repository as repo
from tests.test_openrouter import stream
from tests.test_openrouter import use as call

PGN = """[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.12.20"]
[White "ana"]
[Black "rival"]
[Result "0-1"]
[WhiteElo "900"]
[BlackElo "910"]
[TimeControl "600"]
[EndTime "10:00:00 GMT+0000"]

1. f3 e5 2. g4 Qh4# 0-1
"""
MONTH = "https://api.chess.com/pub/player/ana/games/2026/12"


@pytest.fixture(autouse=True)
def no_threads(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("anyio.to_thread.run_sync", browser._inline)
    monkeypatch.setattr("teachess.ingest.http.RATE_LIMIT_WAIT_SECONDS", 0)


class FakePage:
    """Material is the only thing its engine sees; its internet is a dictionary."""

    def __init__(self, urls: dict[str, tuple[int, str]] | None = None, broken: bool = False):
        self.urls = urls or {}
        self.broken = broken
        self.evaluated: list[str] = []
        self.downloaded: list[str] = []
        self.posted: list[dict[str, str]] = []
        self.answers: list[dict[str, Any]] = []  # of the Teacher's AI, in order

    async def evaluate(self, request: str) -> str:
        await asyncio.sleep(0)
        if self.broken:
            raise RuntimeError("unreachable")
        asked = json.loads(request)
        answers = []
        for position in asked["positions"]:
            self.evaluated.append(position)
            fen, _, moves = position.removeprefix("position fen ").partition(" moves ")
            board = chess.Board(fen)
            for move in moves.split():
                board.push_uci(move)
            legal = [m.uci() for m in board.legal_moves][:2]
            answers.append(
                [
                    {"depth": asked["depth"], "cp": 30 - 40 * i, "mate": None, "pv": [move]}
                    for i, move in enumerate(legal)
                ]
            )
        return json.dumps(answers)

    async def download(self, request: str) -> str:
        await asyncio.sleep(0)
        asked = json.loads(request)
        url = asked["url"]
        self.downloaded.append(url)
        if "body" in asked:
            self.posted.append(asked)
            return json.dumps(self.answers.pop(0))
        if url not in self.urls:
            raise RuntimeError("Failed to fetch")
        status, body = self.urls[url]
        return json.dumps({"status": status, "body": body})


async def ask(runtime: Runtime, method: str, path: str, body: Any = None) -> tuple[int, Any]:
    status, text = await runtime.request(method, path, json.dumps(body) if body else None)
    return status, json.loads(text)


async def finish(runtime: Runtime, job: dict[str, Any]) -> dict[str, Any]:
    for _ in range(500):
        _, job = await ask(runtime, "GET", f"/api/jobs/{job['id']}")
        if job["status"] in ("done", "error"):
            return job
        await asyncio.sleep(0.01)
    raise AssertionError(f"job still {job}")


def in_page(tmp_path: Path, page: FakePage, use: Callable[[Runtime], Awaitable[None]]) -> None:
    async def run() -> None:
        runtime = Runtime(page, tmp_path / "t.sqlite")
        await runtime.start()
        try:
            await use(runtime)
        finally:
            await runtime.stop()

    asyncio.run(run())


def test_import_analyse_and_explore_a_game(tmp_path: Path) -> None:
    page = FakePage()

    async def use(runtime: Runtime) -> None:
        two = PGN + "\n" + PGN.replace("rival", "otra").replace("2. g4 Qh4#", "2. h3 *")
        body = {"platform": "pgn", "user": "ana", "pgn": two, "analyze": True}
        _, job = await ask(runtime, "POST", "/api/imports", body)
        job = await finish(runtime, job)
        assert job["error"] is None
        assert (job["result"]["new"], job["result"]["analysis"]["analyzed"]) == (2, 2)
        assert len(page.evaluated) == 5  # the checkmate needs no engine; none is asked twice

        _, game = await ask(runtime, "GET", "/api/games/1")
        assert [move["san"] for move in game["moves"]] == ["f3", "e5", "g4", "Qh4#"]

        move = {"fen": chess.STARTING_FEN, "move": "e2e4", "game_id": 1}
        status, answer = await ask(runtime, "POST", "/api/engine/move", move)
        assert status == 200 and answer["move"].endswith("e4")
        assert len(page.evaluated) == 6  # only the position after e4 was new

    in_page(tmp_path, page, use)


def test_download_from_chesscom(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    raw = {
        "url": "https://www.chess.com/game/live/7",
        "pgn": PGN,
        "rules": "chess",
        "end_time": 1766224800,
        "time_class": "rapid",
        "time_control": "600",
    }
    player = "https://api.chess.com/pub/player/ana"
    page = FakePage(
        {
            f"{player}/games/archives": (200, json.dumps({"archives": [MONTH]})),
            MONTH: (200, json.dumps({"games": [raw]})),
        }
    )

    async def use(runtime: Runtime) -> None:
        body = {"platform": "chesscom", "user": "ana"}
        job = await finish(runtime, (await ask(runtime, "POST", "/api/imports", body))[1])
        assert job["result"]["new"] == 1
        assert page.downloaded.count(MONTH) == 1
        missing = {"platform": "lichess", "user": "ana"}
        job = await finish(runtime, (await ask(runtime, "POST", "/api/imports", missing))[1])
        assert "No se pudo conectar con lichess.org" in job["error"]

    in_page(tmp_path, page, use)


def test_waits_when_the_site_asks_for_a_pause(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(browser, "RATE_LIMIT_WAIT_SECONDS", 0)
    page = FakePage({"https://api.chess.com/pub/player/ana/games/archives": (429, "")})

    async def use(runtime: Runtime) -> None:
        body = {"platform": "chesscom", "user": "ana"}
        job = await finish(runtime, (await ask(runtime, "POST", "/api/imports", body))[1])
        assert "Límite de peticiones" in job["error"]
        assert len(page.downloaded) == 2

    in_page(tmp_path, page, use)


def test_a_broken_engine_ends_the_job(tmp_path: Path) -> None:
    async def use(runtime: Runtime) -> None:
        body = {"platform": "pgn", "user": "ana", "pgn": PGN, "analyze": True}
        job = await finish(runtime, (await ask(runtime, "POST", "/api/imports", body))[1])
        assert "Stockfish ha fallado" in job["error"]
        request = {"fen": chess.STARTING_FEN}
        assert (await ask(runtime, "POST", "/api/engine/evaluate", request))[0] == 503

    in_page(tmp_path, FakePage(broken=True), use)


def test_the_free_ai_answers_without_a_server(tmp_path: Path) -> None:
    page = FakePage()

    def says(*deltas: dict[str, Any]) -> dict[str, Any]:
        return {"status": 200, "body": stream(*deltas).text}

    async def question(runtime: Runtime, chat: str, text: str) -> list[dict[str, Any]]:
        path = f"/api/teacher/chats/{chat}/messages"
        body = {"text": text, "screen": {"game_id": 1, "ply": 3}}
        status, events = await runtime.request("POST", path, json.dumps(body))
        assert status == 200
        return [json.loads(line[6:]) for line in events.splitlines() if line]

    async def use(runtime: Runtime) -> None:
        body = {"platform": "pgn", "user": "ana", "pgn": PGN, "analyze": True}
        await finish(runtime, (await ask(runtime, "POST", "/api/imports", body))[1])
        _, info = await ask(runtime, "GET", "/api/teacher")
        assert info == {
            "enabled": True,
            "available": False,
            "ai": "openrouter",
            "choices": ["openrouter"],
        }

        home = "https://example.com/teachess/"
        _, leave = await ask(runtime, "POST", "/api/teacher/connection", {"callback_url": home})
        assert "callback_url=https%3A%2F%2Fexample.com%2Fteachess%2F" in leave["url"]
        code = {"code": "c", "verifier": leave["verifier"]}
        page.answers = [{"status": 403, "body": ""}, {"status": 200, "body": '{"key": "k"}'}]
        assert (await ask(runtime, "POST", "/api/teacher/connection/code", code))[0] == 502
        _, info = await ask(runtime, "POST", "/api/teacher/connection/code", code)
        assert info["available"] is True
        assert json.loads(page.posted[-1]["body"])["code_verifier"] == leave["verifier"]

        # It writes in the memory, shows two boards, evaluates a new position and answers. The
        # code runs again after each step, but nothing is written, shown or asked for twice.
        thought = '{"game_id": 1, "move_number": 2, "color": "white", "text": "Quería espacio"}'
        after_e4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"
        page.answers = [
            says(call("save_player_thought", thought)),
            says(call("show_position", json.dumps({"fen": chess.STARTING_FEN}))),
            says(call("show_position", json.dumps({"fen": after_e4}))),
            says(call("evaluate_position", json.dumps({"fen": after_e4}))),
            says({"content": "Mira h4."}),
        ]
        page.posted.clear()
        evaluated = len(page.evaluated)
        _, chat = await ask(runtime, "POST", "/api/teacher/chats")
        events = await question(runtime, chat["chat_id"], "¿Por qué falla?")
        boards = [e["board"]["fen"] for e in events if e["type"] == "board"]
        assert boards == [chess.STARTING_FEN, after_e4]
        assert [e["text"] for e in events if e["type"] == "text"] == ["Mira h4."]
        assert events[-1]["type"] == "done"
        assert len(page.posted) == 5 and len(page.evaluated) == evaluated + 1
        assert {asked["authorization"] for asked in page.posted} == {"Bearer k"}
        _, memory = await ask(runtime, "GET", "/api/users/ana/memory")
        assert [said["text"] for said in memory["said"]] == ["Quería espacio"]

        # Full: it says so at once instead of making the player wait.
        page.answers = [{"status": 429, "body": ""}]
        events = await question(runtime, chat["chat_id"], "¿Y ahora?")
        assert events[-1]["type"] == "error" and "llena" in events[-1]["message"]
        page.answers = [says({"content": "Sí."})]
        assert (await question(runtime, chat["chat_id"], "¿Y ahora?"))[-1]["type"] == "done"

    in_page(tmp_path, page, use)


def test_check_copy(tmp_path: Path) -> None:
    repo.connect(tmp_path / "good.sqlite").close()
    check_copy((tmp_path / "good.sqlite").read_bytes(), tmp_path / "check.sqlite")
    with pytest.raises(ValueError, match="no es una copia"):
        check_copy(b"not a database at all", tmp_path / "check.sqlite")
    assert not (tmp_path / "check.sqlite").exists()
