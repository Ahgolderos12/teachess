"""An analysed game inside a link: what comes out is what went in."""

import io
import json
import zlib
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path

import chess
import chess.pgn
import pytest

from teachess.coach.backend import SHARED_PAGE
from teachess.engine.analysis import analyse_game
from teachess.engine.explain import explain_analysis
from teachess.engine.models import PositionEval
from teachess.engine.shared import SharedGameError, pack_game, unpack_game
from teachess.ingest.models import ImportedGame
from tests.fakes import SCHOLAR_PGN, ScriptedEngine, read
from tests.test_browser import FakePage, ask, in_page  # noqa: F401 - used below

CASES = json.loads((Path(__file__).parent / "fixtures" / "explanations.json").read_text())


def imported(pgn: str, **changes: object) -> ImportedGame:
    game = ImportedGame(
        platform="chesscom",
        external_id="7",
        username="Ana",
        user_color="black",
        white="Íñigo «el rápido»",
        black="Ana",
        result="1-0",
        time_control="600+5",
        played_at="2026-12-20T10:00:05+00:00",
        url="https://www.chess.com/game/live/150000000007",
        pgn=pgn,
    )
    return replace(game, **changes)  # type: ignore[arg-type]


HEADERS = (
    '[WhiteElo "900"]\n[BlackElo "1010"]\n[Termination "X won by checkmate"]\n'
    '[ECOUrl "https://www.chess.com/openings/Kings-Pawn-Opening"]\n\n'
)
CLOCKS = HEADERS + (
    "1. e4 {[%clk 0:10:00]} e5 {[%clk 0:09:58.1]} 2. Qh5 {[%clk 0:10:03]} Nc6 {[%clk 0:07:01]} "
    "3. Bc4 {[%clk 0:10:07]} Nf6 {[%clk 0:07:05.9]} 4. Qxf7# {[%clk 0:10:12]} 1-0"
)


@pytest.mark.parametrize("pgn", [HEADERS + SCHOLAR_PGN, CLOCKS])
def test_round_trip(pgn: str) -> None:
    game = imported(pgn)
    moves = analyse_game(read(pgn), ScriptedEngine(), 10)
    text = pack_game(game, moves, 10)
    assert len(text) < 400 and text.replace("-", "").replace("_", "").isalnum()
    assert text[-1].isalnum()  # a chat would leave a final symbol out of the link

    opened, again, depth = unpack_game(text)
    assert depth == 10
    complete = all(m.clock_seconds is not None for m in moves)
    clocks = [m.clock_seconds if complete else None for m in moves]
    assert [m.clock_seconds for m in again] == clocks
    for before, after in zip(moves, again, strict=True):
        ended = before.ply == len(moves)  # checkmate: no evaluation travels
        assert replace(after, clock_seconds=None, eval_after=before.eval_after) == replace(
            before, clock_seconds=None
        )
        assert ended or after.eval_after == before.eval_after
    headers = chess.pgn.read_headers(io.StringIO(opened.pgn))
    assert headers is not None
    assert (headers["WhiteElo"], headers["BlackElo"]) == ("900", "1010")
    assert headers["ECOUrl"].endswith("/Kings-Pawn-Opening")
    same = ("platform", "username", "user_color", "white", "black", "result", "url", "played_at")
    assert [getattr(opened, k) for k in same] == [getattr(game, k) for k in same]


class Replay:
    def __init__(self, evals: list[PositionEval]):
        self._evals: Iterator[PositionEval] = iter(evals)

    def analyse(self, board: chess.Board, depth: int) -> PositionEval:
        return next(self._evals)


def test_explanations_survive() -> None:
    """The lines are cut to fit: never so much that a move fails for another reason."""
    for case in CASES:
        start = chess.pgn.Game()
        start.setup(case["fen"])
        start.add_variation(chess.Move.from_uci(case["move"]))
        best, reply = (
            PositionEval(
                case[k]["cp"],
                case[k]["mate"],
                (case[k]["pv"].split() or [None])[0],
                tuple(case[k]["pv"].split()),
                18,
            )
            for k in ("best", "reply")
        )
        moves = analyse_game(start, Replay([best, reply]), 18)
        _, again, _ = unpack_game(pack_game(imported(str(start)), moves, 18))
        assert explain_analysis(again[0]) == explain_analysis(moves[0]), case["fen"]


def test_broken_links() -> None:
    text = pack_game(imported(CLOCKS), analyse_game(read(CLOCKS), ScriptedEngine(), 10), 10)
    for broken in (
        "",
        "1",
        text[:-5],
        text[:40] + "1",
        "ñ" * 30 + "1",
        text[:-1] + "9",
        "A" * 30_000,
    ):
        with pytest.raises(SharedGameError):
            unpack_game(broken)
    for seed in range(200):  # anything: it may be a game or not, but it never breaks
        middle = str(zlib.crc32(str(seed).encode()))
        with pytest.raises(SharedGameError):
            unpack_game(text[:20] + middle + text[20 + len(middle) :])


def test_only_links_to_known_sites() -> None:
    moves = analyse_game(read(CLOCKS), ScriptedEngine(), 10)
    bad = imported(CLOCKS, url="javascript:alert(1)")
    assert unpack_game(pack_game(bad, moves, 10))[0].url is None


def test_open_a_link_without_a_server(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from teachess import browser

    monkeypatch.setattr("anyio.to_thread.run_sync", browser._inline)
    monkeypatch.setattr(browser, "create_app", _guest(browser.create_app))
    text = pack_game(imported(CLOCKS), analyse_game(read(CLOCKS), ScriptedEngine(), 18), 18)

    async def use(runtime: browser.Runtime) -> None:
        status, opened = await ask(runtime, "POST", "/api/shared", {"data": text})
        assert status == 200
        _, game = await ask(runtime, "GET", f"/api/games/{opened['game_id']}")
        assert [m["san"] for m in game["moves"]][-1] == "Qxf7#"
        assert game["analyzed_depth"] == browser.BROWSER_DEPTH  # what this device can do
        assert game["refining"] is False
        _, insights = await ask(runtime, "GET", f"/api/games/{opened['game_id']}/insights")
        assert insights["opening"]["record"]["games"] == 0  # not the statistics of anyone
        status, error = await ask(runtime, "POST", "/api/shared", {"data": text[:50]})
        assert status == 400 and "enlace" in error["detail"]

    in_page(tmp_path, FakePage(), use)


def _guest(create_app):  # type: ignore[no-untyped-def]
    return lambda config: create_app(replace(config, guest=True))


def test_address() -> None:
    assert SHARED_PAGE.startswith("https://") and SHARED_PAGE.endswith("/#")


def test_a_link_in_another_format_is_not_a_game(monkeypatch: pytest.MonkeyPatch) -> None:
    pgn = HEADERS + SCHOLAR_PGN
    moves = analyse_game(read(pgn), ScriptedEngine(), 10)
    monkeypatch.setattr("teachess.engine.shared.SHORT_LINE", 9)
    text = pack_game(imported(pgn), moves, 10)
    monkeypatch.undo()
    with pytest.raises(SharedGameError):
        unpack_game(text)
