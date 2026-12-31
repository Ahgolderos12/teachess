"""Tactical motives behind a capture in an engine line: forks, pins, discovered attacks...

A motive is only reported when the line itself carries it out: the move that sets it up is
followed, on the attacker's next move, by the capture of the piece it was aimed at.
"""

from dataclasses import dataclass
from typing import Literal

import chess

from teachess.engine.lines import (
    VALUES,
    ArrowRole,
    Capture,
    Line,
    SquareRole,
    after,
    agree,
    exchange,
    join,
    name_at,
    to_name,
    value_at,
)

Motif = Literal["fork", "discovered", "skewer", "pin", "defender", "trapped"]

_LEADS: dict[str, tuple[str, str]] = {
    "fork": ("Permite un ataque doble", "Se escapa un ataque doble"),
    "discovered": ("Permite un ataque a la descubierta", "Se escapa un ataque a la descubierta"),
    "discovered_check": (
        "Permite un jaque a la descubierta",
        "Se escapa un jaque a la descubierta",
    ),
    "skewer": ("Permite una enfilada", "Se escapa una enfilada"),
    "pin": ("Permite una clavada", "Se escapa una clavada"),
    "old_pin": ("Permite aprovechar una clavada", "Se podía aprovechar una clavada"),
    "defender": ("Permite eliminar al defensor", "Se podía eliminar al defensor"),
    "trapped": ("Permite atrapar una pieza", "Se podía atrapar una pieza"),
}

LAST_SETUP_PLY = 4  # a motive set up later than the third move is not a human explanation

_SLIDERS = {chess.BISHOP, chess.ROOK, chess.QUEEN}


@dataclass(frozen=True)
class Tactic:
    motif: Motif
    ply: int  # move of the line that sets it up
    allowed: str  # «Permite un ataque doble»
    missed: str  # «Se escapa un ataque doble»
    present: str  # what happens, told as something the line does
    past: str  # the same, told as a missed chance
    arrows: tuple[tuple[chess.Square, chess.Square, ArrowRole], ...]
    squares: tuple[tuple[chess.Square, SquareRole], ...]


@dataclass(frozen=True)
class Pin:
    pinner: chess.Square
    pinned: chess.Square
    behind: chess.Square


def find_tactic(line: Line, key: Capture) -> Tactic | None:
    """The motive that wins the piece captured in `key`, if the line shows one."""
    setup = key.ply - 2
    if key.promotion or setup < 0 or setup > LAST_SETUP_PLY:
        return None
    victim = line.board(setup).piece_at(key.square)
    moved = line.moves[setup + 1].from_square == key.square
    if victim is None or victim.piece_type != key.piece or victim.color == key.by or moved:
        return None  # it was not there yet when the threat was made
    return (
        _standing_pin(line, setup, key)
        or _fork(line, setup, key)
        or _discovered(line, setup, key)
        or _skewer(line, setup, key)
        or _pin(line, setup, key)
        or _defender(line, setup, key)
        or _trapped(line, setup, key)
    )


def _fork(line: Line, ply: int, key: Capture) -> Tactic | None:
    move = line.moves[ply]
    targets = fork_targets(line.board(ply), move)
    if len(targets) < 2 or key.square not in targets:
        return None
    if line.moves[key.ply].from_square != move.to_square:
        return None
    both = join([to_name(name_at(line.board(ply), square)) for square in targets])
    san = line.san(ply)
    return Tactic(
        "fork",
        ply,
        *_LEADS["fork"],
        f"{san} amenaza {both}",
        f"{san} amenazaba {both}",
        tuple((move.to_square, square, "fork") for square in targets),
        ((move.to_square, "attacker"), *((square, "target") for square in targets)),
    )


def fork_targets(board: chess.Board, move: chess.Move) -> list[chess.Square]:
    """Pieces the moved piece now attacks with profit (king, loose or more valuable ones)."""
    played = after(board, move)
    own = VALUES[played.piece_type_at(move.to_square) or chess.PAWN]
    targets = []
    for square in played.attacks(move.to_square):
        piece = played.piece_at(square)
        if piece is None or piece.color == board.turn or piece.piece_type == chess.PAWN:
            continue
        loose = not played.is_attacked_by(piece.color, square)
        if piece.piece_type == chess.KING or loose or VALUES[piece.piece_type] > own:
            targets.append(square)
    return sorted(targets, key=lambda s: -value_at(played, s))


