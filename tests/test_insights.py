"""One game in depth and the player's openings, over the scripted scholar's mate."""

from dataclasses import replace
from typing import Any

import pytest

from teachess.db.repository import StoredGame
from teachess.engine.models import MoveAnalysis
from teachess.patterns.facts import GameFacts, build_game_facts
from teachess.patterns.insights import game_insights
from teachess.patterns.openings import opening_line, player_openings
from tests.fakes import SCHOLAR_PGN
from tests.test_story import MOVES, imported

TIMED = [replace(m, clock_seconds=600.0 - 10 * m.ply) for m in MOVES]
PHILIDOR = "1. e4 e5 2. Nf3 d6 3. d4 exd4 4. Nxd4 a6 5. h4 h5 *"


def facts(moves: list[MoveAnalysis] = MOVES, color: str = "black", pgn: str = "") -> GameFacts:
    game = replace(imported(color), pgn=pgn or SCHOLAR_PGN)
    return build_game_facts(StoredGame(1, game, "2026-10-01", 10), moves)


def insights(moves: list[MoveAnalysis] = MOVES, color: str = "black") -> dict[str, Any]:
    own = facts(moves, color)
    return game_insights(own, moves, [own])


def test_a_phase_of_a_few_moves_has_no_accuracy() -> None:
    [opening] = insights()["phases"]
    assert opening["moves"] == 3 and opening["accuracy"] is None


def test_accuracy_is_split_by_phase_for_both_sides(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("teachess.patterns.insights.MIN_PHASE_MOVES", 1)
    [opening] = insights()["phases"]
    assert opening["phase"] == "opening" and opening["moves"] == 3
    assert opening["serious_errors"] == 1 and opening["opponent_serious_errors"] == 0
    assert opening["accuracy"] < opening["opponent_accuracy"]
    assert insights(color="white")["phases"][0]["accuracy"] == opening["opponent_accuracy"]


def test_time_of_both_sides_and_errors_played_without_thinking() -> None:
    time = insights(TIMED)["time"]
    assert time["you"] == {
        "avg_seconds": 20.0,
        "longest": {"ply": 2, "seconds": 20},
        "left_seconds": 540.0,
    }
    assert time["opponent"]["left_seconds"] == 530.0
    assert time["hasty_errors"] == [] and time["time_trouble_ply"] is None
    fast = [replace(m, clock_seconds=600.0 - m.ply) for m in MOVES]
    assert insights(fast)["time"]["hasty_errors"] == [6]
    low = [replace(m, clock_seconds=100.0 - 10 * m.ply) for m in MOVES]
    assert insights(low)["time"]["time_trouble_ply"] == 6
    assert insights([replace(m, clock_seconds=None) for m in MOVES])["time"] is None


def test_tactics_say_who_allowed_what_and_whether_it_was_punished() -> None:
    [mate] = [t for t in insights()["tactics"] if t["theme"] == "Mate"]
    assert mate == {
        "ply": 6,
        "by_user": True,
        "kind": "allowed",
        "theme": "Mate",
        "punished": True,
    }
    [seen] = [t for t in insights(color="white")["tactics"] if t["theme"] == "Mate"]
    assert not seen["by_user"]


def test_the_opening_line_stops_where_the_family_gets_its_name() -> None:
    line = opening_line(PHILIDOR, "Philidor Defense")
    assert [m["san"] for m in line] == ["e4", "e5", "Nf3", "d6"]
    assert line[-1]["fen"].startswith("rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/")
    # Without a family, as far as the book has a name.
    assert len(opening_line(PHILIDOR, None)) > 4
    assert opening_line("1. a4 a5 2. h4 h5 3. a3 *", None) != []


def test_openings_are_grouped_by_colour() -> None:
    with_name = f'[Opening "Philidor Defense"]\n\n{PHILIDOR}'
    rows = player_openings(
        [facts(pgn=with_name), facts(pgn=with_name), facts(color="white", pgn=with_name)]
    )
    assert [(r["opening"], r["color"], r["games"]) for r in rows] == [
        ("Philidor Defense", "black", 2),
        ("Philidor Defense", "white", 1),
    ]
    assert rows[0]["losses"] == 2 and rows[1]["wins"] == 1
    assert len(rows[0]["recent"]) == 2 and rows[0]["line"][-1]["san"] == "d6"
