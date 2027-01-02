"""The tactic a move has just created on the board: a fork, a pin, a skewer...

Unlike the explanations (`explain.py`), it applies to good moves too and says nothing about how
good the move is. It only looks at the board, so it needs no engine calls. Standing pins and
threats are left out: only what the last move brought counts.
"""

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Literal

import chess

from teachess.engine.lines import (
    VALUES,
    ArrowRole,
    Marks,
    SquareRole,
    after,
    agree,
    exchange,
    join,
    name_at,
    to_name,
    value_at,
)
from teachess.engine.tactics import fork_targets, is_trapped, pin_at

CreatedMotif = Literal["mate", "fork", "discovered", "pin", "skewer", "trapped", "attack"]

_SLIDERS = (chess.BISHOP, chess.ROOK, chess.QUEEN)


@dataclass(frozen=True)
class Created:
    motif: CreatedMotif
    text: str  # «Clava el caballo de f6 contra la dama de d8.»
    marks: Marks

    def to_dict(self) -> dict[str, Any]:
        return {"motif": self.motif, "text": self.text, "marks": self.marks.to_dict()}


def created_tactic(board: chess.Board, move: chess.Move) -> Created | None:
    """The main tactic that `move`, played on `board`, has just set up against the other side."""
    played = after(board, move)
    if played.is_game_over():
        return None
    return (
        _fork(board, played, move)
        or _discovered(board, played, move)
        or _pin(board, played)
        or _skewer(board, played, move)
        or _trapped(board, played, move)
    )


def tactics_to_draw(board: chess.Board, move: chess.Move, *, good: bool) -> Created | None:
    """Everything `move` has just set up, in one drawing: threats of mate, forks, attacks...

    Plain attacks only count in a `good` move: a bad one that attacks something would look right.
    """
    played = after(board, move)
    if played.is_game_over():
        return None
    found = [
        _mate_threat(board, played, move),
        _fork(board, played, move, pawns=True),
        _discovered(board, played, move),
        _pin(board, played),
        _own_pin(board, played, move),
        _skewer(board, played, move),
        _trapped(board, played, move),
        *(_attacks(board, played, move) if good else ()),
    ]
    kept: list[Created] = []
    taken: set[chess.Square] = set()  # a piece is only shown in the most serious of its troubles
    for tactic in found:
        if tactic is None:
            continue
        aims = {target for _, target, _ in tactic.marks.arrows}
        aims |= {square for square, role in tactic.marks.squares if role == "target"}
        if aims <= taken:
            continue
        kept.append(tactic)
        taken |= aims
    if not kept:
        return None
    arrows = [arrow for tactic in kept for arrow in tactic.marks.arrows]
    squares = dict(square for tactic in reversed(kept) for square in tactic.marks.squares)
    text = " ".join(tactic.text for tactic in kept)
    return _created(kept[0].motif, text, played, arrows, list(squares.items()))


def _mate_threat(board: chess.Board, played: chess.Board, move: chess.Move) -> Created | None:
    """If the other side did nothing, the next move would be mate. It was not so before."""
    if played.is_check() or not _safe(played, move.to_square):
        return None
    waiting = _passed(played)
    mates = list(_mates_in_one(waiting))
    if not mates or (not board.is_check() and any(_mates_in_one(board))):
        return None
    mate = next((m for m in mates if m.from_square == move.to_square), mates[0])
    return _created(
        "mate",
        f"Amenaza de mate: {waiting.san(mate)}.",
        played,
        [(mate.from_square, mate.to_square, "mate")],
        [(mate.from_square, "attacker")],
    )


def _mates_in_one(board: chess.Board) -> Iterator[chess.Move]:
    for move in board.legal_moves:
        if board.gives_check(move) and after(board, move).is_checkmate():
            yield move


def _attacks(board: chess.Board, played: chess.Board, move: chess.Move) -> Iterator[Created]:
    """The piece that moved goes for something, a loose pawn included, that was not in danger."""
    attacker = move.to_square
    if not _safe(played, attacker):
        return
    for target in played.attacks(attacker) & played.occupied_co[played.turn]:
        if played.piece_type_at(target) == chess.KING or not _threatened(played, target):
            continue
        if not board.is_check() and exchange(board, target) > 0:
            continue
        names = name_at(played, attacker), to_name(name_at(played, target))
        yield _created(
            "attack",
            f"Ataque: {names[0]} amenaza {names[1]}.",
            played,
            [(attacker, target, "attack")],
            [(attacker, "attacker"), (target, "target")],
        )


