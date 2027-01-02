"""Explanations are read off engine lines; these tests script the lines."""

import json
import re
from pathlib import Path
from typing import Any

import chess
import pytest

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


# --- motives, on positions from real games -----------------------------------------------

# One position per motive with the lines Stockfish stored for it and the text, which was read
# against those lines before writing it down.
CASES: list[dict[str, Any]] = json.loads(
    (Path(__file__).parent / "fixtures" / "explanations.json").read_text(encoding="utf-8")
)


def stored(data: dict[str, Any]) -> PositionEval:
    pv = tuple(data["pv"].split())
    return PositionEval(data["cp"], data["mate"], pv[0] if pv else None, pv, 18)


def explain_case(case: dict[str, Any]) -> Explanation:
    return explain(
        case["fen"], case["move"], stored(case["best"]), stored(case["reply"]), case["loss"]
    )


@pytest.mark.parametrize("case", CASES, ids=[f"{c['reason']}-{c['move']}" for c in CASES])
def test_motives_from_real_games(case: dict[str, Any]) -> None:
    result = explain_case(case)
    assert (result.reason, result.text) == (case["reason"], case["text"])


def test_real_games_cover_the_motives() -> None:
    covered = {case["reason"] for case in CASES}
    assert covered >= {
        "allows_fork",
        "allows_discovered",
        "allows_pin",
        "allows_defender_removal",
        "allows_trap",
        "allows_draw",
        "missed_draw",
        "king_shield",
        "should_castle",
        "allows_seventh",
        "wrong_recapture",
        "bad_trade",
        "weak_pawns",
        "slow_development",
        "loses_tempo",
        "missed_tempo",
        "positional",
    }


@pytest.mark.parametrize("case", CASES, ids=[f"{c['reason']}-{c['move']}" for c in CASES])
def test_marks_match_the_board_they_are_drawn_on(case: dict[str, Any]) -> None:
    result = explain_case(case)
    marks = result.marks
    assert marks is not None
    board, played = chess.Board(case["fen"]), chess.Board(case["fen"])
    played.push_uci(case["move"])
    drawn = chess.Board(marks.fen)
    if marks.position != "line":
        assert drawn.fen() == (board if marks.position == "before" else played).fen()
        assert marks.path == ""
    else:
        reached = board if result.reveals_best else played
        for san in re.sub(r"\d+\.+", "", marks.path).split():
            reached.push_san(san)
        assert reached.fen() == drawn.fen()
    replied = drawn.copy()
    for origin, target, role in marks.arrows:
        if role in ("best", "reply", "mate"):
            assert any((m.from_square, m.to_square) == (origin, target) for m in drawn.legal_moves)
            replied.push(chess.Move(origin, target))
        elif role == "defender":  # takes it
            assert target in drawn.attacks(origin)
        elif role != "pin":  # from where the piece stands once the drawn move is played
            between = chess.SquareSet.between(origin, target) & replied.occupied
            assert target in replied.attacks(origin) or len(between) == 1  # skewered
        else:
            between = chess.SquareSet.between(origin, target) & drawn.occupied
            assert len(between) == 1  # the pinned piece
        assert role != "best" or result.reveals_best
    assert all(drawn.piece_at(square) for square, _ in marks.squares)


def test_marks_as_the_api_sends_them() -> None:
    fen = "4k3/1p3ppp/p7/8/8/2N5/PP3PPP/4K3 w - - 0 1"
    result = explain(fen, "c3b5", line("e1e2"), line("a6b5", "e1e2", "e8e7"))
    assert result.to_dict()["marks"] == {
        "position": "after",
        "fen": "4k3/1p3ppp/p7/1N6/8/8/PP3PPP/4K3 b - - 1 1",
        "path": "",
        "arrows": [{"from": "a6", "to": "b5", "role": "reply"}],
        "squares": [{"square": "b5", "role": "target"}],
    }
    assert "marks" not in result.to_dict(marks=False)
    assert "sequence" not in result.to_dict(marks=False)


def test_the_sequence_reaches_the_piece_that_falls() -> None:
    fen = "4k3/1p3ppp/p7/8/8/2N5/PP3PPP/4K3 w - - 0 1"
    result = explain(fen, "c3b5", line("e1e2"), line("a6b5", "e1e2", "e8e7"))
    sequence = result.to_dict()["sequence"]
    assert sequence["start_fen"].startswith("4k3/1p3ppp/p7/1N6/")
    assert [step["san"] for step in sequence["steps"]] == ["axb5"]
    assert sequence["steps"][0]["fen"].startswith("4k3/1p3ppp/8/1p6/")


