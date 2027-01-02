"""The older games are downloaded once, in the background, and analysed after the latest ones."""

import asyncio
import json
from collections.abc import Callable
from concurrent.futures import Future
from contextlib import nullcontext
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import chess
import httpx
import pytest
from fastapi.testclient import TestClient

from teachess import browser
from teachess.api.app import ApiConfig, create_app
from teachess.api.history import History
from teachess.api.jobs import JobManager
from teachess.db import repository as repo
from teachess.engine.models import PositionEval
from teachess.ingest import lichess
from tests.test_api import InlineExecutor
from tests.test_browser import FakePage, in_page

PLAYER = "https://api.chess.com/pub/player/ana/games"
MONTHS = ["2026/09", "2026/10", "2026/11", "2026/12"]


def chesscom_game(month: str, day: int) -> dict[str, Any]:
    end = datetime.strptime(f"{month}/{day}", "%Y/%m/%d").replace(tzinfo=UTC)
    pgn = f'[White "ana"]\n[Black "r{month}-{day}"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1\n'
    return {
        "url": f"https://www.chess.com/game/live/{month.replace('/', '')}{day:02}",
        "pgn": pgn,
        "rules": "chess",
        "end_time": int(end.timestamp()),
        "time_class": "rapid",
        "time_control": "600",
    }


class ChessCom:
    def __init__(self, per_month: int = 3) -> None:
        self.pages: dict[str, Any] = {
            f"{PLAYER}/{m}": {"games": [chesscom_game(m, d + 1) for d in range(per_month)]}
            for m in MONTHS
        }
        self.pages[f"{PLAYER}/archives"] = {"archives": [f"{PLAYER}/{m}" for m in MONTHS]}
        self.asked: list[str] = []
        self.down: set[str] = set()

    def client(self) -> httpx.Client:
        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            self.asked.append(url.removeprefix(f"{PLAYER}/"))
            if url in self.down or url not in self.pages:
                return httpx.Response(500)
            return httpx.Response(200, json=self.pages[url])

        return httpx.Client(transport=httpx.MockTransport(handler))


@pytest.fixture
def site() -> ChessCom:
    return ChessCom()


class AnyEngine:
    def analyse(self, board: chess.Board, depth: int) -> PositionEval:
        move = next((m.uci() for m in board.legal_moves), None)
        return PositionEval(20, None, move, (move,) if move else (), depth)


def make_history(tmp_path: Path, site: ChessCom, max_games: int = 100) -> History:
    jobs = JobManager(InlineExecutor())  # type: ignore[arg-type]
    return History(
        jobs, tmp_path / "t.sqlite", site.client, lambda: [("chesscom", "ana")], max_games
    )


def stored(tmp_path: Path) -> list[str]:
    with repo.connect(tmp_path / "t.sqlite") as conn:
        return [g.game.external_id for g in repo.list_games(conn)]


def test_brings_every_month_once(tmp_path: Path, site: ChessCom) -> None:
    history = make_history(tmp_path, site)
    assert history.complete() == set()
    history.start()
    assert len(stored(tmp_path)) == 12 and stored(tmp_path)[0] == "live/20261203"
    assert history.complete() == {"ana"} and history.downloading() is None
    site.asked.clear()
    history.start()
    assert site.asked == []

    history.reopen("chesscom", "ana")
    history.start()
    assert len(stored(tmp_path)) == 12 and history.complete() == {"ana"}


def test_goes_on_where_it_stopped(tmp_path: Path, site: ChessCom) -> None:
    site.down = {f"{PLAYER}/2026/09"}
    history = make_history(tmp_path, site)
    history.start()
    assert len(stored(tmp_path)) == 9 and history.complete() == set()
    site.down.clear()
    site.asked.clear()
    history.start()
    assert site.asked == ["archives", "2026/12", "2026/11", "2026/09"]  # those two may change
    assert len(stored(tmp_path)) == 12 and history.complete() == {"ana"}


def test_stops_at_the_limit(tmp_path: Path, site: ChessCom) -> None:
    history = make_history(tmp_path, site, max_games=5)
    history.start()
    assert len(stored(tmp_path)) == 5 and history.complete() == {"ana"}