def _fork(
    board: chess.Board, played: chess.Board, move: chess.Move, *, pawns: bool = False
) -> Created | None:
    """`pawns`: next to a piece, a loose pawn is a target too."""
    attacker = move.to_square
    if not _safe(played, attacker):
        return None
    targets = [s for s in fork_targets(board, move) if _threatened(played, s)]
    if pawns and targets:
        loose = played.attacks(attacker) & played.pieces(chess.PAWN, played.turn)
        targets += [s for s in loose if _threatened(played, s)]
    old = [s for s in targets if s in board.attacks(move.from_square)]
    if len(targets) < 2 or len(old) == len(targets):
        return None
    names = join([to_name(name_at(played, square)) for square in targets])
    return _created(
        "fork",
        f"Ataque doble: {name_at(played, attacker)} ataca {names}.",
        played,
        [(attacker, square, "fork") for square in targets],
        [
            (attacker, "attacker"),
            *(
                (square, "king" if played.piece_type_at(square) == chess.KING else "target")
                for square in targets
            ),
        ],
    )


def _discovered(board: chess.Board, played: chess.Board, move: chess.Move) -> Created | None:
    """The piece that moved opens the line of the one behind it."""
    for slider in _sliders(played, board.turn):
        if slider == move.to_square or board.piece_at(slider) != played.piece_at(slider):
            continue
        opened = played.attacks(slider) & ~board.attacks(slider)
        for target in opened & played.occupied_co[played.turn]:
            if move.from_square not in chess.SquareSet.between(slider, target):
                continue
            check = played.piece_type_at(target) == chess.KING
            if not check and not (_is_prey(played, slider, target) and _safe(played, slider)):
                continue
            behind = name_at(played, slider)
            text = (
                f"Jaque a la descubierta: lo da {behind}."
                if check
                else f"Ataque a la descubierta: {behind} ataca {to_name(name_at(played, target))}."
            )
            return _created(
                "discovered",
                text,
                played,
                [(slider, target, "discovered")],
                [(slider, "attacker"), (target, "king" if check else "target")],
            )
    return None


def _pin(board: chess.Board, played: chess.Board) -> Created | None:
    for square in _pieces(played):
        pin = pin_at(played, square)
        if pin is None or not _safe(played, pin.pinner):
            continue
        before = pin_at(board, square)
        if before is not None and before.behind == pin.behind:
            continue  # it already was
        piece = played.piece_type_at(square)
        assert piece is not None
        victim, behind = name_at(played, square), name_at(played, pin.behind)
        return _created(
            "pin",
            f"Clavada: {victim} queda {agree(piece, 'clavado')} contra {behind}.",
            played,
            [(pin.pinner, pin.behind, "pin")],
            [(pin.pinner, "attacker"), (square, "pinned"), (pin.behind, "target")],
        )
    return None


def _own_pin(board: chess.Board, played: chess.Board, move: chess.Move) -> Created | None:
    """The piece that moved has just stepped into a pin, e.g. to block a check."""
    pin = pin_at(played, move.to_square)
    if pin is None or exchange(_passed(played), pin.pinner) > 0:
        return None
    piece = played.piece_type_at(move.to_square)
    if piece is None or piece == chess.PAWN:
        return None
    before = pin_at(board, move.from_square)
    if before is not None and before.behind == pin.behind:
        return None
    return _created(
        "pin",
        f"Clavada: {name_at(played, pin.pinned)} queda {agree(piece, 'clavado')} "
        f"contra {name_at(played, pin.behind)}.",
        played,
        [(pin.pinner, pin.behind, "pin")],
        [(pin.pinner, "attacker"), (pin.pinned, "pinned"), (pin.behind, "target")],
    )


