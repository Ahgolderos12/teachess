"""Could the player have seen this mistake? Judged by human criteria, never by engine depth.

A mistake gets the rating from which a player is expected to see it, out of two facts: how
many moves its point takes (the punishment, or what the best move was winning) and whether the
best move was a natural one to look at (a capture, a check, a promotion) or a quiet one.
Comparing it with the player's rating gives the level. The numbers are a rule of thumb, not
a measurement: the ones to tune if the labels do not match what the player feels.
"""

from typing import Literal

import chess

from teachess.engine.explain import Explanation
from teachess.engine.models import MoveAnalysis

Level = Literal["visible", "reach", "hard"]

# Rating expected to see a point that arrives in that many moves.
_RATING_BY_MOVES = {1: 400, 2: 900, 3: 1200, 4: 1600, 5: 2000}
_RATING_BEYOND = 2400
# Reasons without a countdown: advice one can learn (castle, recapture well, keep the pawns
# healthy...), a draw by perpetual check, and mistakes for which nothing concrete was found.
_RATING_ADVICE = 1300
_RATING_PERPETUAL = 1800
_RATING_NOTHING_CONCRETE = 1900
_NATURAL = 150  # a natural best move lowers the rating by this much; a quiet one raises it

VISIBLE_MARGIN = 100  # "visible" up to this far above the player's rating
HARD_MARGIN = 500  # "hard" further than this above it; "reach" in between


def mistake_level(
    move: MoveAnalysis, explanation: Explanation | None, elo: int | None
) -> Level | None:
    """None only when it is not a mistake or the player's rating is unknown."""
    if explanation is None or elo is None:
        return None
    needed = rating_to_see(move, explanation)
    if needed <= elo + VISIBLE_MARGIN:
        return "visible"
    return "hard" if needed > elo + HARD_MARGIN else "reach"


def rating_to_see(move: MoveAnalysis, explanation: Explanation) -> int:
    natural = _is_natural(chess.Board(move.fen_before), move.eval_before.best_move)
    return _base_rating(explanation) + (-_NATURAL if natural else _NATURAL)


def _base_rating(explanation: Explanation) -> int:
    if explanation.moves is not None:
        return _RATING_BY_MOVES.get(explanation.moves, _RATING_BEYOND)
    if explanation.reason == "positional":
        return _RATING_NOTHING_CONCRETE
    if explanation.reason in ("allows_draw", "missed_draw"):
        return _RATING_PERPETUAL
    return _RATING_ADVICE


def _is_natural(board: chess.Board, uci: str | None) -> bool:
    if uci is None:
        return False
    move = chess.Move.from_uci(uci)
    return board.is_capture(move) or board.gives_check(move) or move.promotion is not None
