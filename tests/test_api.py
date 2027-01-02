import json
import re
from collections.abc import Callable, Iterator
from concurrent.futures import Future
from contextlib import AbstractContextManager, closing, nullcontext
from dataclasses import replace
from pathlib import Path
from typing import Any

import chess
import httpx
import pytest
from fastapi.testclient import TestClient

from teachess.api.app import ApiConfig, create_app
from teachess.api.jobs import JobManager, Progress
from teachess.api.serializers import game_detail
from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.analysis import analyse_game
from teachess.engine.models import QUICK_DEPTH, Engine
from teachess.engine.shared import unpack_game
from teachess.engine.stockfish import StockfishNotConfiguredError
from teachess.ingest import http
from teachess.ingest.models import ImportedGame
from tests.fakes import (
    SCHOLAR_PGN,
    SCRIPT,
    FakeAnthropic,
    ScriptedEngine,
    api_message,
    read,
    text_block,
)

LICHESS_PGN = (
    '[Site "https://lichess.org/Abc12345"]\n[White "Bob"]\n[Black "alice"]\n[Result "1-0"]\n'
    '[UTCDate "2026.10.01"]\n[UTCTime "10:00:00"]\n[Opening "Scholar\'s Mate"]\n\n'
    + SCHOLAR_PGN
    + "\n"
)
FEN_BEFORE_NF6 = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3"


class InlineExecutor:
    """Runs jobs synchronously so tests are deterministic."""

    def submit(self, fn: Callable[..., Any], *args: Any) -> "Future[Any]":
        future: Future[Any] = Future()
        future.set_result(fn(*args))
        return future

    def shutdown(self, wait: bool = True, cancel_futures: bool = False) -> None:
        return None


def lichess_transport(request: httpx.Request) -> httpx.Response:
    return httpx.Response(200, text=LICHESS_PGN)


def scripted_engine() -> AbstractContextManager[Engine]:
    return nullcontext(ScriptedEngine())


def no_stockfish() -> AbstractContextManager[Engine]:
    raise StockfishNotConfiguredError("STOCKFISH_PATH no está configurado.")


@pytest.fixture
def config(tmp_path: Path) -> ApiConfig:
    web = tmp_path / "dist"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<html>teachess</html>")
    (web / "assets" / "app.js").write_text("console.log('ok')")
    (tmp_path / "secret.txt").write_text("secret")
    return ApiConfig(
        db_path=tmp_path / "web.sqlite",
        engine_depth=10,
        open_engine=scripted_engine,
        http_client=lambda: http.make_client(transport=httpx.MockTransport(lichess_transport)),
        stockfish_configured=True,
        model="claude-opus-5-5",
        effort="medium",
        default_users={"chesscom": None, "lichess": "alice"},
        static_dir=web,
        allowed_hosts=["testserver"],
        job_manager=JobManager(InlineExecutor()),  # type: ignore[arg-type]
    )


def make_client(config: ApiConfig) -> Iterator[TestClient]:
    with TestClient(create_app(config)) as client:
        yield client


@pytest.fixture
def client(config: ApiConfig) -> Iterator[TestClient]:
    yield from make_client(config)


def ok(response: httpx.Response, status: int = 200) -> Any:
    assert response.status_code == status, response.text
    return response.json()


def import_and_analyse(client: TestClient) -> dict[str, Any]:
    job = ok(client.post("/api/imports", json={"platform": "lichess", "analyze": True}), 202)
    assert job["status"] == "done", job
    return job


def test_status_on_empty_database(client: TestClient) -> None:
    status = ok(client.get("/api/status"))
    assert status["games"] == 0 and status["users"] == []
    assert status["stockfish"] is True
    assert status["coach"] == {
        "web_enabled": False,
        "model": "claude-opus-5-5",
        "mcp_command": "/mcp__teachess__coach",
    }


def test_import_then_analyse_in_one_job(client: TestClient) -> None:
    job = import_and_analyse(client)
    assert job["result"]["new"] == 1 and job["result"]["username"] == "alice"
    assert job["result"]["analysis"]["analyzed"] == 1
    assert ok(client.get(f"/api/jobs/{job['id']}"))["status"] == "done"

    again = ok(client.post("/api/imports", json={"platform": "lichess"}), 202)
    assert (again["result"]["new"], again["result"]["existing"]) == (0, 1)

    games = ok(client.get("/api/games"))["games"]
    assert len(games) == 1
    game = games[0]
    assert game["opponent"] == "Bob" and game["user_result"] == "loss"
    assert game["opening"] == "Scholar's Mate"
    assert game["rating_change"] is None  # the PGN does not state it
    assert game["summary"]["counts"] == {"inaccuracy": 0, "mistake": 0, "blunder": 1}
    assert game["moment"]["move"] == "3...Nf6" and game["moment"]["badge"] == "blunder"
    assert ok(client.get("/api/games", params={"user": "nobody"}))["games"] == []
    assert ok(client.get("/api/status"))["users"] == ["alice"]


