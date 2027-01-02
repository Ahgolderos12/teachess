"""What a move has just created on the board, read without an engine."""

import chess
import pytest

from teachess.engine.created import Created, created_tactic, tactics_to_draw


def created(fen: str, san: str) -> Created | None:
    board = chess.Board(fen)
    return created_tactic(board, board.parse_san(san))


@pytest.mark.parametrize(
    ("fen", "san", "motif", "text"),
    [
        (
            "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5",
            "Bg5",
            "pin",
            "Clavada: el caballo de f6 queda clavado contra la dama de d8.",
        ),
        (
            "rB2k3/P4ppr/2n1pn2/2b5/Bpb5/3p1P2/1PP3PP/R4K2 w - - 5 29",
            "Bxc6+",
            "fork",
            "Ataque doble: el alfil de c6 ataca al rey y a la torre de a8.",
        ),
        (
            "2r1k2r/4ppbp/pp1p1np1/8/2nRP3/1NN2P2/PPP3PP/2K4R b k - 1 16",
            "Ng8",
            "discovered",
            "Ataque a la descubierta: el alfil de g7 ataca a la torre de d4.",
        ),
        (
            "4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1",
            "Nc5+",
            "discovered",
            "Jaque a la descubierta: lo da la torre de e1.",
        ),
        (
            "3q4/8/3k4/8/8/8/8/K6R w - - 0 1",
            "Rd1+",
            "skewer",
            "Enfilada: la torre de d1 ataca al rey y, detrás, a la dama de d8.",
        ),
        (
            "4k3/1ppp4/1p6/b7/8/2P5/1P6/4K3 w - - 0 1",
            "b4",
            "trapped",
            "Pieza atrapada: el alfil de a5 no tiene ninguna casilla segura.",
        ),
    ],
)
def test_finds_what_the_move_creates(fen: str, san: str, motif: str, text: str) -> None:
    result = created(fen, san)
    assert result is not None
    assert (result.motif, result.text) == (motif, text)
    assert result.marks.position == "after"


def test_a_pin_that_was_already_there_is_not_news() -> None:
    board = chess.Board("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5")
    for san in ("Bg5", "a6"):
        board.push_san(san)
    assert created_tactic(board, board.parse_san("a3")) is None
    assert created_tactic(board, board.parse_san("Bh4")) is None  # keeps the same pin


def test_a_fork_by_a_piece_that_can_be_taken_does_not_count() -> None:
    fork = "r3k3/8/8/3N4/8/8/8/4K3 w q - 0 1"
    assert created(fork, "Nc7+") is not None
    assert created(fork.replace("r3k3", "r2qk3"), "Nc7+") is None  # the queen takes it
    # The knight takes the bishop and the rook takes back: an even trade, but no fork is left.
    assert created("2r2k1r/q4ppp/4p3/pB6/1b3Q1P/1PB5/P3NPb1/R3K1R1 b Q - 6 22", "Bxc3+") is None


def test_nothing_to_draw_in_a_quiet_move() -> None:
    assert created(chess.STARTING_FEN, "e4") is None


def drawn(fen: str, san: str, *, good: bool = True) -> list[tuple[str, str, str]]:
    """Arrows of a move: (from, to, what it shows)."""
    board = chess.Board(fen)
    result = tactics_to_draw(board, board.parse_san(san), good=good)
    arrows = result.to_dict()["marks"]["arrows"] if result else []
    return [(arrow["from"], arrow["to"], arrow["role"]) for arrow in arrows]


# The positions the player sent as examples of what to draw.
MATE_THREAT = "r2qkbnr/ppp2ppp/2np4/4p3/2B1P3/3P1b1P/PPP2PP1/RNBQK2R w KQkq - 0 6"
FORK = "r2qkb1r/ppp2ppp/2np1n2/4p3/2B1P3/3P1Q1P/PPP2PP1/RNB2RK1 b kq - 3 7"
ATTACK = "r2qkbnr/ppp2ppp/2np4/4p3/2B1P1b1/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5"
DISCOVERED = "r3k2r/1ppn1pb1/p7/3pPR1p/2BP2pP/2P3P1/PqN1Q3/R5K1 w kq d6 0 20"
PIN = "rnbqkbnr/pppp3p/6p1/4Q3/4P3/8/PPP2PPP/RNB1KBNR b KQkq - 0 4"


def test_draws_each_tactic_like_the_examples() -> None:
    assert drawn(MATE_THREAT, "Qxf3") == [("f3", "f7", "mate")]
    assert drawn(FORK, "Nd4") == [("d4", "f3", "fork"), ("d4", "c2", "fork")]
    assert drawn(ATTACK, "h3") == [("h3", "g4", "attack")]
    assert drawn(DISCOVERED, "exd6+") == [("e2", "e8", "discovered"), ("d6", "c7", "attack")]
    assert drawn(PIN, "Be7") == [("e5", "e8", "pin")]  # it steps into the pin itself


def test_only_good_moves_show_a_plain_attack() -> None:
    assert drawn(ATTACK, "h3", good=False) == []
    assert drawn(FORK, "Nd4", good=False) != []


def test_a_threat_that_was_already_there_is_not_news() -> None:
    board = chess.Board(MATE_THREAT)
    for san in ("Qxf3", "a6"):
        board.push_san(san)
    assert tactics_to_draw(board, board.parse_san("a3"), good=True) is None
