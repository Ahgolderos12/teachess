"""Badges are decided from engine verdicts; these tests script the verdicts."""

import chess

from teachess.engine.analysis import analyse_game
from teachess.engine.badges import analysis_badge, move_badge
from teachess.engine.models import MoveAnalysis, PositionEval
from teachess.engine.scoring import classify, win_loss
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


def analysed(uci: str, before: PositionEval, after: PositionEval, *, san: str) -> MoveAnalysis:
    """A move of White, as context for the answer to it."""
    loss = win_loss(before, after, chess.WHITE)
    return MoveAnalysis(
        ply=33,
        san=san,
        uci=uci,
        fen_before=chess.STARTING_FEN,
        eval_before=before,
        eval_after=after,
        best_move_san=None,
        cp_loss=0,
        win_loss=loss,
        classification=classify(loss),
        phase="middlegame",
        clock_seconds=None,
    )


def test_ok_moves_are_split_by_quality() -> None:
    before = ev(30, "e1d2")
    assert badge(QUIET, "e1d2", before, ev(30)) == "best"
    assert badge(QUIET, "e1e2", before, ev(20)) == "excellent"
    assert badge(QUIET, "a2a3", before, ev(-10)) == "good"
    assert badge(QUIET, "a2a4", before, ev(-50)) == "inaccuracy"


def test_only_good_move_is_great_when_the_alternatives_are_mistakes() -> None:
    assert badge(QUIET, "e1d2", with_second("e1d2", 100, -200), ev(100)) == "great"
    assert badge(QUIET, "e1d2", with_second("e1d2", 100, 60), ev(100)) == "best"
    # Unknown second line (analysis made before it was stored): never claimed.
    assert badge(QUIET, "e1d2", ev(100, "e1d2"), ev(100)) == "best"


# From a real game: 17. Na4? lets 17... Qb4 attack two pieces.
AFTER_NA4 = "r3k2r/pp1nnpp1/1q2p2p/2bpP2P/N5P1/3Q1N2/PPP2P2/R1B2RK1 b kq - 5 17"


def test_best_answer_to_an_error_is_great_if_it_changes_who_is_better() -> None:
    level = ev(-48, "a2a3")
    error = analysed("c3a4", level, ev(-282), san="Na4")
    answer = with_second("b6b4", -282, -94)
    assert badge(AFTER_NA4, "b6b4", answer, ev(-285), error) == "great"
    # Not if Black was already as well off, nor if White's move was no error.
    ahead = analysed("c3a4", ev(-200, "a2a3"), ev(-350), san="Na4")
    assert badge(AFTER_NA4, "b6b4", answer, ev(-285), ahead) == "best"
    fine = analysed("c3a4", ev(-270, "a2a3"), ev(-282), san="Na4")
    assert badge(AFTER_NA4, "b6b4", answer, ev(-285), fine) == "best"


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
    assert badges == ["book", "book", "mistake", "book", "book", "blunder", "best"]


def test_known_opening_moves_are_book() -> None:
    start = chess.STARTING_FEN
    assert badge(start, "e2e4", ev(30, "d2d4"), ev(20)) == "book"
    assert badge(start, "e2e4", ev(30, "e2e4"), ev(30)) == "book"  # even if it is the best
    assert badge(start, "e2e4", ev(30, "d2d4"), ev(-200)) == "blunder"


# From a real game: 33... Nb3 attacks the rook on c1 and prepares ...a3; only 34. Na7 holds.
TRICKY = "2r1b1k1/4ppb1/3p2p1/1Nn5/p1P5/4B3/2R1B1PP/2R4K b - - 5 33"


def test_a_problem_with_a_single_answer_is_tricky() -> None:
    before = ev(330, "a4a3")
    assert badge(TRICKY, "c5b3", before, with_second("b5a7", 340, 80)) == "tricky"
    assert badge(TRICKY, "c5b3", before, with_second("b5a7", 420, 80)) == "tricky"
    # As on Chess.com, an inaccuracy can be tricky too.
    assert badge(TRICKY, "c5b3", ev(250, "a4a3"), with_second("b5a7", 340, 80)) == "tricky"


def test_not_tricky_when_the_answer_is_easy_or_the_move_is_not_ok() -> None:
    before = ev(330, "a4a3")
    # Several answers hold, or it is not known how good the second one is.
    assert badge(TRICKY, "c5b3", before, with_second("b5a7", 340, 320)) == "excellent"
    assert badge(TRICKY, "c5b3", before, ev(340, "b5a7")) == "excellent"
    # Never hides an error, never replaces the best move, and not once the game is decided.
    assert badge(TRICKY, "c5b3", ev(0, "a4a3"), with_second("b5a7", 340, 80)) == "blunder"
    assert badge(TRICKY, "c5b3", ev(340, "c5b3"), with_second("b5a7", 340, 80)) == "best"
    assert badge(TRICKY, "c5b3", ev(890, "a4a3"), with_second("b5a7", 900, 400)) == "excellent"
    # A quiet move poses no problem, however narrow the reply.
    assert badge(TRICKY, "g8h7", before, with_second("b5a7", 340, 80)) == "excellent"


def test_not_tricky_when_a_better_move_set_a_problem_too() -> None:
    # 33... Nd3 forks the rook and the pawns as well.
    after = with_second("b5a7", 400, 80)
    assert badge(TRICKY, "c5b3", ev(330, "a4a3"), after) == "tricky"
    assert badge(TRICKY, "c5b3", ev(330, "c5d3"), after) == "good"
    as_good = with_second("b5a7", 340, 80)
    assert badge(TRICKY, "c5b3", ev(330, "c5d3"), as_good) == "tricky"


def test_moving_the_attacked_piece_away_is_an_obvious_answer() -> None:
    fen = "4k3/pp3ppp/8/8/3n4/8/PP2PPPP/4K2R w K - 0 1"  # 1. e3 only attacks the knight
    assert badge(fen, "e2e3", ev(0, "e1d1"), with_second("d4c2", -10, 300)) == "excellent"
