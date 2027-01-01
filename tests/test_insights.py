"""One game in depth and the player's openings, over the scripted scholar's mate."""

from dataclasses import replace
from typing import Any

import pytest

from teachess.db.repository import StoredGame
from teachess.engine.models import MoveAnalysis
from teachess.patterns.facts import GameFacts, build_game_facts
from teachess.patterns.insights import game_insights
from teachess.patterns.opening_tree import opening_tree
from teachess.patterns.openings import first_moves, opening_line, player_openings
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
    assert [m.san for m in line] == ["e4", "e5", "Nf3", "d6"]
    assert line[-1].fen.startswith("rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/")
    # Without a family, as far as the book has a name.
    assert len(opening_line(PHILIDOR, None)) > 4
    assert opening_line("1. a4 a5 2. h4 h5 3. a3 *", None) != ()


def test_first_moves_skip_what_is_not_a_move_of_the_game() -> None:
    pgn = (
        '[White "a"]\n[Opening "x"]\n\n'
        "1. e4 {[%clk 0:05:00]} 1... e5 $1 (1... c5 2. Nf3 (2. c3 d5)) 2.Nf3 Nc6 ; note\n"
        "3. Bb5 a6 4. O-O *"
    )
    assert list(first_moves(pgn)) == ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "O-O"]
    assert opening_line('[FEN "4k3/8/8/8/8/8/8/4K2R w K - 0 1"]\n\n1. O-O *', None) == ()


def test_names_for_the_same_opening_are_one_row_with_its_usual_moves() -> None:
    usual = "1. e4 c5 2. Nf3 d6 *"
    other = "1. Nf3 c5 2. e4 d6 *"
    rows = player_openings(
        [
            facts(pgn='[Opening "Alapin Sicilian Defense"]\n\n' + other),
            facts(pgn='[Opening "Sicilian"]\n\n' + usual),
            facts(pgn='[Opening "Sicilian Defense: Open"]\n\n' + usual),
        ]
    )
    assert [(r["opening"], r["games"]) for r in rows] == [("Sicilian Defense", 3)]
    assert [m["san"] for m in rows[0]["line"]] == ["e4", "c5"]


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


def test_the_tree_counts_each_position_once_whatever_the_order_of_the_moves() -> None:
    games = [
        facts(color="white", pgn="1. e4 e6 2. d4 d5 3. Nc3 *"),
        facts(color="white", pgn="1. d4 e6 2. e4 d5 3. e5 *"),
        facts(color="white", pgn="1. e4 e5 *"),
        facts(color="black", pgn="1. e4 e5 *"),
    ]
    tree = opening_tree(games, "white")
    start = tree["positions"][0]
    assert (start["games"], start["once"]) == (3, 1)
    assert [(m["san"], m["games"]) for m in start["moves"]] == [("e4", 2)]
    [french] = [p for p in tree["positions"] if p["fen"].startswith("rnbqkbnr/pppp1ppp/4p3/8/3PP3")]
    assert french["games"] == 2 and french["opening"] == "French Defense"
    [move] = french["moves"]
    after = tree["positions"][move["to"]]
    assert move["san"] == "d5" and after["once"] == 2 and after["moves"] == []


def test_the_tree_of_a_player_without_games_is_empty() -> None:
    assert opening_tree([], "white") == {"positions": [], "games": {}}
