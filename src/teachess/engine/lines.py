"""Following an engine line on the board: who captures what, and the material balance.

Shared by the explanations (`explain.py`, `tactics.py`, `positional.py`). No engine calls.
"""

from dataclasses import dataclass, field
from typing import Any, Literal

import chess

LINE_PLIES = 11  # how far a line is followed looking for the point
SHOWN_PLIES = 5  # explanations show short lines

VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 100,
}
NAMES = {
    chess.PAWN: "el peón",
    chess.KNIGHT: "el caballo",
    chess.BISHOP: "el alfil",
    chess.ROOK: "la torre",
    chess.QUEEN: "la dama",
    chess.KING: "el rey",
}
FEMININE = {chess.ROOK, chess.QUEEN}

# The move answered or missed, or the tactic an arrow shows: each has its colour and icon.
ArrowRole = Literal[
    "reply",
    "best",
    "mate",
    "fork",
    "attack",
    "discovered",
    "pin",
    "skewer",
    "trapped",
    "defender",
]
SquareRole = Literal[
    "attacker", "target", "pinned", "defender", "king", "weak_pawn", "passed_pawn", "outpost"
]


@dataclass(frozen=True)
class Marks:
    """What to draw on a board to show an explanation.

    `position` says which board `fen` is: the one before the move, the one after it, or one
    reached later in the explanation's line. In that case `path` has the moves that lead there.
    """

    position: Literal["before", "after", "line"]
    fen: str
    arrows: tuple[tuple[chess.Square, chess.Square, ArrowRole], ...] = ()
    squares: tuple[tuple[chess.Square, SquareRole], ...] = ()
    path: str = ""  # "14... Nd4 15. Qd1"

    def to_dict(self) -> dict[str, Any]:
        name = chess.square_name
        return {
            "position": self.position,
            "fen": self.fen,
            "path": self.path,
            "arrows": [{"from": name(a), "to": name(b), "role": r} for a, b, r in self.arrows],
            "squares": [{"square": name(s), "role": r} for s, r in self.squares],
        }


@dataclass(frozen=True)
class Capture:
    ply: int  # index in the line
    by: chess.Color
    piece: chess.PieceType  # captured
    origin: chess.Square  # where the captured piece stood when the line began
    square: chess.Square  # where it was captured
    capturer: chess.Square  # where the capturing piece stood when the line began
    promotion: bool = False

    @property
    def value(self) -> int:
        """Material that changes hands."""
        return VALUES[self.piece] - (VALUES[chess.PAWN] if self.promotion else 0)


@dataclass(frozen=True)
class Line:
    start: chess.Board
    moves: tuple[chess.Move, ...]
    events: tuple[Capture, ...]
    net: int  # material won by the side moving first, once the exchanges are over
    reached: int  # ply at which that balance is reached for good
    settled: tuple[int, ...]  # plies played after which no exchange is under way
    _boards: list[chess.Board] = field(default_factory=list, repr=False, compare=False)

    def board(self, plies: int) -> chess.Board:
        """Position after playing that many moves of the line. Not to be modified."""
        if not self._boards:
            self._boards.append(self.start)
        while len(self._boards) <= plies:
            self._boards.append(after(self._boards[-1], self.moves[len(self._boards) - 1]))
        return self._boards[plies]

    def san(self, ply: int) -> str:
        return self.board(ply).san(self.moves[ply])

    def shown(self) -> str:
        return self.path(min(SHOWN_PLIES, len(self.moves)))

    def path(self, plies: int) -> str:
        """The first moves of the line, numbered."""
        return self.start.variation_san(self.moves[:plies]) if plies else ""

    def quiet_end(self, max_plies: int) -> int:
        """Last point within the first `max_plies` where the next move captures nothing."""
        busy = {event.ply for event in self.events}
        last = len(self.moves)
        ends = [p for p in self.settled if p <= max_plies and (p not in busy or p == last)]
        return max(ends, default=0)


