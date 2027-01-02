from dataclasses import replace

import chess
import pytest

from teachess.engine.explain import Explanation, Reason
from teachess.engine.level import mistake_level, rating_to_see
from teachess.engine.models import MoveAnalysis, PositionEval

# White can capture (exd5), check (Bb5+) or play a quiet move (d3).
FEN = "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
CAPTURE, CHECK, QUIET = "e4d5", "f1b5", "d2d3"


def mistake(best: str | None = QUIET) -> MoveAnalysis:
    evaluation = PositionEval(0, None, best, (best,) if best else (), 18)
    return MoveAnalysis(
        ply=3,
        san="a3",
        uci="a2a3",
        fen_before=FEN,
        eval_before=evaluation,
        eval_after=replace(evaluation, cp=-300),
        best_move_san=None,
        cp_loss=300,
        win_loss=25,
        classification="mistake",
        phase="opening",
        clock_seconds=None,
    )


def why(moves: int | None, reason: Reason = "loses_material") -> Explanation:
    return Explanation(reason, "", "", moves)


def test_a_piece_lost_at_once_is_visible_even_for_a_beginner() -> None:
    assert mistake_level(mistake(), why(1), 554) == "visible"


def test_a_slow_punishment_with_a_quiet_best_move_is_hard() -> None:
    assert mistake_level(mistake(), why(5), 554) == "hard"
    assert mistake_level(mistake(), why(5), 1000) == "hard"
    assert mistake_level(mistake(), why(5), 2100) == "visible"


def test_the_same_mistake_depends_on_the_rating() -> None:
    levels = [mistake_level(mistake(), why(3), elo) for elo in (600, 1000, 1300)]
    assert levels == ["hard", "reach", "visible"]


def test_a_natural_best_move_makes_it_easier_to_see() -> None:
    quiet = rating_to_see(mistake(QUIET), why(3))
    assert rating_to_see(mistake(CAPTURE), why(3)) < quiet
    assert rating_to_see(mistake(CHECK), why(3)) < quiet
    assert rating_to_see(mistake(None), why(3)) == quiet
    assert chess.Board(FEN).gives_check(chess.Move.from_uci(CHECK))


def test_the_longer_it_takes_the_harder_it_is() -> None:
    ratings = [rating_to_see(mistake(), why(moves)) for moves in range(1, 8)]
    assert ratings == sorted(ratings) and ratings[5] == ratings[6]


@pytest.mark.parametrize(
    ("reason", "level"),
    [("positional", "hard"), ("allows_draw", "hard"), ("should_castle", "reach")],
)
def test_reasons_without_a_countdown(reason: Reason, level: str | None) -> None:
    assert mistake_level(mistake(), why(None, reason), 1000) == level


def test_no_level_without_a_mistake_or_a_rating() -> None:
    assert mistake_level(mistake(), None, 1000) is None
    assert mistake_level(mistake(), why(1), None) is None
