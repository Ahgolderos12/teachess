"""Per-move analysis of a game: losses, classification, phase and clock."""

import sqlite3
from collections.abc import Iterator

import chess
import chess.pgn

from teachess.db import repository as repo
from teachess.engine.models import Engine, MoveAnalysis, Phase, PositionEval
from teachess.engine.scoring import classify, cp_loss, win_loss

OPENING_LAST_FULLMOVE = 10
ENDGAME_MAX_PIECE_MATERIAL = 13  # per side, excluding pawns and king
_PIECE_VALUES = {chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}


class PersistentCacheEngine:
    """Engine decorator that stores evaluations in SQLite, keyed by (FEN, depth)."""

    def __init__(self, inner: Engine, conn: sqlite3.Connection, *, min_lines: int = 1):
        """`min_lines`: ignore cached evaluations that scored fewer moves than this."""
        self._inner = inner
        self._conn = conn
        self._min_lines = min_lines

    def analyse(self, board: chess.Board, depth: int) -> PositionEval:
        fen = board.fen()
        cached = repo.get_position_eval(self._conn, fen, depth, self._min_lines)
        if cached is not None:
            return cached
        result = self._inner.analyse(board, depth)
        repo.put_position_eval(self._conn, fen, depth, result)
        return result


def analyse_game(game: chess.pgn.Game, engine: Engine, depth: int) -> list[MoveAnalysis]:
    """Analyse every mainline move. Each position is evaluated once."""
    return list(iter_analysis(game, engine, depth))


def iter_analysis(game: chess.pgn.Game, engine: Engine, depth: int) -> Iterator[MoveAnalysis]:
    """The same, move by move: each one as soon as its two positions are evaluated."""
    board = game.board()
    before = engine.analyse(board, depth)
    for ply, node in enumerate(game.mainline(), start=1):
        move = node.move
        mover = board.turn
        fen_before = board.fen()
        san = board.san(move)
        best_san = _legal_san(board, before.best_move)
        phase = game_phase(board)

        board.push(move)
        after = engine.analyse(board, depth)
        played_best = move.uci() == before.best_move
        loss = 0 if played_best else cp_loss(before, after, mover)
        win_drop = 0.0 if played_best else win_loss(before, after, mover)
        yield MoveAnalysis(
            ply=ply,
            san=san,
            uci=move.uci(),
            fen_before=fen_before,
            eval_before=before,
            eval_after=after,
            best_move_san=best_san,
            cp_loss=loss,
            win_loss=win_drop,
            classification=classify(win_drop),
            phase=phase,
            clock_seconds=node.clock(),
        )
        before = after


def game_phase(board: chess.Board) -> Phase:
    """Simple heuristic: endgame by remaining piece material, opening by move number."""
    material = [
        sum(len(board.pieces(piece, color)) * value for piece, value in _PIECE_VALUES.items())
        for color in chess.COLORS
    ]
    if max(material) <= ENDGAME_MAX_PIECE_MATERIAL:
        return "endgame"
    if board.fullmove_number <= OPENING_LAST_FULLMOVE:
        return "opening"
    return "middlegame"


def _legal_san(board: chess.Board, uci: str | None) -> str | None:
    """SAN of an engine move, or None if it is missing or not legal here."""
    if uci is None:
        return None
    try:
        move = chess.Move.from_uci(uci)
    except ValueError:
        return None
    return board.san(move) if board.is_legal(move) else None