def test_an_import_says_which_game_to_open(client: TestClient) -> None:
    job = import_and_analyse(client)
    assert job["game_id"] == job["result"]["game_id"] == 1

    mine = f'[White "Me"]\n[Black "Eve"]\n[Date "2020.01.05"]\n[Result "1-0"]\n\n{SCHOLAR_PGN}'
    body = {"platform": "pgn", "user": "Me", "pgn": mine, "color": "white", "analyze": True}
    added = ok(client.post("/api/imports", json=body), 202)
    assert added["result"]["new"] == 1 and added["game_id"] == added["result"]["game_id"] == 2
    again = ok(client.post("/api/imports", json=body), 202)  # the same file: the same game
    assert again["result"]["new"] == 0 and again["result"]["game_id"] == 2

    several = "\n\n".join(
        re.sub(r'\[Date "[^"]*"\]', f'[Date "2020.01.0{day}"]', mine) for day in (1, 2)
    )
    many = ok(client.post("/api/imports", json={**body, "pgn": several}), 202)
    assert many["result"]["new"] == 2
    assert many["game_id"] is None and many["result"]["game_id"] is None


def test_opening_the_game_being_imported_does_not_analyse_it_twice(
    config: ApiConfig, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[Any] = []
    found = Progress.found

    def open_it(progress: Progress, game_id: int) -> None:
        found(progress, game_id)
        game = ok(client.get(f"/api/games/{game_id}"))
        live = ok(client.get(f"/api/games/{game_id}/live"))
        seen.append((game["analyzed_depth"], game["refining"], live["working"]))

    monkeypatch.setattr(Progress, "found", open_it)
    for client in make_client(config):
        job = import_and_analyse(client)
        assert seen == [(None, True, True)] and job["result"]["analysis"]["analyzed"] == 1


def test_import_validation_and_failures(config: ApiConfig, client: TestClient) -> None:
    assert client.post("/api/imports", json={"platform": "chesscom"}).status_code == 400
    assert client.post("/api/imports", json={"platform": "pgn", "user": "x"}).status_code == 400
    assert client.post("/api/imports", json={"platform": "xyz"}).status_code == 422

    def failing(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404)

    broken = replace(
        config, http_client=lambda: http.make_client(transport=httpx.MockTransport(failing))
    )
    for broken_client in make_client(broken):
        job = ok(broken_client.post("/api/imports", json={"platform": "lichess"}), 202)
        assert job["status"] == "error" and job["error"]


def test_import_pgn_text(client: TestClient) -> None:
    body = {"platform": "pgn", "user": "Me", "pgn": SCHOLAR_PGN, "color": "white"}
    job = ok(client.post("/api/imports", json=body), 202)
    assert job["result"]["new"] == 1
    game = ok(client.get("/api/games"))["games"][0]
    assert game["platform"] == "pgn" and game["user_color"] == "white"
    assert game["summary"] is None  # not analysed


def test_fix_the_player_of_an_imported_game_and_delete_it(client: TestClient) -> None:
    pgn = f'[White "Carol"]\n[Black "Bob"]\n[Result "1-0"]\n\n{SCHOLAR_PGN}'
    body = {"platform": "pgn", "user": "Bob", "pgn": pgn, "analyze": True}
    assert ok(client.post("/api/imports", json=body), 202)["result"]["username"] == "Bob"
    before = ok(client.get("/api/games/1"))
    rival = "white" if before["user_color"] == "black" else "black"

    fixed = ok(client.put("/api/games/1/player", json={"color": rival}))
    assert fixed == {"username": "Carol", "user_color": rival}
    after = ok(client.get("/api/games/1"))
    assert after["opponent"] == "Bob" and after["user_result"] != before["user_result"]
    assert after["summary"]["accuracy"] == before["summary"]["opponent_accuracy"]

    assert ok(client.delete("/api/games/1")) == {"deleted": True}
    assert ok(client.get("/api/games"))["games"] == []
    assert client.delete("/api/games/1").status_code == 404


def test_own_account_in_a_pgn_and_downloaded_games_are_protected(client: TestClient) -> None:
    pgn = f'[White "Bob"]\n[Black "Alice"]\n[Result "1-0"]\n\n{SCHOLAR_PGN}'
    body = {"platform": "pgn", "user": "Bob", "pgn": pgn, "analyze": True}
    result = ok(client.post("/api/imports", json=body), 202)["result"]
    assert result["username"] == "alice" and result["analysis"]["analyzed"] == 1

    import_and_analyse(client)
    for game in ok(client.get("/api/games"))["games"]:
        if game["platform"] == "lichess":
            assert client.delete(f"/api/games/{game['id']}").status_code == 409
            url = f"/api/games/{game['id']}/player"
            assert client.put(url, json={"color": "white"}).status_code == 409


def test_analysis_without_stockfish_keeps_the_import(config: ApiConfig) -> None:
    for no_engine in make_client(replace(config, open_engine=no_stockfish)):
        job = ok(no_engine.post("/api/imports", json={"platform": "lichess", "analyze": True}), 202)
        assert job["status"] == "done" and job["result"]["new"] == 1
        assert "STOCKFISH_PATH" in job["result"]["analysis_error"]
        failed = ok(no_engine.post("/api/analyses", json={"user": "alice"}), 202)
        assert failed["status"] == "error" and "STOCKFISH_PATH" in failed["error"]


def test_analyses(client: TestClient) -> None:
    ok(client.post("/api/imports", json={"platform": "lichess"}), 202)
    job = ok(client.post("/api/analyses", json={"user": "alice", "depth": 12}), 202)
    assert job["result"] == {"analyzed": 1, "depth": 12, "game_ids": [1]}
    assert client.post("/api/analyses", json={"user": "alice"}).status_code == 409
    assert client.post("/api/analyses", json={"game_id": 1}).status_code == 409
    redo = ok(client.post("/api/analyses", json={"game_id": 1, "reanalyze": True}), 202)
    assert redo["result"]["analyzed"] == 1
    assert client.post("/api/analyses", json={"game_id": 99}).status_code == 404
    assert client.post("/api/analyses", json={}).status_code == 422
    assert client.post("/api/analyses", json={"game_id": 1, "user": "a"}).status_code == 422


def test_game_detail_states_the_rating_change(config: ApiConfig, client: TestClient) -> None:
    def pgn(day: int, elo: int) -> ImportedGame:
        return ImportedGame(
            platform="chesscom",
            external_id=str(day),
            username="alice",
            user_color="white",
            white="alice",
            black="Bob",
            result="1-0",
            time_control="600",
            played_at=f"2026-11-0{day}T10:00:00+00:00",
            url=None,
            pgn=f'[WhiteElo "{elo}"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n',
        )

    with repo.connect(config.db_path) as conn:
        for game in (pgn(2, 1008), pgn(1, 1000)):
            repo.insert_game(conn, game)
    assert [ok(client.get(f"/api/games/{i}"))["rating_change"] for i in (1, 2)] == [8, None]


def test_game_detail(client: TestClient) -> None:
    ok(client.post("/api/imports", json={"platform": "lichess"}), 202)
    unanalysed = ok(client.get("/api/games/1"))
    assert [m["san"] for m in unanalysed["moves"]][-1] == "Qxf7#"
    assert all(m["analysis"] is None for m in unanalysed["moves"])

    ok(client.post("/api/analyses", json={"game_id": 1}), 202)
    game = ok(client.get("/api/games/1"))
    assert game["start_fen"].startswith("rnbqkbnr/pppppppp")
    assert game["moves"][0]["analysis"]["badge"] == "book"
    assert game["moves"][0]["analysis"]["accuracy"] == 100.0
    assert game["moves"][5]["analysis"]["accuracy"] < 5  # allows mate
    assert game["book"] == {
        "eco": "C20",
        "name": "King's Pawn Game: Wayward Queen Attack",
        "last_ply": 5,
        "exit_ply": 6,  # 3... Nf6
        "exit_by_user": game["moves"][5]["by_user"],
        "alternatives": ["Nh6"],
    }
    assert game["start_eval"]["text"] == "+0.30"
    moves = game["moves"]
    assert len(moves) == 7
    nf6 = moves[5]
    assert (nf6["label"], nf6["san"], nf6["by_user"], nf6["color"]) == (
        "3...",
        "Nf6",
        True,
        "black",
    )
    assert nf6["fen_before"] == FEN_BEFORE_NF6
    assert nf6["analysis"]["classification"] == "blunder"
    assert nf6["analysis"]["best_move_san"] == "g6"
    assert nf6["analysis"]["best_move_uci"] == "g7g6"
    assert nf6["analysis"]["eval_after"]["white_win_pct"] == 100.0
    assert nf6["analysis"]["level"] is None  # the PGN has no ratings
    assert moves[0]["clock_seconds"] == 600.0
    assert moves[-1]["analysis"]["eval_after"]["text"] == "1-0"
    assert client.get("/api/games/42").status_code == 404


def test_mistakes_get_a_level_for_the_rating_of_who_moved() -> None:
    headers = '[WhiteElo "2500"]\n[BlackElo "990"]\n\n'
    game = ImportedGame(
        platform="lichess",
        external_id="1",
        username="alice",
        user_color="black",
        white="Bob",
        black="alice",
        result="1-0",
        time_control="600",
        played_at=None,
        url=None,
        pgn=headers + SCHOLAR_PGN,
    )
    analysis = analyse_game(read(SCHOLAR_PGN), ScriptedEngine(), 10)
    detail = game_detail(StoredGame(1, game, "2026-10-01", 10), None, analysis)
    levels = {m["ply"]: m["analysis"]["level"] for m in detail["moves"]}
    assert levels[6] == "visible"  # 3...Nf6 allows mate in one
    assert detail["moves"][2]["analysis"]["classification"] == "mistake"
    assert levels[3] == "visible"  # 2. Qh5, the rival's: hard to see for 990, not for 2500


def test_game_story_and_practice(client: TestClient) -> None:
    ok(client.post("/api/imports", json={"platform": "lichess"}), 202)
    unanalysed = ok(client.get("/api/games/1"))
    assert unanalysed["story"] is None and unanalysed["exercises"] == 0
    assert ok(client.get("/api/games/1/exercises"))["exercises"] == []

    ok(client.post("/api/analyses", json={"game_id": 1}), 202)
    game = ok(client.get("/api/games/1"))
    assert game["story"]["ply"] == 6 and "3...Nf6" in game["story"]["text"]
    assert game["exercises"] == 1
    practice = ok(client.get("/api/games/1/exercises"))
    assert practice["opponent"] == "Bob"
    [exercise] = practice["exercises"]
    assert exercise["ply"] == 6 and exercise["review"] is False
    # Failing it here schedules the review, and it can still be practised again.
    answer = {"game_id": 1, "ply": 6, "move": "Nf6"}
    assert ok(client.post("/api/exercises/answers", json=answer))["next_review"]
    assert ok(client.get("/api/games/1/exercises"))["exercises"][0]["review"] is True
    assert client.get("/api/games/42/exercises").status_code == 404


def test_game_insights_and_openings(client: TestClient) -> None:
    ok(client.post("/api/imports", json={"platform": "lichess", "user": "alice"}), 202)
    assert client.get("/api/games/999/insights").status_code == 404
    import_and_analyse(client)
    [game] = [g for g in ok(client.get("/api/games"))["games"] if g["analyzed_depth"]][:1]
    insights = ok(client.get(f"/api/games/{game['id']}/insights"))
    assert set(insights) == {"opening", "phases", "time", "tactics"}
    assert insights["opening"]["record"]["games"] >= 1
    page = ok(client.get("/api/users/alice/openings"))
    assert sum(o["games"] for o in page["openings"]) >= 1
    assert all(o["decided_early"] <= o["games"] for o in page["openings"])
    [speed, *_] = page["time_classes"]
    same = ok(client.get(f"/api/users/alice/openings?time_class={speed}"))
    assert same["openings"] and same["time_classes"] == page["time_classes"]
    other = "daily" if speed != "daily" else "bullet"
    assert ok(client.get(f"/api/users/alice/openings?time_class={other}"))["openings"] == []
    assert client.get("/api/users/nadie/openings").status_code == 404
    trees = [ok(client.get(f"/api/users/alice/openings/tree/{c}")) for c in ("white", "black")]
    assert sum(tree["positions"][0]["games"] for tree in trees if tree["positions"]) >= 1
    assert client.get("/api/users/alice/openings/tree/green").status_code == 422


def test_user_report(client: TestClient) -> None:
    import_and_analyse(client)
    report = ok(client.get("/api/users/ALICE/report"))
    assert report["known_user"] is True
    assert report["games_analyzed"] == 1 and report["games_pending"] == 0
    assert report["counts"]["blunder"] == 1
    assert report["by_phase"]["opening"]["blunder"] == 1
    assert report["results"]["loss"] == 1
    assert [g["id"] for g in report["worst_games"]] == [1]
    assert ok(client.get("/api/users/nobody/report"))["known_user"] is False


def test_user_stats_and_diagnosis(client: TestClient) -> None:
    import_and_analyse(client)
    stats = ok(client.get("/api/users/ALICE/stats"))
    assert stats["user"] == "alice" and stats["games_analysed"] == 1
    assert stats["summary"]["record"]["losses"] == 1
    assert stats["errors"]["counts"]["blunder"] == 1
    assert stats["form"]["games"] == 1
    assert stats["form"]["terminations"]["loss"] == {"checkmate": 1}
    assert stats["diagnosis"]["window"]["games"] == 1
    assert [p["game_id"] for p in stats["timeline"]] == [1]
    [month] = stats["monthly"]
    assert month["badge_games"] == 1 and month["badges"]["blunder"] == 1
    diagnosis = ok(client.get("/api/users/alice/diagnosis?window=10"))
    assert diagnosis["window"]["games"] == 1 and diagnosis["notes"]
    assert client.get("/api/users/nobody/stats").status_code == 404
    assert client.get("/api/users/alice/diagnosis?window=1").status_code == 422


def test_user_today(client: TestClient) -> None:
    import_and_analyse(client)
    page = ok(client.get("/api/users/ALICE/today"))
    assert page["user"] == "alice" and page["focus"]["games"] == 1
    exercise = page["exercises"][0]
    assert exercise["fen"] == FEN_BEFORE_NF6 and exercise["best_san"] == "g6"
    answer = {"fen": exercise["fen"], "move": exercise["best_uci"], "game_id": exercise["game_id"]}
    assert ok(client.post("/api/engine/move", json=answer))["is_best"] is True
    assert page["streak"] == 0 and len(page["week"]) == 7
    assert client.get("/api/users/nobody/today").status_code == 404


def test_exercise_answers_are_remembered(client: TestClient) -> None:
    import_and_analyse(client)
    [exercise] = ok(client.get("/api/users/alice/today"))["exercises"]
    target = {"game_id": exercise["game_id"], "ply": exercise["ply"]}

    wrong = ok(client.post("/api/exercises/answers", json={**target, "move": "Nf6"}))
    assert wrong["solved"] is False and wrong["counted"] is True and wrong["next_review"]
    explanation = wrong["evaluation"]["explanation"]
    assert explanation["reason"] == "allows_mate"
    assert explanation["marks"]["position"] == "after"
    assert explanation["marks"]["arrows"] == [{"from": "h5", "to": "f7", "role": "mate"}]
    assert explanation["marks"]["squares"] == [{"square": "e8", "role": "king"}]
    # Trying again the same day is allowed, but the failure stays.
    right = ok(client.post("/api/exercises/answers", json={**target, "move": "g6"}))
    assert right["solved"] is True and right["counted"] is False
    assert right["next_review"] == wrong["next_review"]

    page = ok(client.get("/api/users/alice/today"))
    assert page["exercises"] == []
    assert page["progress"]["done"] == 1 and page["progress"]["solved"] == 0
    assert page["progress"]["next_review"] == wrong["next_review"]

    solution = ok(client.post("/api/exercises/answers", json=target))
    assert solution["evaluation"] is None and solution["solved"] is False
    rival = client.post("/api/exercises/answers", json={**target, "ply": 1})
    assert rival.status_code == 400 and "rival" in rival.json()["detail"]
    missing = client.post("/api/exercises/answers", json={"game_id": 9, "ply": 6})
    assert missing.status_code == 400


@pytest.mark.parametrize(
    ("fen", "problem"),
    [
        ("4k3/8/8/8/8/8/8/4K2R w K - 0 1", None),
        ("4k3/8/8/8/8/8/8/8 w - - 0 1", "Falta el rey blanco."),
        ("P3k3/8/8/8/8/8/8/4K3 w - - 0 1", "peones en la primera"),
        ("4k3/8/8/8/8/8/8/4R1K1 w - - 0 1", "el rey negro ya está en jaque"),
        ("4k3/8/8/8/8/8/8/4K3 w K - 0 1", "Para enrocar"),
        ("nope", "formato FEN"),
    ],
)
def test_position_of_the_editor(client: TestClient, fen: str, problem: str | None) -> None:
    problems = ok(client.post("/api/positions/check", json={"fen": fen}))["problems"]
    assert len(problems) == (0 if problem is None else 1)
    assert problem is None or problem in problems[0]


def test_engine_endpoints(config: ApiConfig, client: TestClient) -> None:
    evaluation = ok(client.post("/api/engine/evaluate", json={"fen": FEN_BEFORE_NF6}))
    assert evaluation["best_move"] == "g6" and evaluation["eval"] == "-1.00"
    first = ok(client.post("/api/engine/evaluate", json={"fen": FEN_BEFORE_NF6, "quick": True}))
    assert first["depth"] <= 12
    move = ok(client.post("/api/engine/move", json={"fen": FEN_BEFORE_NF6, "move": "f8c5"}))
    assert move["move"] == "Bc5" and move["fen_after"].startswith("r1bqk1nr")
    assert move["best_move_uci"] == "g7g6"
    assert move["white_win_pct_before"] < move["white_win_pct_after"]
    quick = {"fen": FEN_BEFORE_NF6, "move": "f8c5", "quick": True}
    assert ok(client.post("/api/engine/move", json=quick))["depth"] <= 12
    bad = client.post("/api/engine/move", json={"fen": FEN_BEFORE_NF6, "move": "Ke3"})
    assert bad.status_code == 400 and "Jugadas legales" in bad.json()["detail"]
    assert client.post("/api/engine/evaluate", json={"fen": "nope"}).status_code == 400
    missing_game = client.post("/api/engine/evaluate", json={"fen": FEN_BEFORE_NF6, "game_id": 7})
    assert missing_game.status_code == 400

    for no_engine in make_client(replace(config, open_engine=no_stockfish)):
        uncached = "4k3/8/8/8/8/8/8/4K2R w K - 0 1"  # FEN_BEFORE_NF6 is cached by now
        response = no_engine.post("/api/engine/evaluate", json={"fen": uncached})
        assert response.status_code == 503 and "STOCKFISH_PATH" in response.json()["detail"]


def test_coach_is_off_without_api_key(client: TestClient) -> None:
    import_and_analyse(client)
    response = client.post("/api/coach/sessions", json={"game_id": 1})
    assert response.status_code == 403
    assert "/mcp__teachess__coach 1" in response.json()["detail"]


def test_coach_streams_answers_with_api_key(config: ApiConfig) -> None:
    fake = FakeAnthropic(api_message(text_block("Hola, "), text_block("revisemos 3...Nf6.")))
    enabled = replace(config, anthropic_client=lambda: fake)  # type: ignore[arg-type,return-value]
    for client in make_client(enabled):
        assert ok(client.get("/api/status"))["coach"]["web_enabled"] is True
        assert client.post("/api/coach/sessions", json={"game_id": 1}).status_code == 404
        import_and_analyse(client)
        session = ok(client.post("/api/coach/sessions", json={"game_id": 1}), 201)["session_id"]

        response = client.post(f"/api/coach/sessions/{session}/messages", json={"text": "¿Y?"})
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line]
        assert [e["type"] for e in events] == ["text", "text", "done"]
        assert "".join(e.get("text", "") for e in events) == "Hola, revisemos 3...Nf6."
        assert events[-1]["refused"] is False and events[-1]["usage"]["input_tokens"] == 100

        empty = client.post(f"/api/coach/sessions/{session}/messages", json={"text": ""})
        assert empty.status_code == 422
        unknown = client.post("/api/coach/sessions/zzz/messages", json={"text": "hola"})
        assert unknown.status_code == 404


