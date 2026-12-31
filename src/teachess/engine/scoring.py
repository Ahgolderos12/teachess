"""Pure scoring of moves: centipawn loss, win probability and classification.

No database or engine dependencies, so schema migrations can reuse it to rescore stored rows.
"""

import math
from collections.abc import Iterable
from statistics import mean

import chess

from teachess.engine.models import CHECKMATE_CP, Classification, PositionEval

# Evaluations are clamped so that moves in already-decided positions are not over-penalised;
# forced mates count as a fully decided position. Used for the centipawn loss (ACPL).
EVAL_CLAMP_CP = 1000

# Classification by drop in win probability (percentage points), as Lichess does.
INACCURACY_WIN = 10.0
MISTAKE_WIN = 20.0
BLUNDER_WIN = 30.0

# Lichess win-probability model: https://lichess.org/page/accuracy
_WIN_K = 0.00368208

# How fast accuracy falls with the win probability lost. Lichess's curve uses 0.0435, but its
# plain mean is about 15 points above what Chess.com shows; this value was fitted to Chess.com's
# accuracies for 31 real games (62 sides): mean error 5 points, validated leaving games out.
_ACCURACY_K = 0.165

# Average accuracy at each rating in rapid games on Chess.com: 64 + rating / 100
# (https://www.chess.com/blog/hissha/accuracy-and-ratings-on-chess-com). That is 100 points of
# rating for each one of accuracy, but between averages: a single game swings much more, so here
# it counts half. That half is a judgement, not a fit: Chess.com's figure is not in its API.
_EXPECTED_ACCURACY = 64.0
_RATING_PER_POINT = 50.0
GAME_RATING_MIN_MOVES = 10


def white_cp(evaluation: PositionEval) -> int:
    """Clamped score in centipawns from White's point of view."""
    if evaluation.mate is not None:
        return EVAL_CLAMP_CP if evaluation.mate > 0 else -EVAL_CLAMP_CP
    cp = evaluation.cp or 0
    return max(-EVAL_CLAMP_CP, min(EVAL_CLAMP_CP, cp))


def cp_loss(before: PositionEval, after: PositionEval, mover: chess.Color) -> int:
    sign = 1 if mover == chess.WHITE else -1
    return max(0, (white_cp(before) - white_cp(after)) * sign)


def win_percent(evaluation: PositionEval) -> float:
    """White's chance of winning (0-100). A forced or delivered mate is 0 or 100."""
    if evaluation.mate is not None:
        return 100.0 if evaluation.mate > 0 else 0.0
    cp = evaluation.cp or 0
    if abs(cp) >= CHECKMATE_CP:
        return 100.0 if cp > 0 else 0.0
    cp = max(-EVAL_CLAMP_CP, min(EVAL_CLAMP_CP, cp))
    return 50 + 50 * (2 / (1 + math.exp(-_WIN_K * cp)) - 1)


def win_loss(before: PositionEval, after: PositionEval, mover: chess.Color) -> float:
    """Drop in the mover's win probability, in percentage points, never negative."""
    drop = win_percent(before) - win_percent(after)
    return max(0.0, drop if mover == chess.WHITE else -drop)


def move_accuracy(loss: float) -> float:
    """Accuracy of one move (0-100) from its win-probability drop."""
    return max(0.0, min(100.0, 103.1668 * math.exp(-_ACCURACY_K * loss) - 3.1669))


def accuracy(losses: Iterable[float]) -> float | None:
    """Accuracy of a set of moves: the mean of each one's; None without moves."""
    values = [move_accuracy(loss) for loss in losses]
    return mean(values) if values else None


def game_rating(game_accuracy: float | None, rating: int | None, moves: int) -> int | None:
    """Rating a player's moves were worth in one game: a rough guide, not a measure.

    Chess.com does not publish how it works out its own, only that it compares the moves with
    what is expected at the player's rating. So does this one. None with too few moves.
    """
    if game_accuracy is None or rating is None or moves < GAME_RATING_MIN_MOVES:
        return None
    expected = _EXPECTED_ACCURACY + rating / 100
    value = rating + _RATING_PER_POINT * (game_accuracy - expected)
    return max(100, min(3200, 50 * round(value / 50)))


def classify(loss: float) -> Classification:
    """Classify a move by its drop in win probability."""
    if loss >= BLUNDER_WIN:
        return "blunder"
    if loss >= MISTAKE_WIN:
        return "mistake"
    if loss >= INACCURACY_WIN:
        return "inaccuracy"
    return "ok"