def follow(start: chess.Board, pv: tuple[str, ...]) -> Line:
    """Play a line and work out the material balance where its exchanges end."""
    board = start.copy(stack=False)
    first = board.turn
    origins = {square: square for square in chess.SQUARES}
    moves: list[chess.Move] = []
    events: list[Capture] = []
    balance = [0]  # after each ply, for the side moving first
    quiet = [True]
    for ply, uci in enumerate(pv):
        try:
            move = chess.Move.from_uci(uci)
        except ValueError:
            break
        if not board.is_legal(move):
            break
        side = board.turn
        gained = 0
        captured = captured_piece(board, move)
        if captured is not None:
            square = move.to_square
            if board.is_en_passant(move):
                square = chess.square(
                    chess.square_file(square), chess.square_rank(move.from_square)
                )
            events.append(
                Capture(ply, side, captured, origins[square], square, origins[move.from_square])
            )
            gained += VALUES[captured]
        if move.promotion:
            promoted = Capture(
                ply,
                side,
                move.promotion,
                move.from_square,
                move.to_square,
                origins[move.from_square],
                promotion=True,
            )
            events.append(promoted)
            gained += promoted.value
        origins[move.to_square] = origins[move.from_square]
        board.push(move)
        moves.append(move)
        balance.append(balance[-1] + (gained if side == first else -gained))
        quiet.append(not gained)
    # An exchange is over when the next move of the line neither captures nor promotes. The
    # end of the line only counts if it is quiet too: a capture there may have a recapture.
    settled = [i for i in range(len(moves) + 1) if (i < len(moves) and quiet[i + 1]) or quiet[i]]
    # A gain whose taker falls right after the cut only counts if the whole line keeps something.
    given_back = _taken_back(events, first)
    final = balance[settled[-1]]
    moves = moves[:LINE_PLIES]
    events = [event for event in events if event.ply < LINE_PLIES]
    settled = [i for i in settled if i <= LINE_PLIES]
    end = settled[-1]
    net = balance[end]
    reached = end
    while reached > 0 and balance[reached - 1] == net:
        reached -= 1
    if given_back and final < VALUES[chess.PAWN]:
        net = min(net, final)
    return Line(
        start.copy(stack=False),
        tuple(moves),
        tuple(events),
        net,
        max(0, reached - 1),
        tuple(settled),
    )


def _taken_back(events: list[Capture], first: chess.Color) -> bool:
    """Past the followed line, a piece that had won something is captured where it took it."""
    won = {(e.capturer, e.square) for e in events if e.by == first and e.ply < LINE_PLIES}
    later = [e for e in events if e.ply >= LINE_PLIES and e.by != first]
    return any((e.origin, e.square) in won for e in later)


# --- board helpers -----------------------------------------------------------------------


def after(board: chess.Board, move: chess.Move) -> chess.Board:
    result = board.copy(stack=False)
    result.push(move)
    return result


def captured_piece(board: chess.Board, move: chess.Move) -> chess.PieceType | None:
    if board.is_en_passant(move):
        return chess.PAWN
    return board.piece_type_at(move.to_square) if board.is_capture(move) else None


def value_at(board: chess.Board, square: chess.Square) -> int:
    piece = board.piece_type_at(square)
    return VALUES[piece] if piece else 0


def exchange(board: chess.Board, square: chess.Square) -> int:
    """Material the side to move wins by capturing on a square, if both sides trade well there."""
    target = value_at(board, square)
    moves = list(board.generate_legal_captures(to_mask=chess.BB_SQUARES[square]))
    if not target or not moves:
        return 0
    move = min(moves, key=lambda m: value_at(board, m.from_square))
    return max(0, target - exchange(after(board, move), square))


def material(board: chess.Board, color: chess.Color) -> int:
    return sum(
        len(board.pieces(piece, color)) * value
        for piece, value in VALUES.items()
        if piece != chess.KING
    )


# --- wording -----------------------------------------------------------------------------


def name_at(board: chess.Board, square: chess.Square) -> str:
    """«el caballo de f3» ("el rey" alone needs no square)."""
    piece = board.piece_type_at(square)
    assert piece is not None
    return piece_name(piece, square)


def piece_name(piece: chess.PieceType, square: chess.Square) -> str:
    if piece == chess.KING:
        return NAMES[piece]
    return f"{NAMES[piece]} de {chess.square_name(square)}"


def to_name(name: str) -> str:
    """«al caballo de f3», «a la torre de a1»."""
    return f"al {name[3:]}" if name.startswith("el ") else f"a {name}"


def join(parts: list[str]) -> str:
    return parts[0] if len(parts) == 1 else f"{', '.join(parts[:-1])} y {parts[-1]}"


def agree(piece: chess.PieceType, masculine: str) -> str:
    """«clavado» or «clavada»."""
    return masculine[:-1] + "a" if piece in FEMININE else masculine