def _discovered(line: Line, ply: int, key: Capture) -> Tactic | None:
    before, played, move = line.board(ply), line.board(ply + 1), line.moves[ply]
    capturer = line.moves[key.ply].from_square
    mover = name_at(before, move.from_square)
    san = line.san(ply)
    king = played.king(not key.by)
    checkers = [s for s in played.checkers() if s != move.to_square]
    if checkers and king is not None and capturer == move.to_square:
        # The line behind gives check while the piece that moved goes for something else.
        if key.square not in played.attacks(move.to_square):
            return None
        behind = name_at(played, checkers[0])
        target = to_name(name_at(played, key.square))
        return Tactic(
            "discovered",
            ply,
            *_LEADS["discovered_check"],
            f"con {san}, {behind} da jaque y la pieza que se mueve ataca {target}",
            f"con {san}, {behind} daba jaque y la pieza que se movía atacaba {target}",
            ((checkers[0], king, "discovered"), (move.to_square, key.square, "attack")),
            ((checkers[0], "attacker"), (king, "king"), (key.square, "target")),
        )
    if capturer == move.to_square or played.piece_type_at(capturer) not in _SLIDERS:
        return None
    opened = (
        before.piece_at(capturer) == played.piece_at(capturer)
        and capturer not in before.attackers(key.by, key.square)
        and capturer in played.attackers(key.by, key.square)
    )
    if not opened or move.from_square not in chess.SquareSet.between(capturer, key.square):
        return None
    behind = name_at(played, capturer)
    target = to_name(name_at(played, key.square))
    return Tactic(
        "discovered",
        ply,
        *_LEADS["discovered"],
        f"al apartarse {mover} ({san}), {behind} ataca {target}",
        f"al apartarse {mover} ({san}), {behind} atacaba {target}",
        ((capturer, key.square, "discovered"),),
        ((capturer, "attacker"), (key.square, "target")),
    )


def _skewer(line: Line, ply: int, key: Capture) -> Tactic | None:
    played, move = line.board(ply + 1), line.moves[ply]
    attacker = move.to_square
    if (
        played.piece_type_at(attacker) not in _SLIDERS
        or line.moves[key.ply].from_square != attacker
    ):
        return None
    front = line.moves[ply + 1].from_square  # the piece that steps aside
    if front not in played.attacks(attacker):
        return None
    if front not in chess.SquareSet.between(attacker, key.square):
        return None
    if value_at(played, front) < value_at(played, key.square):
        return None  # that would be a pin
    names = [to_name(name_at(played, square)) for square in (front, key.square)]
    san = line.san(ply)
    return Tactic(
        "skewer",
        ply,
        *_LEADS["skewer"],
        f"{san} ataca {names[0]} y, detrás, {names[1]}",
        f"{san} atacaba {names[0]} y, detrás, {names[1]}",
        ((attacker, key.square, "skewer"),),
        ((attacker, "attacker"), (front, "target"), (key.square, "target")),
    )


def _standing_pin(line: Line, setup: int, key: Capture) -> Tactic | None:
    """The first move pins the piece, which stays pinned until it falls a few moves later."""
    if setup == 0 or line.board(1).piece_at(key.square) != line.board(setup).piece_at(key.square):
        return None
    pinner = line.moves[0].to_square
    for ply in range(1, key.ply + 1):
        pin = pin_at(line.board(ply), key.square)
        if pin is None or pin.pinner != pinner:
            return None
    return _pin(line, 0, key)