def test_coach_api_errors_are_streamed(config: ApiConfig) -> None:
    class NoCredentials(FakeAnthropic):
        def _stream(self, **kwargs: Any) -> Any:
            raise TypeError("Could not resolve authentication method.")

    enabled = replace(config, anthropic_client=NoCredentials)  # type: ignore[arg-type]
    for client in make_client(enabled):
        import_and_analyse(client)
        session = ok(client.post("/api/coach/sessions", json={"game_id": 1}), 201)["session_id"]
        response = client.post(f"/api/coach/sessions/{session}/messages", json={"text": "hola"})
        event = json.loads(response.text.strip()[6:])
        assert event["type"] == "error" and "ANTHROPIC_API_KEY" in event["message"]


def test_web_app_and_unknown_routes(client: TestClient) -> None:
    assert client.get("/").text == "<html>teachess</html>"
    assert client.get("/games/3").text == "<html>teachess</html>"  # client-side route
    assert client.get("/assets/app.js").text == "console.log('ok')"
    assert "secret" not in client.get("/../secret.txt").text
    assert "secret" not in client.get("/%2e%2e/secret.txt").text
    unknown = client.get("/api/nothing")
    assert unknown.status_code == 404 and "desconocida" in unknown.json()["detail"]
    assert client.get("/api/jobs/missing").status_code == 404


