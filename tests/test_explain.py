"""Explanations are read off engine lines; these tests script the lines."""

import chess

from teachess.engine.explain import Explanation, explain_move
from teachess.engine.models import PositionEval


def line(*pv: str, cp: int = 0, mate: int | None = None) -> PositionEval:
    return PositionEval(
        cp=None if mate is not None else cp,
        mate=mate,
        best_move=pv[0] if pv else None,
        pv=pv,
        depth=18,
    )


def explain(
    fen: str, uci: str, best: PositionEval, reply: PositionEval, loss: float = 40
) -> Explanation:
    explanation = explain_move(chess.Board(fen), chess.Move.from_uci(uci), best, reply, loss)
    assert explanation is not None
    return explanation


def test_good_moves_need_no_explanation() -> None:
    board = chess.Board()
    assert explain_move(board, chess.Move.from_uci("e2e4"), line("e2e4"), line("e7e5"), 0) is None


def test_moved_piece_left_without_defence() -> None:
    fen = "4k3/pp3ppp/8/3p4/8/2N5/PP3PPP/4K3 w - - 0 1"
    result = explain(fen, "c3b5", line("c3d5"), line("a7a6", "b5c3", "e8e7"))
    assert result.reason != "hangs_moved_piece"  # attacked, but the knight just leaves
    fen = "4k3/1p3ppp/p7/8/8/2N5/PP3PPP/4K3 w - - 0 1"
    result = explain(fen, "c3b5", line("e1e2"), line("a6b5", "e1e2", "e8e7"))
    assert result.reason == "hangs_moved_piece" and result.moves == 1
    assert result.text == "Deja el caballo de b5 sin defensa: lo aprovecha axb5."
    assert result.line.startswith("1...axb5") or result.line.startswith("1... axb5")
    assert not result.reveals_best


def test_threat_that_was_already_there() -> None:
    fen = "4k3/5ppp/8/3p4/4N3/8/PP3PPP/4K3 w - - 0 1"
    result = explain(fen, "a2a3", line("e4c3"), line("d5e4", "e1e2", "e8e7"))
    assert result.reason == "ignores_threat"
    assert "el caballo de e4" in result.text


def test_piece_that_loses_its_defender() -> None:
    # The queen on d1 guards the bishop on d3 from the queen on d8.
    fen = "3qk3/5ppp/8/8/8/3B4/5PPP/3QK3 w - - 0 1"
    result = explain(fen, "d1g4", line("d1c2"), line("d8d3", "g4e2", "d3e2"))
    assert result.reason == "leaves_piece"
    assert result.text.startswith("Deja de defender el alfil de d3")


def test_fork_after_the_move() -> None:
    fen = "r3k3/pp3ppp/8/8/2n5/8/PP3PPP/R3K2R b - - 0 1"
    result = explain(
        "4k3/pp3ppp/8/8/4n3/8/P4PPP/1R2K2R w - - 0 1",
        "a2a3",
        line("e1e2"),
        line("e4c3", "e1f1", "c3b1", "f1e1", "e8e7"),
    )
    assert result.reason != "allows_fork"  # only one piece attacked with profit
    result = explain(fen, "a7a6", line("c4b2"), line("h1h3", "c4b2", "e1e2"))
    assert result.reason != "allows_fork"
    result = explain(
        "4k3/5ppp/8/8/3n4/8/P4PPP/R3K3 w - - 0 1",
        "a2a3",
        line("e1d1"),
        line("d4c2", "e1d1", "c2a1", "d1c1", "e8e7"),
    )
    assert result.reason == "allows_fork"
    assert "ataque doble" in result.text and "al rey" in result.text
    assert "a la torre de a1" in result.text


def test_mates() -> None:
    fen = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"
    missed = explain(fen, "h2h3", line("d1d8", mate=1), line("h7h6"))
    assert missed.reason == "missed_mate" and missed.reveals_best
    assert missed.text == "Había mate en una jugada, empezando por Rd8#."
    far = explain(fen, "h2h3", line("d1d8", mate=9), line("h7h6"))
    assert far.text == "Rd8# ganaba por la fuerza, aunque el mate está a 9 jugadas."
    fen = "3r2k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"
    allowed = explain(fen, "e1a1", line("h2h3"), line("d8d1", "a1d1", mate=-1))
    assert allowed.reason == "allows_mate" and allowed.text == "Permite mate en una jugada."


def test_missed_capture() -> None:
    fen = "4k3/5ppp/8/3n4/4P3/8/5PPP/4K3 w - - 0 1"
    result = explain(fen, "h2h3", line("e4d5", "e8e7", "e1e2"), line("d5f6", "e1e2"))
    assert result.reason == "missed_material" and result.reveals_best
    assert result.text == "Se podía capturar el caballo de d5 con exd5."


def test_unfinished_exchange_at_the_end_of_the_line_is_not_a_loss() -> None:
    fen = "4k3/5ppp/8/8/8/2N5/5PPP/4K3 w - - 0 1"
    result = explain(fen, "h2h3", line("e1e2"), line("e8e7", "c3d5"))
    assert result.reason == "positional"
    assert "No pierde material" in result.text and not result.reveals_best


def test_lost_castling_and_checks() -> None:
    fen = "r1b1k2r/pp3ppp/8/8/1q6/5N2/PP3PPP/R1BQK2R w KQkq - 0 1"
    reply = line("b4e4", "e1f1", "e4d3")
    result = explain(fen, "f3g5", line("c1d2"), reply)
    assert result.reason == "king_exposed"
    assert "sin poder enrocar" in result.text