def _skewer(board: chess.Board, played: chess.Board, move: chess.Move) -> Created | None:
    attacker = move.to_square
    if played.piece_type_at(attacker) not in _SLIDERS or not _safe(played, attacker):
        return None
    enemies = _pieces(played)
    for front in played.attacks(attacker) & enemies:
        if not _is_prey(played, attacker, front):
            continue
        lifted = played.copy(stack=False)
        lifted.remove_piece_at(front)
        for behind in lifted.attacks(attacker) & enemies:
            if front not in chess.SquareSet.between(attacker, behind):
                continue
            if value_at(played, front) < value_at(played, behind):
                continue  # that is a pin
            if not _is_prey(lifted, attacker, behind):
                continue
            if front in board.attacks(move.from_square) and move.from_square in _line(
                attacker, front
            ):
                continue  # it only came closer or stepped back
            names = [to_name(name_at(played, square)) for square in (front, behind)]
            return _created(
                "skewer",
                f"Enfilada: {name_at(played, attacker)} ataca {names[0]} y, detrás, {names[1]}.",
                played,
                [(attacker, behind, "skewer")],
                [(attacker, "attacker"), (front, "target"), (behind, "target")],
            )
    return None


def _trapped(board: chess.Board, played: chess.Board, move: chess.Move) -> Created | None:
    if played.is_check() or not _safe(played, move.to_square):
        return None
    for square in played.attacks(move.to_square) & _pieces(played):
        if played.piece_type_at(square) == chess.KING or exchange(board, square) > 0:
            continue  # it was falling already
        if is_trapped(played, square) and not _can_be_saved(played, square):
            return _created(
                "trapped",
                f"Pieza atrapada: {name_at(played, square)} no tiene ninguna casilla segura.",
                played,
                [(move.to_square, square, "trapped")],
                [(move.to_square, "attacker"), (square, "target")],
            )
    return None


# --- board helpers -----------------------------------------------------------------------


def _safe(played: chess.Board, square: chess.Square) -> bool:
    """The side to move cannot take that piece, not even as an even trade that ends the threat."""
    worth = value_at(played, square)
    captures = played.generate_legal_captures(to_mask=chess.BB_SQUARES[square])
    return all(worth < exchange(after(played, move), square) for move in captures)


def _is_prey(played: chess.Board, attacker: chess.Square, target: chess.Square) -> bool:
    """Worth attacking: the king, a loose piece or a more valuable one. Pawns are not."""
    piece = played.piece_at(target)
    if piece is None or piece.piece_type == chess.PAWN:
        return False
    if piece.piece_type == chess.KING or not played.is_attacked_by(piece.color, target):
        return True
    return VALUES[piece.piece_type] > value_at(played, attacker)


def _threatened(played: chess.Board, square: chess.Square) -> bool:
    """It would be lost if the side to move did nothing (always so for a king in check)."""
    if played.piece_type_at(square) == chess.KING:
        return True
    return exchange(_passed(played), square) > 0


def _can_be_saved(played: chess.Board, square: chess.Square) -> bool:
    """Some move by another piece defends it, blocks the attack or takes the attacker."""
    return any(
        exchange(after(played, move), square) == 0
        for move in played.legal_moves
        if move.from_square != square
    )


def _passed(board: chess.Board) -> chess.Board:
    """The same position with the other side to move, also when it is check."""
    result = board.copy(stack=False)
    result.turn = not board.turn
    result.ep_square = None
    return result


def _pieces(board: chess.Board) -> chess.SquareSet:
    """Those of the side to move, without its pawns."""
    return chess.SquareSet(board.occupied_co[board.turn] & ~board.pawns)


def _sliders(board: chess.Board, color: chess.Color) -> Iterator[chess.Square]:
    for piece in _SLIDERS:
        yield from board.pieces(piece, color)


def _line(a: chess.Square, b: chess.Square) -> chess.SquareSet:
    return chess.SquareSet.ray(a, b)


def _created(
    motif: CreatedMotif,
    text: str,
    played: chess.Board,
    arrows: list[tuple[chess.Square, chess.Square, ArrowRole]],
    squares: list[tuple[chess.Square, SquareRole]],
) -> Created:
    return Created(motif, text, Marks("after", played.fen(), tuple(arrows), tuple(squares)))
