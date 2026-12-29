"""Why a move fails, in one Spanish sentence, read off the engine's own lines.

Every claim is checked on the board along Stockfish's refutation (or its best line): who
captures what, whether a piece was defended, which pieces a move attacks. When no concrete
reason shows up the text says so instead of making one up. Nothing here calls the engine.
"""

from dataclasses import asdict, dataclass
from typing import Any, Literal

import chess

from teachess.engine.models import MoveAnalysis, PositionEval
from teachess.engine.scoring import INACCURACY_WIN

Reason = Literal[
    "allows_mate",
    "missed_mate",
    "hangs_moved_piece",
    "ignores_threat",
    "leaves_piece",
    "allows_fork",
    "allows_promotion",
    "loses_material",
    "missed_material",
    "king_exposed",
    "should_castle",
    "positional",
]

# Reasons told without mentioning what was better.
_WITHOUT_BEST_MOVE: frozenset[Reason] = frozenset(
    {
        "allows_mate",
        "hangs_moved_piece",
        "ignores_threat",
        "leaves_piece",
        "allows_fork",
        "allows_promotion",
        "loses_material",
        "king_exposed",
        "positional",
    }
)

LINE_PLIES = 11  # how far a line is followed looking for the point
SHOWN_PLIES = 5  # explanations show short lines
MIN_LOSS = 1  # pawns
HUMAN_MATE = 5  # longer forced mates are beyond what a person is expected to see

_VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 100,
}
_NAMES = {
    chess.PAWN: "el peón",
    chess.KNIGHT: "el caballo",
    chess.BISHOP: "el alfil",
    chess.ROOK: "la torre",
    chess.QUEEN: "la dama",
    chess.KING: "el rey",
}

_MASCULINE = {chess.PAWN, chess.KNIGHT, chess.BISHOP}


@dataclass(frozen=True)
class Explanation:
    reason: Reason
    text: str
    line: str  # SAN line that proves it ("" if there is none)
    moves: int | None  # moves until the point is reached (1: straight away)

    @property
    def reveals_best(self) -> bool:
        """The text names the best move, so it would spoil an exercise."""
        return self.reason not in _WITHOUT_BEST_MOVE

    def to_dict(self) -> dict[str, Any]:
        return {**asdict(self), "reveals_best": self.reveals_best}


@dataclass(frozen=True)
class _Capture:
    ply: int  # index in the line
    by: chess.Color
    piece: chess.PieceType  # captured
    origin: chess.Square  # where the captured piece stood when the line began
    promotion: bool = False


@dataclass(frozen=True)
class _Line:
    start: chess.Board
    moves: tuple[chess.Move, ...]
    events: tuple[_Capture, ...]
    net: int  # material won by the side moving first, once the exchanges are over
    reached: int  # ply at which that balance is reached for good


def explain_analysis(move: MoveAnalysis) -> Explanation | None:
    return explain_move(
        chess.Board(move.fen_before),
        chess.Move.from_uci(move.uci),
        move.eval_before,
        move.eval_after,
        move.win_loss,
    )


def explain_move(
    board: chess.Board, move: chess.Move, before: PositionEval, after: PositionEval, loss: float
) -> Explanation | None:
    """Reason for a move that loses at least an inaccuracy; None for good moves."""
    if loss < INACCURACY_WIN:
        return None
    mover = board.turn
    after_board = _after(board, move)
    refutation = _follow(after_board, after.pv)
    best = _follow(board, before.pv)
    best_san = board.san(best.moves[0]) if best.moves else None

    mate = _mate_for(after, not mover)
    if mate is not None:
        text = "Permite mate en una jugada." if mate == 1 else f"Permite mate en {mate} jugadas."
        return Explanation("allows_mate", text, _san(refutation, SHOWN_PLIES), mate)
    missed_mate = _mate_for(before, mover)
    if missed_mate is not None and best_san:
        if missed_mate > HUMAN_MATE:
            text = f"{best_san} ganaba por la fuerza, aunque el mate está a {missed_mate} jugadas."
        else:
            when = "en una jugada" if missed_mate == 1 else f"en {missed_mate} jugadas"
            text = f"Había mate {when}, empezando por {best_san}."
        return Explanation("missed_mate", text, _san(best, SHOWN_PLIES), missed_mate)

    captured = _captured(board, move)
    lost = refutation.net - (_VALUES[captured] if captured else 0)
    missed = best.net + lost
    if lost >= MIN_LOSS and refutation.events:
        return _material_loss(board, move, refutation, lost)
    if best.net > 0 and missed >= MIN_LOSS and best_san:
        return _missed_material(board, best, best_san)
    return _positional(board, refutation, best, best_san)


# --- reasons ---------------------------------------------------------------------------


