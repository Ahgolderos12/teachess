"""One lesson per game, read off the stored analysis."""

from dataclasses import replace
from typing import Any

import pytest

from teachess.coach.lesson import _RULES, game_lesson
from teachess.db.repository import StoredGame
from teachess.engine.analysis import analyse_game
from teachess.engine.explain import _REVEALING, _WHOLE_LINE
from teachess.ingest.models import ImportedGame
from teachess.patterns.facts import GameFacts, build_game_facts
from tests.fakes import SCHOLAR_PGN, ScriptedEngine, read


def played(
    color: Any = "black", pgn: str = SCHOLAR_PGN, game_id: int = 1, **game: Any
) -> GameFacts:
    result = game.pop("result", "1-0")
    stored = StoredGame(
        game_id,
        ImportedGame(
            "lichess", str(game_id), "ana", color, "a", "b", result, "600", "2026-12-20", None, pgn
        ),
        "2026-12-20T10:00:00+00:00",
        10,
    )
    return build_game_facts(stored, analyse_game(read(pgn), ScriptedEngine(), 10))


def lesson(facts: GameFacts, games: list[GameFacts] | None = None) -> dict[str, Any]:
    moves = analyse_game(read(facts.stored.game.pgn), ScriptedEngine(), 10)
    found = game_lesson(facts, moves, games or [facts])
    assert found is not None
    return found


def test_the_move_that_decided_it() -> None:
    found = lesson(played())
    assert found["kind"] == "mistake" and found["ply"] == 6
    assert found["title"] == "Antes de mover, mira todos los jaques que tiene tu rival"
    assert found["text"].startswith("Jugaste 3...Nf6. Permite mate")
    assert found["habit"] is None


def test_says_when_it_is_a_habit() -> None:
    games = [played(game_id=i) for i in range(1, 6)]
    assert lesson(games[0], games)["habit"] == (
        "Permitir un mate también te costó caro en 4 de 4 partidas recientes."
    )


def test_lost_on_the_clock_without_being_lost() -> None:
    pgn = '[Termination "Time forfeit"]\n\n1. e4 e5 2. Qh5 0-1'
    found = lesson(played("white", pgn, result="0-1"))
    assert found["kind"] == "clock"
    assert "cuando aún tenías un" in found["text"]


def test_nothing_to_correct() -> None:
    found = lesson(played("black", "1. e4 e5 1/2-1/2", result="1/2-1/2"))
    assert (found["kind"], found["ply"]) == ("clean", None)


def test_not_analysed() -> None:
    facts = replace(played(), user_moves=())
    assert game_lesson(facts, [], [facts]) is None


@pytest.mark.parametrize("reason", sorted(_REVEALING | _WHOLE_LINE))
def test_every_reason_has_a_rule(reason: Any) -> None:
    assert reason in _RULES
