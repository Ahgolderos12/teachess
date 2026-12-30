"""Badges are decided from engine verdicts; these tests script the verdicts."""

import chess

from teachess.engine.analysis import analyse_game
from teachess.engine.badges import analysis_badge, move_badge
from teachess.engine.models import MoveAnalysis, PositionEval
from teachess.engine.scoring import win_loss
from tests.fakes import SCHOLAR_PGN, ScriptedEngine, ev, read

QUIET = "4k3/pp3ppp/8/8/8/8/PP3PPP/4K3 w - - 0 1"
BACK_RANK = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"


def with_second(best: str, cp: int, second_cp: int) -> PositionEval:
    return PositionEval(cp=cp, mate=None, best_move=best, pv=(best,), depth=10, second_cp=second_cp)


def badge(
    fen: str,
    uci: str,
    before: PositionEval,
    after: PositionEval,
    previous: MoveAnalysis | None = None,
) -> str:
    board = chess.Board(fen)
    loss = 0.0 if uci == before.best_move else win_loss(before, after, board.turn)
    return move_badge(board, chess.Move.from_uci(uci), before, after, loss, previous)


def test_ok_moves_are_split_by_quality() -> None:
    before = ev(30, "e1d2")
    assert badge(QUIET, "e1d2", before, ev(30)) == "best"
    assert badge(QUIET, "e1e2", before, ev(20)) == "excellent"
    assert badge(QUIET, "a2a3", before, ev(-30)) == "good"
    assert badge(QUIET, "a2a4", before, ev(-120)) == "inaccuracy"


def test_only_good_move_is_great_when_the_alternatives_are_mistakes() -> None:
    assert badge(QUIET, "e1d2", with_second("e1d2", 100, -200), ev(100)) == "great"
    assert badge(QUIET, "e1d2", with_second("e1d2", 100, 60), ev(100)) == "best"
    # Unknown second line (analysis made before it was stored): never claimed.
    assert badge(QUIET, "e1d2", ev(100, "e1d2"), ev(100)) == "best"


def test_recaptures_and_free_pieces_are_not_great() -> None:
    hanging = "4k3/8/8/3r4/4P3/8/8/4K3 w - - 0 1"
    assert badge(hanging, "e4d5", with_second("e4d5", 300, -400), ev(300)) == "best"


def test_sound_sacrifice_is_brilliant() -> None:
    sacrifice = "r5k1/5ppp/8/8/8/3B4/5PPP/6K1 w - - 0 1"  # Bxh7+ gives a bishop for a pawn
    assert badge(sacrifice, "d3h7", with_second("d3h7", 200, 0), ev(200)) == "brilliant"
    # The same move is not brilliant if it loses, or if everything else was winning anyway.
    assert badge(sacrifice, "d3h7", ev(-300, "d3h7"), ev(-300)) == "best"
    assert badge(sacrifice, "d3h7", with_second("d3h7", 950, 900), ev(950)) == "best"


def test_protected_piece_is_not_a_sacrifice() -> None:
    trade = "3r2k1/5ppp/8/8/8/8/3R1PPP/3R2K1 w - - 0 1"
    assert badge(trade, "d2d8", with_second("d2d8", 200, 0), ev(200)) != "brilliant"


def test_leaving_an_attacked_piece_or_trading_is_not_a_sacrifice() -> None:
    # From real games: the a1 rook was already attacked; each side takes a bishop.
    ignored = "r3kb1r/ppp1qppp/5n2/3p1b2/3P1P2/2N2N2/PPn1B1PP/R1BQ1RK1 w kq - 0 10"
    assert badge(ignored, "e2d3", ev(42, "e2d3"), ev(42)) == "best"
    traded = "6k1/5pp1/4p2p/1Rb5/r2p1P2/5KP1/PB5P/8 b - - 0 42"
    assert badge(traded, "a4a2", ev(-274, "a4a2"), ev(-274)) == "best"


def test_checkmate_and_forced_moves() -> None:
    assert badge(BACK_RANK, "d1d8", ev(mate=1, best="d1d8"), ev(100_000)) == "best"
    single = "k7/8/8/8/8/8/1r6/K7 w - - 0 1"  # the king can only take the rook
    assert chess.Board(single).legal_moves.count() == 1
    assert badge(single, "a1b2", ev(0, "a1b2"), ev(0)) == "forced"


def test_failing_to_punish_an_error_is_a_miss() -> None:
    moves = analyse_game(read(SCHOLAR_PGN), ScriptedEngine(), 10)
    blunder = moves[5]
    assert analysis_badge(blunder, moves[4]) == "blunder"
    winning = ev(600, "e1d2")
    assert badge(QUIET, "a2a3", winning, ev(0), blunder) == "miss"
    assert badge(QUIET, "a2a3", winning, ev(0)) == "blunder"
    assert badge(QUIET, "a2a3", winning, ev(-600), blunder) == "blunder"  # now losing


def test_badges_of_a_whole_game() -> None:
    moves = analyse_game(read(SCHOLAR_PGN), ScriptedEngine(), 10)
    badges = [analysis_badge(m, p) for m, p in zip(moves, [None, *moves], strict=False)]
    # 2. Qh5 is a catalogued opening, but the book never hides an error. Mate is not "book".
    assert badges == ["book", "book", "inaccuracy", "book", "book", "blunder", "best"]


def test_known_opening_moves_are_book() -> None:
    start = chess.STARTING_FEN
    assert badge(start, "e2e4", ev(30, "d2d4"), ev(20)) == "book"
    assert badge(start, "e2e4", ev(30, "e2e4"), ev(30)) == "book"  # even if it is the best
    assert badge(start, "e2e4", ev(30, "d2d4"), ev(-200)) == "mistake"