def test_web_not_built(config: ApiConfig) -> None:
    for client in make_client(replace(config, static_dir=config.db_path.parent / "missing")):
        response = client.get("/")
        assert response.status_code == 404 and "npm run build" in response.json()["detail"]
        assert client.get("/api/status").status_code == 200


def test_rejects_unknown_hosts(client: TestClient) -> None:
    assert client.get("/api/status", headers={"host": "evil.example"}).status_code == 400


def test_sync_imports_and_analyses_new_games(config: ApiConfig) -> None:
    for client in make_client(config):
        status = ok(client.get("/api/sync"))
        assert status["configured"] is True and status["users"] == {"lichess": "alice"}
        assert status["interval_hours"] is None and status["job"] is None  # manual only
        job = ok(client.post("/api/sync"), 202)
        assert job["kind"] == "sync" and job["status"] == "done"
        assert job["result"]["new"] == 1 and job["result"]["analyzed"] == 1
        assert job["game_id"] == 1
        assert ok(client.get("/api/sync"))["job"]["id"] == job["id"]
        again = ok(client.post("/api/sync"), 202)
        assert again["result"]["new"] == 0 and again["result"]["analyzed"] == 0


def test_shallower_analyses_are_refined_when_the_server_starts(config: ApiConfig) -> None:
    for client in make_client(config):
        ok(client.post("/api/sync"), 202)
    for client in make_client(replace(config, engine_depth=config.engine_depth + 2)):
        assert ok(client.get("/api/games/1"))["analyzed_depth"] == config.engine_depth + 2
        assert ok(client.get("/api/sync"))["refining"] == 0


