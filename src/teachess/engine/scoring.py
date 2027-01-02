"""Pure scoring of moves: centipawn loss, win probability and classification.

No database or engine dependencies, so schema migrations can reuse it to rescore stored rows.
"""

import math
from collections.abc import Iterable
from statistics import fmean, mean

import chess

from teachess.engine.models import CHECKMATE_CP, Classification, MoveAnalysis, PositionEval

# Evaluations are clamped so that moves in already-decided positions are not over-penalised;
# forced mates count as a fully decided position. Used for the centipawn loss (ACPL).
EVAL_CLAMP_CP = 1000

# Classification by drop in win probability (percentage points), with Chess.com's published limits:
# https://support.chess.com/en/articles/8572705
INACCURACY_WIN = 5.0
MISTAKE_WIN = 10.0
BLUNDER_WIN = 20.0

# What the lessons use, whatever the labels are called: an error worth practising or that can
# decide a game, and how much an answer may lose and still be fine.
SERIOUS_WIN = 20.0
ACCEPTABLE_WIN = 10.0

# Lichess win-probability model: https://lichess.org/page/accuracy
_WIN_K = 0.00368208

# Accuracy, fitted to the ones Chess.com shows for 436 real games of the user (858 sides): mean
# error 4.9 points, measured on games left out of the fit; the formula before it, 6.7.
# - Chess.com's win probability is flatter at club level than Lichess's: going from +8 to +4, or
#   from -2 to -5, costs more. That is `_FLATTER`, and mates count as the clamped score.
# - Each move falls with what it loses (the shape is Lichess's, with another speed).
# - A few terrible moves weigh more than the mean says: that is what the deviation adds.
_FLATTER = 0.4
_ACCURACY_K = 0.1
# - A least-squares fit gives figures less spread than the real ones, so very good games came out
#   low and very bad ones high: the three numbers are stretched by 1.12 to spread the same.
_GAME_MEAN = 1.58
_GAME_DEVIATION = -0.45
_GAME_BASE = -53.0

# Average accuracy at each rating in rapid games on Chess.com: 64 + rating / 100
# (https://www.chess.com/blog/hissha/accuracy-and-ratings-on-chess-com). How much each point above
# it is worth, and what the result adds, come from the four figures of two of the user's game
# reviews (January 2027): winners got far more than losers with a similar accuracy. Chess.com's
# figure is not in its API, so there is little to fit it with.
# Below the expected accuracy each point costs more and more: with the straight line alone, a win
# with 7 blunders at 47 % was still worth the player's own rating. That curve comes from that one
# game, which another analyser (Chessigma) puts at 250.
_EXPECTED_ACCURACY = 64.0
_RATING_PER_POINT = 15.0
_RATING_BELOW = 1.05
_RATING_BY_SCORE = {1.0: 425.0, 0.5: 225.0, 0.0: 25.0}
# However bad the game, no figure is further than this below the player's rating: Chess.com gave 250
# to a 1033 and 1150 to players of about 1900 with 36 % and 43 %, and Chessigma 250 to a 1044.
_RATING_MAX_DROP = 800.0
GAME_RATING_MIN_MOVES = 10
# With less than this chance of winning nothing is left to lose, so almost any move counts as
# accurate: 47 such moves after dropping the queen took a terrible game to 80 %.
_LOST_WIN = 10.0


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


def accuracy_loss(before: PositionEval, loss: float, mover: chess.Color) -> float:
    """What a move costs for the accuracy, from its `win_loss` and the evaluation before it."""
    if loss == 0:
        return 0.0
    white = win_percent(before)
    win = white if mover == chess.WHITE else 100 - white
    return max(0.0, _flatter(win) - _flatter(win - loss))


def played_loss(move: MoveAnalysis) -> float:
    """`accuracy_loss` of a stored move."""
    mover = chess.WHITE if " w " in move.fen_before else chess.BLACK
    return accuracy_loss(move.eval_before, move.win_loss, mover)


def game_rating_losses(moves: Iterable[MoveAnalysis]) -> list[float]:
    """`accuracy_loss` of the moves that say how well a side played: those it made when the
    game was not lost yet. Converting a won game does count, because it can still be spoilt."""
    return [played_loss(move) for move in moves if _chance_before(move) >= _LOST_WIN]


def _chance_before(move: MoveAnalysis) -> float:
    white = win_percent(move.eval_before)
    return white if " w " in move.fen_before else 100 - white


# Chance of winning at the clamped score.
_LOWEST_WIN = 100 / (1 + math.exp(_WIN_K * EVAL_CLAMP_CP))


def _flatter(win: float) -> float:
    win = max(_LOWEST_WIN, min(100 - _LOWEST_WIN, win)) / 100
    return float(100 / (1 + ((1 - win) / win) ** _FLATTER))


def move_accuracy(loss: float) -> float:
    """Accuracy of one move (0-100) from its `accuracy_loss`."""
    return max(0.0, min(100.0, 103.1668 * math.exp(-_ACCURACY_K * loss) - 3.1669))


def accuracy(losses: Iterable[float]) -> float | None:
    """Accuracy of the moves of a game, from each one's `accuracy_loss`; None without moves."""
    values = [move_accuracy(loss) for loss in losses]
    if not values:
        return None
    average = fmean(values)  # `mean` and `pstdev` are exact, and far slower over every game
    deviation = math.sqrt(fmean((value - average) ** 2 for value in values))
    game = _GAME_MEAN * average + _GAME_DEVIATION * deviation + _GAME_BASE
    return max(0.0, min(100.0, game))


def average_accuracy(games: Iterable[Iterable[float]]) -> float | None:
    """Mean accuracy of several games; None without any."""
    values = [value for losses in games if (value := accuracy(losses)) is not None]
    return mean(values) if values else None


def game_rating(
    game_accuracy: float | None, rating: int | None, moves: int, score: float | None
) -> int | None:
    """Rating a player's moves were worth in one game: a rough guide, not a measure.

    Chess.com does not publish how it works out its own, only that it compares the moves with
    what is expected at the player's rating. So does this one. `score`: 1, 0.5 or 0 points.
    `game_accuracy` is that of `game_rating_losses`, not the one shown for the game.
    None with too few moves or without a result.
    """
    if game_accuracy is None or rating is None or score is None or moves < GAME_RATING_MIN_MOVES:
        return None
    expected = _EXPECTED_ACCURACY + rating / 100
    above = game_accuracy - expected
    value = rating + _RATING_PER_POINT * above + _RATING_BY_SCORE[score]
    value -= _RATING_BELOW * min(0.0, above) ** 2
    value = max(value, rating - _RATING_MAX_DROP)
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
