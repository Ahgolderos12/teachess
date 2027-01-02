from itertools import pairwise
from types import SimpleNamespace

import chess

from teachess.engine import scoring
from teachess.engine.models import PositionEval


def test_game_rating_matches_the_reviews_it_was_fitted_to():
    # Accuracy, rating, result and the figure Chess.com gave, rounded to 50.
    for accuracy, rating, score, shown in (
        (96.7, 1056, 1.0, 1850),
        (87.8, 1043, 0.0, 1200),
        (78.9, 1039, 1.0, 1500),
        (69.2, 1020, 0.0, 1000),
    ):
        value = scoring.game_rating(accuracy, rating, 30, score)
        assert value is not None and abs(value - shown) <= 50


def test_winning_does_not_hide_a_terrible_game():
    # 7 blunders at 46.6 % and a win: Chessigma gave 250 to the winner and 100 to the loser.
    assert scoring.game_rating(46.6, 1044, 30, 1.0) == 250
    assert scoring.game_rating(33.6, 468, 30, 0.0) == 100


def _moves(evals, side):
    """The moves of one side (w or b) from the score after each move, starting level."""
    scores = [PositionEval(cp=cp, mate=None, best_move=None, pv=(), depth=18) for cp in evals]
    moves = []
    for ply, (before, after) in enumerate(pairwise(scores), start=1):
        mover = chess.WHITE if ply % 2 else chess.BLACK
        if (mover == chess.WHITE) == (side == "w"):
            move = SimpleNamespace(
                fen_before=f"8/8/8/8/8/8/8/8 {side} - - 0 1",
                eval_before=before,
                win_loss=scoring.win_loss(before, after, mover),
            )
            moves.append(move)
    return moves


def test_moves_of_a_lost_game_do_not_raise_its_rating():
    # A real game: Black drops the queen on move 10 (+8) and plays 47 more moves. Chess.com shows
    # an accuracy of 82.7 and a game rating of 250; the winner, who was also 1040, gets 1750.
    opening = [31, 27, 21, 23, 17, -22, -3, -173, -151, -326, -327, -365, -176, -195, 75]
    opening += [-201, -207, -183, 146, 77, 801]
    evals = opening + [800] * 94
    lost = _moves(evals, "b")
    shown = scoring.accuracy(scoring.played_loss(m) for m in lost)
    useful = scoring.game_rating_losses(lost)
    assert shown is not None and shown > 75
    assert len(useful) == 10
    assert scoring.game_rating(scoring.accuracy(useful), 1033, len(lost), 0.0) == 250

    won = _moves(evals, "w")
    assert len(scoring.game_rating_losses(won)) == len(won)  # a won game can still be spoilt


def test_game_rating_needs_moves_a_rating_and_a_result():
    assert scoring.game_rating(0.0, 300, 30, 0.0) == 100  # never below the lowest rating
    assert scoring.game_rating(84.0, 1000, 5, 1.0) is None
    assert scoring.game_rating(84.0, None, 30, 1.0) is None
    assert scoring.game_rating(None, 1000, 30, 1.0) is None
    assert scoring.game_rating(84.0, 1000, 30, None) is None
