"""The bundled opening book (data from lichess-org/chess-openings)."""

import chess

from teachess.engine.book import BookExit, book_exit, in_book, is_book_move


def play(*sans: str, fen: str = chess.STARTING_FEN) -> BookExit | None:
    start = chess.Board(fen)
    board, moves = start.copy(), []
    for san in sans:
        moves.append(board.push_san(san))
    return book_exit(start, moves)


def test_the_bundled_data_is_readable() -> None:
    board = chess.Board()
    for san in ("e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"):
        assert is_book_move(board, board.parse_san(san))
        board.push_san(san)
    assert in_book(board)
    assert not is_book_move(board, board.parse_san("Nb1"))


def test_move_that_leaves_the_book() -> None:
    found = play("e4", "e5", "Nf3", "Nc6", "Bb5", "h5", "O-O")
    assert found is not None and found.opening is not None
    assert (found.opening.eco, found.opening.name) == ("C60", "Ruy Lopez")
    assert (found.last_ply, found.exit_ply) == (5, 6)
    assert "a6" in found.alternatives and "h5" not in found.alternatives


def test_transpositions_reach_the_same_opening() -> None:
    direct = play("d4", "d5", "c4", "e6", "Nc3", "Nf6")
    swapped = play("c4", "e6", "Nc3", "Nf6", "d4", "d5")
    assert direct is not None and swapped is not None
    assert direct.opening == swapped.opening and swapped.last_ply == 6


def test_going_back_into_the_book_moves_the_exit() -> None:
    board = chess.Board()
    board.push_san("d4")
    assert not is_book_move(board, board.parse_san("a5"))  # until 2. e4 makes it a Ware Defense
    found = play("d4", "a5", "e4", "h5")
    assert found is not None
    assert (found.last_ply, found.exit_ply) == (3, 4)


def test_game_that_ends_in_the_book_or_never_enters_it() -> None:
    found = play("e4", "e5")
    assert found is not None
    assert (found.last_ply, found.exit_ply, found.alternatives) == (2, None, ())
    assert play("Kd2", fen="4k3/8/8/8/8/8/8/4K3 w - - 0 1") is None
    assert play() is None
