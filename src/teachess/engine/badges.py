"""One badge per move (brilliant, best, mistake...), decided from the engine's stored verdicts.

Badges add nuance to `Classification`, they never contradict it: the three error badges are the
same classes, "miss" is an error made right after the opponent's own error, and the rest split
the moves classified as "ok". The exception is "tricky", which, as on Chess.com, can also be an
inaccuracy. A known opening move that is not an error is "book", however good
it is. "tricky" is a move that is not the best but sets a problem with a single way out.
Nothing here calls the engine.
"""

from typing import Literal

import chess

from teachess.engine.book import is_book_move
from teachess.engine.created import created_tactic
from teachess.engine.lines import exchange
from teachess.engine.models import MoveAnalysis, PositionEval
from teachess.engine.scoring import ACCEPTABLE_WIN, MISTAKE_WIN, classify, win_percent

Badge = Literal[
    "brilliant",
    "great",
    "tricky",
    "best",
    "excellent",
    "good",
    "book",
    "forced",
    "inaccuracy",
    "mistake",
    "miss",
    "blunder",
]

EXCELLENT_WIN = 2.0  # win-% points lost at most
ONLY_MOVE_GAP = 20.0  # any other move would have been a blunder
# Lost, worse, level, better and won: a best move that keeps a change between them is great.
RESULT_STEPS = (20.0, 39.0, 61.0, 80.0)
SACRIFICE_MATERIAL = 2  # net pawns offered: from the exchange upwards
CAPTURE_PLIES = 4  # captures followed to tell a sacrifice from a trade
ALREADY_WINNING = 90.0  # a sacrifice when everything wins is not brilliant
TRICKY_REPLY_GAP = 10.0  # any other answer is at least an inaccuracy
TRICKY_THREAT = 2  # net pawns threatened: from winning the exchange upwards
UNDECIDED = (10.0, 90.0)  # win probability after a tricky move: the game is still on
STILL_FINE = 40.0  # a missed chance leaves the player roughly level, not lost

_VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 100,
}


def analysis_badge(move: MoveAnalysis, previous: MoveAnalysis | None = None) -> Badge:
    """Badge of a stored move; `previous` is the opponent's move just before it."""
    return move_badge(
        chess.Board(move.fen_before),
        chess.Move.from_uci(move.uci),
        move.eval_before,
        move.eval_after,
        move.win_loss,
        previous,
    )


def move_badge(
    board: chess.Board,
    move: chess.Move,
    before: PositionEval,
    after: PositionEval,
    loss: float,
    previous: MoveAnalysis | None = None,
) -> Badge:
    """`board` is the position before the move; `loss` its drop in win probability."""
    classification = classify(loss)
    win_after = _mover_win(after, board.turn)
    if classification != "ok":
        missed = previous is not None and previous.win_loss >= MISTAKE_WIN
        if missed and loss >= MISTAKE_WIN and win_after >= STILL_FINE:
            return "miss"
        if loss < ACCEPTABLE_WIN and _is_tricky(board, move, before, after, loss, previous):
            return "tricky"
        return classification
    if board.legal_moves.count() == 1:
        return "forced"

    if _after(board, move).is_checkmate():
        return "best"
    if is_book_move(board, move):
        return "book"
    is_best = move.uci() == before.best_move
    if (
        (is_best or loss < EXCELLENT_WIN)
        and win_after >= 50
        and _win_without_it(before, board.turn) < ALREADY_WINNING
        and _is_sacrifice(board, move)
    ):
        return "brilliant"
    if is_best:
        great = _only_good_move(board, move, before, previous) or _punishes(
            board, move, before, previous
        )
        return "great" if great else "best"
    if _is_tricky(board, move, before, after, loss, previous):
        return "tricky"
    return "excellent" if loss < EXCELLENT_WIN else "good"


def _only_good_move(
    board: chess.Board, move: chess.Move, before: PositionEval, previous: MoveAnalysis | None
) -> bool:
    """Every alternative was a mistake, and the move was not one that plays itself."""
    second = before.second
    if second is None:
        return False
    gap = _mover_win(before, board.turn) - _mover_win(second, board.turn)
    if gap < ONLY_MOVE_GAP:
        return False
    return not _is_recapture(move, previous) and not _wins_material(board, move)


def _punishes(
    board: chess.Board, move: chess.Move, before: PositionEval, previous: MoveAnalysis | None
) -> bool:
    """The opponent's error changed who is better, and this is the best way to keep it so."""
    if previous is None or previous.win_loss < MISTAKE_WIN or _is_recapture(move, previous):
        return False
    return _step(_mover_win(before, board.turn)) > _step(
        _mover_win(previous.eval_before, board.turn)
    )


def _step(win: float) -> int:
    return sum(win >= limit for limit in RESULT_STEPS)