def _material_loss(board: chess.Board, move: chess.Move, line: _Line, lost: int) -> Explanation:
    captured = _captured(board, move)
    won = [e for e in line.events if e.by == line.start.turn and e.ply <= line.reached]
    # Being recaptured after taking something of the same worth is a trade, not the mistake.
    traded = captured is not None and _VALUES[captured] >= _value_at(line.start, move.to_square)
    blamed = [e for e in won if not (traded and e.origin == move.to_square)] or won
    key = _key_capture(blamed, lost)
    shown = _san(line, SHOWN_PLIES)
    reply = line.start.san(line.moves[0])
    moves = line.reached // 2 + 1

    if key.promotion:
        text = "Permite que un peón rival corone."
        return Explanation("allows_promotion", text, shown, moves)
    victim = f"{_NAMES[key.piece]} de {chess.square_name(key.origin)}"
    total = _amount(lost, key.piece)
    if key.ply == 0:
        if key.origin == move.to_square:
            defended = line.start.is_attacked_by(board.turn, key.origin)
            state = "mal defendido" if defended else "sin defensa"
            if key.piece in (chess.ROOK, chess.QUEEN):
                state = state.replace("defendido", "defendida")
            text = f"Deja {victim} {state}: lo aprovecha {reply}{total}."
            return Explanation("hangs_moved_piece", text, shown, moves)
        if _already_loose(board, key.origin):
            text = f"No atiende la amenaza sobre {victim}: cae con {reply}{total}."
            return Explanation("ignores_threat", text, shown, moves)
        guarded = move.from_square in board.attackers(board.turn, key.origin)
        why = "Deja de defender" if guarded else "Deja a tiro"
        text = f"{why} {victim}: cae con {reply}{total}."
        return Explanation("leaves_piece", text, shown, moves)

    targets = _fork_targets(line.start, line.moves[0])
    if len(targets) >= 2 and key.origin in targets:
        both = _join([_describe(line.start, square) for square in targets])
        text = f"Permite un ataque doble: {reply} amenaza {both}{total}."
        return Explanation("allows_fork", text, shown, moves)
    what = victim if _VALUES[key.piece] == lost else _worth(lost)
    text = f"Permite {reply}, y en {moves} jugadas se pierde {what}."
    return Explanation("loses_material", text, shown, moves)


def _missed_material(board: chess.Board, best: _Line, best_san: str) -> Explanation:
    mover = board.turn
    won = [e for e in best.events if e.by == mover and e.ply <= best.reached]
    shown = _san(best, SHOWN_PLIES)
    moves = best.reached // 2 + 1
    key = _key_capture(won, best.net) if won else None
    if key is None or key.promotion:
        return Explanation("missed_material", f"{best_san} ganaba material.", shown, moves)
    victim = f"{_NAMES[key.piece]} de {chess.square_name(key.origin)}"
    targets = _fork_targets(board, best.moves[0])
    if key.ply > 0 and len(targets) >= 2 and key.origin in targets:
        both = _join([_describe(board, square) for square in targets])
        text = f"Se escapa un ataque doble: {best_san} amenazaba {both}."
    elif key.ply == 0:
        text = f"Se podía capturar {victim} con {best_san}{_amount(best.net, key.piece)}."
    else:
        what = victim if _VALUES[key.piece] == best.net else _worth(best.net)
        text = f"{best_san} ganaba {what} en {moves} jugadas."
    return Explanation("missed_material", text, shown, moves)


def _positional(
    board: chess.Board, refutation: _Line, best: _Line, best_san: str | None
) -> Explanation:
    """No material at stake: say what the lines do show about the kings, or admit it."""
    mover = board.turn
    shown = _san(refutation, SHOWN_PLIES)
    position = refutation.start.copy(stack=False)
    checks = 0
    loses_castling = False
    for move in refutation.moves:
        if position.turn == mover:
            king_move = position.piece_type_at(move.from_square) == chess.KING
            if king_move and not position.is_castling(move) and position.has_castling_rights(mover):
                loses_castling = True
        elif position.gives_check(move):
            checks += 1
        position.push(move)
    if loses_castling and checks:
        text = "Deja al rey sin poder enrocar y expuesto a jaques."
        return Explanation("king_exposed", text, shown, None)
    if checks >= 2:
        text = f"Deja al rey expuesto: la línea del motor trae {checks} jaques."
        return Explanation("king_exposed", text, shown, None)
    if best.moves and board.is_castling(best.moves[0]):
        text = f"Era el momento de enrocar ({best_san})."
        return Explanation("should_castle", text, shown, None)
    text = "No pierde material a corto plazo, pero empeora la posición."
    return Explanation("positional", text, shown, None)


def _key_capture(events: list[_Capture], net: int) -> _Capture:
    """The capture that explains the balance: worth exactly that, else the biggest one."""
    exact = [e for e in events if _VALUES[e.piece] == net and not e.promotion]
    return exact[0] if exact else max(events, key=lambda e: (_VALUES[e.piece], -e.ply))


