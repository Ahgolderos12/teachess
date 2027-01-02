"""The analysis of a game while it is being made, for the web to play it on the board.

Nothing is asked of Stockfish here: the positions it has already evaluated are in the cache, and
the moves between them are judged like those of a finished analysis.
"""

import io
import sqlite3

import chess
import chess.pgn

from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.analysis import iter_analysis
from teachess.engine.models import ENGINE_LINES, MoveAnalysis, PositionEval
from teachess.engine.stockfish import terminal_score


class _NotYet(Exception):
    """Stockfish has not reached this position."""


class _Evaluated:
    """An Engine that only knows what is already in the cache."""

    def __init__(self, conn: sqlite3.Connection):
        self._conn = conn

    def analyse(self, board: chess.Board, depth: int) -> PositionEval:
        if board.is_game_over():
            return PositionEval(*terminal_score(board), best_move=None, pv=(), depth=0)
        known = repo.get_position_eval(self._conn, board.fen(), depth, ENGINE_LINES)
        if known is None:
            raise _NotYet
        return known


def moves_so_far(conn: sqlite3.Connection, stored: StoredGame, depth: int) -> list[MoveAnalysis]:
    """The moves judged from the start of the game up to the first position still missing."""
    moves: list[MoveAnalysis] = []
    parsed = chess.pgn.read_game(io.StringIO(stored.game.pgn))
    if parsed is None:
        return moves
    try:
        for move in iter_analysis(parsed, _Evaluated(conn), depth):
            moves.append(move)
    except _NotYet:
        pass
    return moves
