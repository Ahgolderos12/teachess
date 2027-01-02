"""Whether a position set up by hand can be analysed and, if not, why, in the player's words."""

import chess

_PROBLEMS = (
    (chess.STATUS_NO_WHITE_KING, "Falta el rey blanco."),
    (chess.STATUS_NO_BLACK_KING, "Falta el rey negro."),
    (chess.STATUS_TOO_MANY_KINGS, "Solo puede haber un rey de cada color."),
    (chess.STATUS_PAWNS_ON_BACKRANK, "No puede haber peones en la primera ni en la última fila."),
    (chess.STATUS_TOO_MANY_WHITE_PAWNS, "Las blancas tienen más de 8 peones."),
    (chess.STATUS_TOO_MANY_BLACK_PAWNS, "Las negras tienen más de 8 peones."),
    (chess.STATUS_TOO_MANY_WHITE_PIECES, "Las blancas tienen más de 16 piezas."),
    (chess.STATUS_TOO_MANY_BLACK_PIECES, "Las negras tienen más de 16 piezas."),
    (
        chess.STATUS_BAD_CASTLING_RIGHTS,
        "Para enrocar, el rey y la torre deben estar en su casilla.",
    ),
    (chess.STATUS_INVALID_EP_SQUARE, "Esa captura al paso no es posible."),
    (chess.STATUS_TOO_MANY_CHECKERS, "El rey está en jaque por demasiadas piezas a la vez."),
    (chess.STATUS_IMPOSSIBLE_CHECK, "Ese jaque no puede darse en una partida."),
)


def position_problems(board: chess.Board) -> list[str]:
    """Empty if the position is legal. Without both kings, nothing else is worth saying."""
    status = board.status()
    problems = [text for flag, text in _PROBLEMS if status & flag]
    if status & chess.STATUS_OPPOSITE_CHECK and not status & chess.STATUS_TOO_MANY_KINGS:
        if board.turn == chess.WHITE:
            turn, rival = "las blancas", "negro"
        else:
            turn, rival = "las negras", "blanco"
        problems.append(f"Le toca a {turn} y el rey {rival} ya está en jaque: cambia el turno.")
    if status and not problems:
        problems.append("Esta posición no es legal.")
    return problems