def test_lichess_history_goes_back_page_by_page(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(lichess, "PAGE", 2)
    newest = datetime(2026, 12, 1, tzinfo=UTC)
    games = [(f"g{i}", newest - timedelta(days=i)) for i in range(5)]
    asked: list[str | None] = []

    def handler(request: httpx.Request) -> httpx.Response:
        until = request.url.params.get("until")
        asked.append(until)
        page = [g for g in games if until is None or g[1].timestamp() * 1000 <= int(until)]
        text = "\n".join(
            f'[Site "https://lichess.org/{name}"]\n[White "ana"]\n[Black "x"]\n[Result "1-0"]\n'
            f'[UTCDate "{at:%Y.%m.%d}"]\n[UTCTime "{at:%H:%M:%S}"]\n\n1. e4 1-0\n'
            for name, at in page[:2]
        )
        return httpx.Response(200, text=text)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    known: set[str] = set()
    done: list[str] = []
    for name, page in lichess.history(client, "ana", [], known):
        known |= {g.external_id for g in page}
        done.append(name)
    assert known == {"g0", "g1", "g2", "g3", "g4"} and asked[0] is None
    asked.clear()
    assert list(lichess.history(client, "ana", done[:1], known))
    assert asked[0] == done[0]


def web(tmp_path: Path, site: ChessCom, **options: Any) -> ApiConfig:
    config = ApiConfig(
        db_path=tmp_path / "t.sqlite",
        engine_depth=18,
        open_engine=lambda: nullcontext(AnyEngine()),
        http_client=site.client,
        stockfish_configured=True,
        model="",
        effort="medium",
        default_users={"chesscom": "ana"},
        allowed_hosts=["*"],
        job_manager=JobManager(InlineExecutor()),  # type: ignore[arg-type]
        sync_max_games=2,
        history_games=100,
        teacher_enabled=False,
    )
    return replace(config, **options)


def test_sync_brings_the_latest_and_then_the_rest(tmp_path: Path, site: ChessCom) -> None:
    with TestClient(create_app(web(tmp_path, site))) as client:
        job = client.post("/api/sync").json()
        assert job["result"]["new"] == 2 and job["result"]["analyzed"] == 2
        games = client.get("/api/games").json()["games"]
        assert len(games) == 12
        assert [g["analyzed_depth"] for g in games] == [18] * 12
        status = client.get("/api/sync").json()
        assert (status["history"], status["refining"]) == (None, 0)


def test_only_the_opened_game_goes_beyond_the_limits(
    tmp_path: Path, site: ChessCom, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("teachess.api.app.REFINED_GAMES", 3)
    with TestClient(create_app(web(tmp_path, site, background_games=5))) as client:
        client.post("/api/sync")

        def depths() -> list[int | None]:
            return [g["analyzed_depth"] for g in client.get("/api/games").json()["games"]]

        assert depths() == [18, 18, 18, 12, 12, *[None] * 7]
        last = client.get("/api/games").json()["games"][-1]["id"]
        assert client.get(f"/api/games/{last}").json()["refining"] is True
        assert client.get(f"/api/games/{last}").json()["refining"] is False
        assert depths() == [18, 18, 18, 12, 12, *[None] * 6, 18]


def test_an_opened_game_does_not_wait_for_the_one_being_refined(
    tmp_path: Path, site: ChessCom
) -> None:
    class Busy(InlineExecutor):
        """The refiner never gets to the game."""

        def submit(self, fn: Callable[..., Any], *args: Any) -> "Future[Any]":
            return Future() if args[0].kind == "refine" else super().submit(fn, *args)

    make_history(tmp_path, site).start()
    config = web(tmp_path, site, job_manager=JobManager(Busy()))  # type: ignore[arg-type]
    with TestClient(create_app(config)) as client:
        assert client.get("/api/games/1").json()["refining"] is True
        assert client.get("/api/games/1").json()["analyzed_depth"] == 12


def test_a_game_that_cannot_be_analysed_is_not_waited_for(tmp_path: Path, site: ChessCom) -> None:
    class Broken:
        def analyse(self, board: chess.Board, depth: int) -> PositionEval:
            raise RuntimeError("engine died")

    make_history(tmp_path, site).start()
    config = web(tmp_path, site, open_engine=lambda: nullcontext(Broken()))
    with TestClient(create_app(config)) as client:
        client.get("/api/games/1")
        game = client.get("/api/games/1").json()
        assert (game["analyzed_depth"], game["refining"]) == (None, False)


def test_in_the_browser(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("anyio.to_thread.run_sync", browser._inline)
    monkeypatch.setattr("teachess.api.sync.STARTUP_DELAY_SECONDS", 0.0)
    monkeypatch.setattr("teachess.browser.ANALYSED_GAMES", 60)
    site = ChessCom(per_month=20)
    page = FakePage({url: (200, json.dumps(body)) for url, body in site.pages.items()})

    async def use(runtime: Any) -> None:
        async def ask(method: str, path: str, body: Any = None) -> Any:
            text = (await runtime.request(method, path, json.dumps(body) if body else None))[1]
            return json.loads(text)

        await ask("PUT", "/api/players", {"chesscom": "ana"})
        seen = set()
        for _ in range(3000):
            status = await ask("GET", "/api/sync")
            seen.add((status["history"] is not None, status["refining"] > 0))
            games = (await ask("GET", "/api/games"))["games"]
            analysed = [g for g in games if g["analyzed_depth"]]
            if len(games) == 80 and len(analysed) == 60 and not status["refining"]:
                break
            await asyncio.sleep(0.005)
        assert (len(games), len(analysed)) == (80, 60)
        assert (False, True) in seen or (True, True) in seen
        assert len(page.evaluated) == 4  # the same moves in every game: nothing asked twice

    in_page(tmp_path, page, use)


def test_reading_the_history_again_tells_which_games_are_casual(
    tmp_path: Path, site: ChessCom
) -> None:
    make_history(tmp_path, site).start()  # lists that do not say it, as in an older version
    with repo.connect(tmp_path / "t.sqlite") as conn:
        assert {g.game.rated for g in repo.list_games(conn)} == {None}
    for month in MONTHS:
        for day, game in enumerate(site.pages[f"{PLAYER}/{month}"]["games"]):
            game["rated"] = day != 0
    history = make_history(tmp_path, site)
    history.reopen("chesscom", "ana")
    history.start()
    with repo.connect(tmp_path / "t.sqlite") as conn:
        rated = [g.game.rated for g in repo.list_games(conn)]
    assert rated.count(False) == 4 and rated.count(True) == 8