def _pin(line: Line, ply: int, key: Capture) -> Tactic | None:
    played, move = line.board(ply + 1), line.moves[ply]
    pin = pin_at(played, key.square)
    if pin is None or pin_at(line.board(key.ply), key.square) is None:
        return None
    if move.to_square not in played.attackers(key.by, key.square):
        return None  # the line does something else first
    victim = name_at(played, key.square)
    state = f"{agree(key.piece, 'clavado')} contra {name_at(played, pin.behind)}"
    san = line.san(ply)
    if pin.pinner == move.to_square:
        present, past = f"{san} deja {victim} {state}", f"{san} dejaba {victim} {state}"
    else:
        present = f"{san} ataca {to_name(victim)}, {state}"
        past = f"{san} atacaba {to_name(victim)}, {state}"
    arrows: list[tuple[chess.Square, chess.Square, ArrowRole]] = [(pin.pinner, pin.behind, "pin")]
    if pin.pinner != move.to_square:
        arrows.append((move.to_square, key.square, "attack"))
    return Tactic(
        "pin",
        ply,
        *_LEADS["pin" if pin.pinner == move.to_square else "old_pin"],
        present,
        past,
        tuple(arrows),
        ((pin.pinner, "attacker"), (pin.pinned, "pinned"), (pin.behind, "target")),
    )


def pin_at(board: chess.Board, square: chess.Square) -> Pin | None:
    """The piece on `square` shields a more valuable one from an enemy bishop, rook or queen."""
    piece = board.piece_at(square)
    if piece is None or piece.piece_type == chess.KING:
        return None
    lifted = board.copy(stack=False)
    lifted.remove_piece_at(square)
    for pinner in board.attackers(not piece.color, square):
        if board.piece_type_at(pinner) not in _SLIDERS:
            continue
        if pinner in board.attacks(square) and piece.piece_type != chess.PAWN:
            continue  # it can simply take the pinning piece
        for behind in lifted.attacks(pinner) & board.occupied_co[piece.color]:
            if square not in chess.SquareSet.between(pinner, behind):
                continue
            worth = value_at(board, behind)
            if worth > VALUES[piece.piece_type] and worth > value_at(board, pinner):
                return Pin(pinner, square, behind)
    return None


def _defender(line: Line, ply: int, key: Capture) -> Tactic | None:
    before, move = line.board(ply), line.moves[ply]
    taken = next((e for e in line.events if e.ply == ply and not e.promotion), None)
    if taken is None or taken.square not in before.attackers(not key.by, key.square):
        return None
    if line.board(key.ply).is_attacked_by(not key.by, key.square):
        return None  # still defended by something else
    defender, victim = name_at(before, taken.square), name_at(before, key.square)
    san = line.san(ply)
    return Tactic(
        "defender",
        ply,
        *_LEADS["defender"],
        f"{san} quita {defender}, que defendía {victim}",
        f"{san} quitaba {defender}, que defendía {victim}",
        ((move.from_square, move.to_square, "defender"),),
        ((taken.square, "defender"), (key.square, "target")),
    )


def _trapped(line: Line, ply: int, key: Capture) -> Tactic | None:
    played, move = line.board(ply + 1), line.moves[ply]
    if key.piece == chess.PAWN or played.is_check():
        return None
    attackers = played.attackers(key.by, key.square)
    if move.to_square not in attackers or line.moves[key.ply].from_square not in attackers:
        return None
    if not is_trapped(played, key.square):
        return None
    victim = name_at(played, key.square)
    san = line.san(ply)
    return Tactic(
        "trapped",
        ply,
        *_LEADS["trapped"],
        f"{san} ataca {to_name(victim)}, que no tiene ninguna casilla segura",
        f"{san} atacaba {to_name(victim)}, que no tenía ninguna casilla segura",
        ((move.to_square, key.square, "trapped"),),
        ((move.to_square, "attacker"), (key.square, "target")),
    )


def is_trapped(board: chess.Board, square: chess.Square) -> bool:
    """The side to move is losing that piece where it stands and wherever it goes."""
    if exchange(after(board, chess.Move.null()), square) <= 0:
        return False
    for move in board.generate_legal_moves(from_mask=chess.BB_SQUARES[square]):
        if exchange(after(board, move), move.to_square) <= value_at(board, move.to_square):
            return False
    return True


def pinned_defender(board: chess.Board, capture: chess.Move) -> Pin | None:
    """A capture that cannot be answered only because the defenders are pinned."""
    played = after(board, capture)
    square = capture.to_square
    defenders = played.attackers(played.turn, square)
    if not defenders or any(played.generate_legal_captures(to_mask=chess.BB_SQUARES[square])):
        return None
    if played.is_check():
        return None
    pins = [pin for d in defenders if (pin := pin_at(played, d)) is not None]
    return pins[0] if len(pins) == len(defenders) else None