@pytest.mark.parametrize("path", ["/api/sync", "/api/analyses", "/api/imports"])
def test_new_games_get_a_quick_analysis_and_then_the_full_one(
    config: ApiConfig, monkeypatch: pytest.MonkeyPatch, path: str
) -> None:
    depths: list[int] = []

    def save(conn: Any, game_id: int, moves: Any, depth: int, pgn: str) -> None:
        depths.append(depth)
        save_move_analysis(conn, game_id, moves, depth, pgn)

    save_move_analysis = repo.save_move_analysis
    monkeypatch.setattr(repo, "save_move_analysis", save)
    body = {"platform": "lichess", "analyze": path == "/api/imports"}
    for client in make_client(replace(config, engine_depth=18)):
        if path != "/api/sync":
            ok(client.post("/api/imports", json=body), 202)
        if path == "/api/analyses":
            ok(client.post(path, json={"game_id": 1}), 202)
        if path == "/api/sync":
            ok(client.post(path), 202)
        assert depths == [QUICK_DEPTH, 18]
        game = ok(client.get("/api/games/1"))
        assert (game["analyzed_depth"], game["refining"]) == (18, False)


def test_sync_needs_a_configured_player(config: ApiConfig) -> None:
    for client in make_client(replace(config, default_users={"chesscom": None})):
        assert ok(client.get("/api/sync"))["configured"] is False
        assert client.post("/api/sync").status_code == 400