def _is_tricky(
    board: chess.Board,
    move: chess.Move,
    before: PositionEval,
    after: PositionEval,
    loss: float,
    previous: MoveAnalysis | None,
) -> bool:
    """An offer or a threat that only one answer, and not an obvious one, holds.

    Chess.com's "Tricky" (December 2026): a good move or an inaccuracy that puts the opponent
    in a hard spot, by a sacrifice or a tactical threat, when the best move was not of that
    kind. It also asks that few players of that rating would play it, which is not measured.
    """
    if after.second is None or after.best_move is None:
        return False
    if not UNDECIDED[0] <= _mover_win(after, board.turn) <= UNDECIDED[1]:
        return False
    rival = not board.turn
    if _mover_win(after, rival) - _mover_win(after.second, rival) < TRICKY_REPLY_GAP:
        return False
    if _is_recapture(move, previous) or not _sets_problem(board, move):
        return False
    # A move as good as the best counts anyway: which one the engine prefers is then luck.
    if (
        loss >= EXCELLENT_WIN
        and before.best_move is not None
        and _sets_problem(board, chess.Move.from_uci(before.best_move))
    ):
        return False
    return not _is_obvious(_after(board, move), chess.Move.from_uci(after.best_move), move)


def _sets_problem(board: chess.Board, move: chess.Move) -> bool:
    return (
        _is_sacrifice(board, move) or _threatens(board, move) or bool(created_tactic(board, move))
    )


def _threatens(board: chess.Board, move: chess.Move) -> bool:
    """If the opponent did nothing, the next move would mate or win material. New: not so before."""
    played = _after(board, move)
    if played.is_check():
        return False
    waiting = _after(played, chess.Move.null())
    if _mates_at_once(waiting):
        return board.is_check() or not _mates_at_once(board)
    old = 0 if board.is_check() else _won_by_captures(board)
    return _won_by_captures(waiting) >= max(TRICKY_THREAT, old + 1)


def _mates_at_once(board: chess.Board) -> bool:
    return any(_after(board, move).is_checkmate() for move in board.legal_moves)


def _is_obvious(played: chess.Board, reply: chess.Move, move: chess.Move) -> bool:
    """Anyone would look at it: it takes the piece that moved or something loose, or it moves
    away the only piece under attack."""
    if reply.to_square == move.to_square or _wins_material(played, reply):
        return True
    if played.is_check():
        return False
    waiting = _after(played, chess.Move.null())
    attacked = [s for s in chess.SquareSet(played.occupied_co[played.turn]) if exchange(waiting, s)]
    return attacked == [reply.from_square]


def _is_recapture(move: chess.Move, previous: MoveAnalysis | None) -> bool:
    return (
        previous is not None
        and "x" in previous.san
        and chess.Move.from_uci(previous.uci).to_square == move.to_square
    )


def _win_without_it(before: PositionEval, mover: chess.Color) -> float:
    """Win probability with the second-best move, or with the best one if it is unknown."""
    return _mover_win(before.second or before, mover)


def _mover_win(evaluation: PositionEval, mover: chess.Color) -> float:
    white = win_percent(evaluation)
    return white if mover == chess.WHITE else 100 - white


# --- material ------------------------------------------------------------------------


def _captured_value(board: chess.Board, move: chess.Move) -> int:
    if board.is_en_passant(move):
        return _VALUES[chess.PAWN]
    piece = board.piece_type_at(move.to_square)
    return _VALUES[piece] if piece and board.is_capture(move) else 0


def _wins_material(board: chess.Board, move: chess.Move) -> bool:
    """A capture that simply takes something loose."""
    captured = _captured_value(board, move)
    return captured > 0 and captured - _won_by_captures(_after(board, move)) >= SACRIFICE_MATERIAL


def _is_sacrifice(board: chess.Board, move: chess.Move) -> bool:
    """The move newly lets the opponent win material, once every trade is played out."""
    offered = _won_by_captures(_after(board, move)) - _captured_value(board, move)
    if offered < SACRIFICE_MATERIAL:
        return False
    if board.is_check():
        return True
    # A piece that was already attacked and is still attacked is not being offered.
    waiting = _after(board, chess.Move.null())
    return _won_by_captures(waiting) < offered


def _won_by_captures(board: chess.Board, plies: int = CAPTURE_PLIES) -> int:
    """Net material the side to move wins with captures alone (0 if none pays off)."""
    if plies == 0:
        return 0
    best = 0  # capturing is optional
    for move in board.generate_legal_captures():
        gain = _captured_value(board, move)
        if gain > best:  # the reply can only lower it
            best = max(best, gain - _won_by_captures(_after(board, move), plies - 1))
    return best


def _after(board: chess.Board, move: chess.Move) -> chess.Board:
    result = board.copy(stack=False)
    result.push(move)
    return result