# --- motives without a real example ------------------------------------------------------


def test_knight_outpost() -> None:
    fen = "6k1/5ppp/2n5/4p3/4P3/8/5PPP/R5K1 w - - 0 30"
    refutation = line("c6d4", "a1a7", "g7g6", "a7a8")
    result = explain(fen, "h2h3", line("a1c1", "g7g6", "c1c5"), refutation, 15)
    assert result.reason == "allows_outpost"
    assert "se instale en d4" in result.text
    # The best move allows it too, so it is not what was wrong.
    result = explain(fen, "h2h3", line("a1a6", "c6d4", "g1f1"), refutation, 25)
    assert result.reason == "positional"
    # A pawn on c2 can chase the knight away.
    fen = "6k1/5ppp/2n5/4p3/4P3/8/2P2PPP/R5K1 w - - 0 30"
    result = explain(fen, "h2h3", line("a1c1", "g7g6", "c1c5"), refutation, 15)
    assert result.reason == "positional"


def test_passed_pawn() -> None:
    fen = "6k1/5ppp/8/3pp3/8/4P3/5PPP/6K1 w - - 0 30"
    best = line("g1f1", "g8f8", "f1e2", "f8e7")
    result = explain(fen, "h2h3", best, line("d5d4", "e3e4", "g8f8", "g1f1"))
    assert result.reason == "allows_passed_pawn"
    assert result.text == "Permite al rival un peón pasado y avanzado en d4."
    # The best move allows it too.
    best = line("g1f1", "d5d4", "e3e4", "g8f8", "f1e1")
    result = explain(fen, "h2h3", best, line("d5d4", "e3e4", "g8f8", "g1f1"))
    assert result.reason == "positional"


def test_positional_pin() -> None:
    fen = "2b1k3/5ppp/8/8/8/5N2/3P1PPP/3QK3 w - - 0 30"
    best = line("h2h3", "e8e7", "d2d4")
    result = explain(fen, "d2d3", best, line("c8g4", "d3d4", "e8e7"), 15)
    assert result.reason == "allows_pin"
    assert result.text == (
        "Permite una clavada: Bg4 deja el caballo de f3 clavado contra la dama de d1."
    )
    # Too small a defect to be the reason of a blunder.
    result = explain(fen, "d2d3", best, line("c8g4", "d3d4", "e8e7"), 40)
    assert result.reason == "positional"


def test_a_discovered_check_explains_a_mistake_even_without_losing_material() -> None:
    fen = "r2r4/3n2R1/pk6/1p1K3p/3P2pP/1B2N3/P7/2R5 w - - 0 40"
    result = explain(fen, "d5d6", line("e3f5"), line("d7c5", "d6e5", "c5b3"), 35)
    assert result.reason == "allows_discovered"
    first = result.to_dict()["sequence"]["steps"][0]["created"]
    assert first["marks"]["arrows"][0] == {"from": "d8", "to": "d6", "role": "discovered"}


def test_trading_when_behind() -> None:
    fen = "3rk3/5ppp/1n6/8/8/8/5PPP/3RK3 w - - 0 30"
    result = explain(fen, "d1d8", line("d1a1", "e8e7"), line("e8d8", "e1e2"), 15)
    assert result.reason == "bad_trade"
    assert result.text.startswith("Cambia las torres yendo por detrás en material")


def test_minor_defects_do_not_explain_big_mistakes() -> None:
    for case in CASES:
        if case["reason"] in ("weak_pawns", "slow_development", "missed_tempo"):
            assert case["loss"] < 20
            assert explain_case({**case, "loss": 45}).reason != case["reason"]


def test_a_piece_taken_back_just_after_the_line_is_not_lost() -> None:
    """Real game: 20... Rxh5 is answered by 22. Qxh5, right where the line used to be cut."""
    fen = "r3k2r/pppq1pb1/3p1n2/5R1p/2B1P1pP/2PP2P1/PP6/RN1Q2K1 w kq - 1 16"
    reply = ("d6d5 c4d5 e8c8 g1h2 f6d5 f5d5 d7e7 d5h5 h8h5 d1g4 e7e6 g4h5 d8d3 a1g1").split()
    result = explain(fen, "b1a3", line("b1d2", cp=200), line(*reply, cp=130), loss=12)
    assert "torre" not in result.text and result.reason != "loses_material"