def test_the_player_is_chosen_in_the_web_and_remembered(config: ApiConfig) -> None:
    config = replace(config, default_users={})
    for client in make_client(config):
        assert client.put("/api/players", json={"lichess": " "}).status_code == 400
        assert client.put("/api/players", json={"lichess": "../x"}).status_code == 400
        ok(client.put("/api/players", json={"lichess": " alice "}))
        sync = ok(client.get("/api/sync"))
        assert sync["users"] == {"lichess": "alice"} and sync["job"]["result"]["new"] == 1
    for client in make_client(config):  # opened again
        status = ok(client.get("/api/status"))
        assert status["default_users"]["lichess"] == "alice" and status["users"] == ["alice"]
    for client in make_client(replace(config, editable_players=False)):  # with accounts
        assert client.put("/api/players", json={"lichess": "bob"}).status_code in (404, 405)
        assert ok(client.get("/api/sync"))["users"] == {}


def test_sync_reports_platform_errors(config: ApiConfig) -> None:
    def failing(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404)

    broken = replace(
        config, http_client=lambda: http.make_client(transport=httpx.MockTransport(failing))
    )
    for client in make_client(broken):
        job = ok(client.post("/api/sync"), 202)
        assert job["status"] == "error" and "alice" in job["error"]


def test_stats_filters(client: TestClient) -> None:
    import_and_analyse(client)
    filtered = ok(client.get("/api/users/alice/stats", params={"color": "black"}))
    assert filtered["filter"] == {"color": "black"}
    assert filtered["summary"]["record"]["games"] == 1
    by_hour = ok(client.get("/api/users/alice/stats", params={"day_block": 18}))
    assert by_hour["filter"] == {"day_block": 18}  # the count depends on the local time zone
    assert filtered["options"]["openings"] == ["Scholar's Mate"]
    empty = ok(client.get("/api/users/alice/stats", params={"color": "white"}))
    assert empty["summary"]["record"]["games"] == 0 and empty["timeline"] == []
    assert empty["options"]["games"] == 1  # options always cover every game
    for bad in ({"day_block": 5}, {"since": "ayer"}, {"color": "red"}):
        assert client.get("/api/users/alice/stats", params=bad).status_code == 422