def _amount(net: int, piece: chess.PieceType) -> str:
    """Adds the final balance when it differs from the piece named in the sentence."""
    return "" if net == _VALUES[piece] else f" (al final, {_worth(net)})"


def _worth(net: int) -> str:
    return "un peón" if net == 1 else f"material por valor de {net} peones"


def _already_loose(board: chess.Board, square: chess.Square) -> bool:
    """The opponent was already threatening to win that piece before the move."""
    if board.is_check():
        return False
    waiting = _after(board, chess.Move.null())
    piece = board.piece_type_at(square)
    attackers = [
        m.from_square for m in waiting.generate_legal_captures(to_mask=chess.BB_SQUARES[square])
    ]
    if piece is None or not attackers:
        return False
    cheapest = min(_value_at(board, s) for s in attackers)
    return cheapest < _VALUES[piece] or not board.is_attacked_by(board.turn, square)


def _fork_targets(board: chess.Board, move: chess.Move) -> list[chess.Square]:
    """Pieces the moved piece now attacks with profit (king, loose or more valuable ones)."""
    after = _after(board, move)
    own = _VALUES[after.piece_type_at(move.to_square) or chess.PAWN]
    targets = []
    for square in after.attacks(move.to_square):
        piece = after.piece_at(square)
        if piece is None or piece.color == board.turn or piece.piece_type == chess.PAWN:
            continue
        loose = not after.is_attacked_by(piece.color, square)
        if piece.piece_type == chess.KING or loose or _VALUES[piece.piece_type] > own:
            targets.append(square)
    return sorted(targets, key=lambda s: -_value_at(after, s))


# --- following a line --------------------------------------------------------------------


def _follow(start: chess.Board, pv: tuple[str, ...]) -> _Line:
    """Play a line and work out the material balance where its exchanges end."""
    board = start.copy(stack=False)
    first = board.turn
    origins = {square: square for square in chess.SQUARES}
    moves: list[chess.Move] = []
    events: list[_Capture] = []
    balance = [0]  # after each ply, for the side moving first
    quiet = [True]
    for ply, uci in enumerate(pv[:LINE_PLIES]):
        try:
            move = chess.Move.from_uci(uci)
        except ValueError:
            break
        if not board.is_legal(move):
            break
        side = board.turn
        gained = 0
        captured = _captured(board, move)
        if captured is not None:
            square = move.to_square
            if board.is_en_passant(move):
                square = chess.square(
                    chess.square_file(square), chess.square_rank(move.from_square)
                )
            events.append(_Capture(ply, side, captured, origins[square]))
            gained += _VALUES[captured]
        if move.promotion:
            events.append(_Capture(ply, side, move.promotion, move.from_square, promotion=True))
            gained += _VALUES[move.promotion] - _VALUES[chess.PAWN]
        origins[move.to_square] = origins[move.from_square]
        board.push(move)
        moves.append(move)
        balance.append(balance[-1] + (gained if side == first else -gained))
        quiet.append(not gained)
    # An exchange is over when the next move of the line neither captures nor promotes. The
    # end of the line only counts if it is quiet too: a capture there may have a recapture.
    settled = [i for i in range(len(moves) + 1) if (i < len(moves) and quiet[i + 1]) or quiet[i]]
    end = settled[-1]
    net = balance[end]
    reached = end
    while reached > 0 and balance[reached - 1] == net:
        reached -= 1
    return _Line(start, tuple(moves), tuple(events), net, max(0, reached - 1))


def _san(line: _Line, plies: int) -> str:
    return line.start.variation_san(line.moves[:plies]) if line.moves else ""


def _mate_for(evaluation: PositionEval, color: chess.Color) -> int | None:
    """Moves to mate if `color` has a forced one."""
    if evaluation.mate is None or (evaluation.mate > 0) != (color == chess.WHITE):
        return None
    return abs(evaluation.mate) or None


def _captured(board: chess.Board, move: chess.Move) -> chess.PieceType | None:
    if board.is_en_passant(move):
        return chess.PAWN
    return board.piece_type_at(move.to_square) if board.is_capture(move) else None


def _value_at(board: chess.Board, square: chess.Square) -> int:
    piece = board.piece_type_at(square)
    return _VALUES[piece] if piece else 0


def _describe(board: chess.Board, square: chess.Square) -> str:
    piece = board.piece_type_at(square)
    assert piece is not None
    if piece == chess.KING:
        return "al rey"
    name = _NAMES[piece].replace("el ", "al ") if piece in _MASCULINE else f"a {_NAMES[piece]}"
    return f"{name} de {chess.square_name(square)}"


def _join(parts: list[str]) -> str:
    return parts[0] if len(parts) == 1 else f"{', '.join(parts[:-1])} y {parts[-1]}"


def _after(board: chess.Board, move: chess.Move) -> chess.Board:
    result = board.copy(stack=False)
    result.push(move)
    return result
