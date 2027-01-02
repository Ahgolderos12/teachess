"""Hints for an exercise, from vague to specific, that never name the move.

The LLM gets these instead of the solution: it cannot give away what it does not know.
"""

import chess

from teachess.engine.lines import piece_name
from teachess.engine.models import MoveAnalysis
from teachess.memory.mistakes import kind_of

_BY_KIND = {
    "mate": "En la partida permitiste un mate. Antes de mover, mira todos los jaques del rival.",
    "material": "En la partida quedó material sin defender. Mira qué piezas tuyas están atacadas.",
    "tactic": "En la partida permitiste un golpe táctico. Antes de mover, mira qué jaques y "
    "capturas tendría el rival después.",
    "missed": "Aquí había una jugada que ganaba. Mira tus jaques, tus capturas y tus amenazas.",
    "position": "No se trata de ganar material, sino de mejorar la posición: el rey, el "
    "desarrollo o los peones.",
}


def exercise_hints(move: MoveAnalysis) -> list[str]:
    hints = [_BY_KIND[kind]] if (kind := kind_of(move)) else []
    if move.best_move_san is None:
        return hints
    board = chess.Board(move.fen_before)
    best = board.parse_san(move.best_move_san)
    if board.gives_check(best):
        nature = "un jaque"
    elif board.is_capture(best):
        nature = "una captura"
    else:
        nature = "una jugada tranquila, ni jaque ni captura"
    piece = board.piece_type_at(best.from_square)
    assert piece is not None
    return [
        *hints,
        f"La mejor jugada es {nature}.",
        f"La pieza que se mueve: {piece_name(piece, best.from_square)}.",
    ]