def test_thoughts_are_saved_shown_and_deleted(client: TestClient) -> None:
    import_and_analyse(client)
    url = "/api/games/1/thoughts/6"
    assert ok(client.put(url, json={"text": "  Atacar la  dama "}))["text"] == "Atacar la dama"
    assert client.put(url, json={"text": "   "}).status_code == 400
    assert client.put(url, json={"text": "x" * 501}).status_code == 422
    assert client.put("/api/games/1/thoughts/1", json={"text": "x"}).status_code == 400  # rival's
    assert client.put("/api/games/9/thoughts/6", json={"text": "x"}).status_code == 400

    [exercise] = ok(client.get("/api/users/alice/today"))["exercises"]
    assert exercise["thought"] == "Atacar la dama"
    [said] = ok(client.get("/api/users/ALICE/memory"))["said"]
    assert (said["move"], said["opponent"], said["text"]) == ("3...Nf6", "Bob", "Atacar la dama")
    assert ok(client.get("/api/games/1/moves/6/questions"))["thought"] == "Atacar la dama"

    ok(client.delete(url))
    assert ok(client.get("/api/users/alice/memory"))["said"] == []
    assert client.get("/api/users/nobody/memory").status_code == 404


def test_suppositions_can_be_judged(client: TestClient) -> None:
    import_and_analyse(client)
    url = "/api/users/alice/suppositions/misses_reply"
    assert ok(client.put(url, json={"agrees": False}))["agrees"] is False
    assert ok(client.put(url, json={"agrees": None}))["agrees"] is None
    unknown = client.put("/api/users/alice/suppositions/nope", json={"agrees": True})
    assert unknown.status_code == 404


def test_prepared_questions_need_no_engine(client: TestClient) -> None:
    import_and_analyse(client)
    asked = ok(client.get("/api/games/1/moves/6/questions"))
    assert asked["move"] == "3...Nf6" and asked["by_user"] is True
    for question in asked["questions"]:
        assert ok(client.get(f"/api/games/1/moves/6/questions/{question['id']}"))["text"]
    assert client.get("/api/games/1/moves/6/questions/nope").status_code == 404
    assert client.get("/api/games/1/moves/99/questions").status_code == 404
    general = ok(client.get("/api/users/alice/questions"))
    assert general["questions"][-1]["id"] == "phases"


def test_casual_games_are_listed_but_may_not_count(config: ApiConfig, client: TestClient) -> None:
    import_and_analyse(client)
    casual_id = ok(client.get("/api/games"))["games"][0]["id"]
    with repo.connect(config.db_path) as conn:
        conn.execute("UPDATE games SET rated = 0 WHERE id = ?", (casual_id,))
        total = len(repo.list_games(conn))
        user = repo.list_usernames(conn)[0]

    def counted() -> int:
        stats = ok(client.get(f"/api/users/{user}/stats"))
        games = int(stats["summary"]["record"]["games"])
        assert sum(month["badge_games"] for month in stats["monthly"]) == games
        return games

    status = ok(client.get("/api/status"))
    assert status["games_casual"] == 1
    assert status["preferences"] == {"count_casual": False, "daily_exercises": 10}  # by default
    without = counted()

    saved = ok(client.put("/api/preferences", json={"count_casual": True}))
    assert saved == {"count_casual": True, "daily_exercises": 10}
    assert counted() == without + 1
    ok(client.put("/api/preferences", json={"count_casual": False}))
    assert counted() == without
    rows = ok(client.get("/api/games"))["games"]
    assert len(rows) == total  # still there, to be looked at
    [casual] = [row for row in rows if row["rated"] is False]
    assert casual["id"] == casual_id and casual["counted"] is False
    assert all(
        e["game_id"] != casual_id
        for e in ok(client.get("/api/users/" + user + "/today"))["exercises"]
    )
    ok(client.get(f"/api/games/{casual_id}"))
    ok(client.get(f"/api/games/{casual_id}/insights"))

    assert ok(client.put("/api/preferences", json={"daily_exercises": 5})) == {
        "count_casual": False,
        "daily_exercises": 5,
    }
    assert client.put("/api/preferences", json={"daily_exercises": 7}).status_code == 422


def test_avatar_is_the_chesscom_picture_asked_once(config: ApiConfig) -> None:
    asked: list[str] = []

    def profile(request: httpx.Request) -> httpx.Response:
        asked.append(str(request.url))
        return httpx.Response(200, json={"avatar": "https://images.example/me.png"})

    own = replace(
        config,
        default_users={"chesscom": "Alice"},
        http_client=lambda: http.make_client(transport=httpx.MockTransport(profile)),
    )
    for client in make_client(own):
        expected = {"url": "https://images.example/me.png"}
        assert ok(client.get("/api/users/alice/avatar")) == expected
        assert ok(client.get("/api/users/alice/avatar")) == expected
        assert ok(client.get("/api/users/bob/avatar")) == {"url": None}  # not the player
    assert asked == ["https://api.chess.com/pub/player/alice"]


def test_goal_is_kept_for_the_player(client: TestClient) -> None:
    url = "/api/users/Alice/goal"
    assert ok(client.get(url)) == {"goal": None}
    chosen = {"time_class": "rapid", "rating": 1100, "start": 1053}
    saved = ok(client.put(url, json=chosen))["goal"]
    assert saved == {**chosen, "set_at": saved["set_at"]}
    assert ok(client.get("/api/users/alice/goal")) == {"goal": saved}  # the same player
    assert client.put(url, json={**chosen, "rating": 1053}).status_code == 400
    assert client.put(url, json={**chosen, "rating": 9000}).status_code == 422
    assert ok(client.delete(url)) == {"goal": None}
    assert ok(client.get(url)) == {"goal": None}


