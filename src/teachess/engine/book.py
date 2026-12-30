"""Opening book: the positions of every catalogued opening line, bundled for offline use.

Data from lichess-org/chess-openings (CC0), rebuilt with `scripts/build_openings.py`. It lists
named openings, not the best moves: a dubious gambit is in the book too, so being "book" says
that a move is known, never that it is good. Positions are matched, not move orders, so
transpositions are recognised.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import chess

_FILE = Path(__file__).with_name("openings.tsv")


@dataclass(frozen=True)
class Opening:
    eco: str
    name: str


@dataclass(frozen=True)
class BookExit:
    """How far a game follows the book."""

    opening: Opening | None  # last named position reached
    last_ply: int  # last move that is still in the book
    exit_ply: int | None  # first move out of it (None: the game ended in the book)
    alternatives: tuple[str, ...]  # moves (SAN) that stayed in the book instead


@lru_cache(maxsize=1)
def _positions() -> dict[str, Opening | None]:
    book: dict[str, Opening | None] = {}
    for line in _FILE.read_text(encoding="utf-8").splitlines():
        epd, eco, name = line.split("\t")
        book[epd] = Opening(eco, name) if eco else None
    return book


def in_book(board: chess.Board) -> bool:
    """The position belongs to a catalogued opening line."""
    return board.epd() in _positions()


def named_opening(board: chess.Board) -> Opening | None:
    """The opening this very position gives its name to, if any."""
    return _positions().get(board.epd())


def is_book_move(board: chess.Board, move: chess.Move) -> bool:
    """The move, played on `board`, reaches a book position."""
    played = board.copy(stack=False)
    played.push(move)
    return in_book(played)


def book_exit(start: chess.Board, moves: Iterable[chess.Move]) -> BookExit | None:
    """Where a game leaves the book for good; None if it never was in it."""
    board = start.copy(stack=False)
    book = _positions()
    opening: Opening | None = None
    last, total, last_board = 0, 0, board.copy(stack=False)
    for ply, move in enumerate(moves, start=1):
        board.push(move)
        total = ply
        epd = board.epd()
        if epd in book:
            opening = book[epd] or opening
            last, last_board = ply, board.copy(stack=False)
    if last == 0:
        return None
    if last == total:
        return BookExit(opening, last, None, ())
    known = [last_board.san(m) for m in last_board.legal_moves if is_book_move(last_board, m)]
    return BookExit(opening, last, last + 1, tuple(sorted(known)))