def test_favorites_link_and_lesson(client: TestClient, config: ApiConfig) -> None:
    client.post("/api/imports", json={"platform": "lichess", "user": "alice"})
    game_id = client.get("/api/games").json()["games"][0]["id"]
    assert client.get(f"/api/games/{game_id}/link").status_code == 404  # not analysed yet
    assert client.get("/api/users/alice/lesson").json() == {"game": None, "lesson": None}
    client.post("/api/analyses", json={"game_id": game_id})

    assert client.get(f"/api/games/{game_id}").json()["favorite"] is False
    assert client.put(f"/api/games/{game_id}/favorite", json={"favorite": True}).status_code == 200
    assert client.put("/api/games/99/favorite", json={"favorite": True}).status_code == 404
    assert client.get("/api/games").json()["games"][0]["favorite"] is True
    assert client.get(f"/api/games/{game_id}").json()["favorite"] is True

    url = client.get(f"/api/games/{game_id}/link").json()["url"]
    opened, moves, _ = unpack_game(url.split("#")[1])
    assert (opened.white, opened.black, len(moves)) == ("Bob", "alice", 7)
    # Only the page that opens links takes them: here the game would pass for one of the player.
    assert client.post("/api/shared", json={"data": "x"}).status_code == 404

    latest = client.get("/api/users/alice/lesson").json()
    assert latest["game"]["id"] == game_id and latest["lesson"]["ply"] == 6
    assert client.get(f"/api/games/{game_id}").json()["lesson"] == latest["lesson"]

    with repo.connect(config.db_path) as conn:
        repo.delete_game(conn, game_id)
        assert repo.get_favorites(conn) == set()


def test_a_game_can_be_followed_while_it_is_analysed(config: ApiConfig, client: TestClient) -> None:
    ok(client.post("/api/imports", json={"platform": "lichess"}), 202)
    live = ok(client.get("/api/games/1/live"))
    assert (live["start_eval"], live["moves"]) == (None, [])
    assert (live["analyzed"], live["working"]) == (False, False)  # nobody has asked for it

    boards = [chess.Board()]
    for san in ("e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#"):
        boards.append(boards[-1].copy())
        boards[-1].push_san(san)
    with closing(repo.connect(config.db_path)) as conn:
        for ply in (0, 1, 2, 3, 5, 6):  # the workers do not go in order
            repo.put_position_eval(conn, boards[ply].fen(), 10, SCRIPT[ply])
        live = ok(client.get("/api/games/1/live"))
        assert [m["ply"] for m in live["moves"]] == [1, 2, 3]  # up to the first one missing
        assert live["start_eval"]["text"] == "+0.30"
        repo.put_position_eval(conn, boards[4].fen(), 10, SCRIPT[4])
    followed = ok(client.get("/api/games/1/live", params={"after": 3}))["moves"]
    assert [m["ply"] for m in followed] == [4, 5, 6, 7]  # the mate on the board needs no engine

    ok(client.post("/api/analyses", json={"game_id": 1}), 202)
    moves = ok(client.get("/api/games/1"))["moves"]
    assert [m["analysis"]["badge"] for m in followed] == [m["analysis"]["badge"] for m in moves[3:]]
    assert followed[0]["analysis"] == moves[3]["analysis"]
    done = ok(client.get("/api/games/1/live"))
    assert done["analyzed"] and not done["working"] and done["moves"] == []
    assert client.get("/api/games/99/live").status_code == 404


PASTED = (
    '[White "Bob"]\n[Black "Alice"]\n[Result "1-0"]\n[Date "2026.10.01"]\n'
    '[Link "https://www.chess.com/analysis/game/live/191611199290?tab=review"]\n\n' + SCHOLAR_PGN
)
LINK = "https://www.chess.com/game/191611199290"


def paste(client: TestClient, text: str) -> httpx.Response:
    return client.post("/api/games/paste", json={"text": text})


def test_a_pasted_game_is_analysed_at_once(client: TestClient) -> None:
    waiting = ok(paste(client, LINK))
    assert waiting == {"waiting_for": "191611199290", "game_id": None, "job": None}

    assert ok(paste(client, "https://www.chess.com/game/900007"))["waiting_for"] == "900007"

    first = ok(paste(client, PASTED))
    assert first["job"]["status"] == "done" and first["job"]["result"]["analyzed"] == 1
    game = ok(client.get(f"/api/games/{first['game_id']}"))
    assert game["user_color"] == "black" and game["analyzed_depth"]
    assert game["url"] == "https://www.chess.com/game/live/191611199290"

    # Again, without its clock times or only its link: the same game.
    other = PASTED.replace('[Date "2026.10.01"]\n', "")
    for text in (other, LINK, f"mira {LINK}?username=alice"):
        assert ok(paste(client, text)) == {
            "waiting_for": None,
            "game_id": first["game_id"],
            "job": None,
        }
    import_and_analyse(client)  # the platform's copy of the game joins it
    assert len(ok(client.get("/api/games"))["games"]) == 1


def test_what_cannot_be_pasted(client: TestClient) -> None:
    for text, reason in (
        ("hola", "ninguna partida"),
        ("https://www.chess.com/member/alice", "ninguna partida"),
        (PASTED.replace("1-0", "*").replace("#", ""), "no ha terminado"),
        (PASTED.replace("Alice", "Carol"), "ninguno es tu usuario"),
        (PASTED + "\n\n" + PASTED, "varias partidas"),
    ):
        answer = paste(client, text)
        assert answer.status_code == 400 and reason in answer.json()["detail"], text
    assert ok(client.get("/api/games"))["games"] == []
