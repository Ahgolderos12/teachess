"""Reasons for a bad move when no material is at stake.

Each detector compares three positions: the one before the move, the one where the engine's
refutation settles and the one where its best line settles. Something is only blamed when it
shows up in the refutation and in neither of the other two. Small defects (a weak pawn, a
wasted move) are not offered as the reason of a big mistake: see `max_loss`.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

import chess

from teachess.engine.lines import (
    LINE_PLIES,
    NAMES,
    VALUES,
    ArrowRole,
    Line,
    Marks,
    SquareRole,
    after,
    agree,
    captured_piece,
    exchange,
    material,
    name_at,
    to_name,
    value_at,
)
from teachess.engine.tactics import pin_at

PositionalReason = Literal[
    "king_exposed",
    "king_shield",
    "should_castle",
    "wrong_recapture",
    "allows_pin",
    "allows_seventh",
    "allows_passed_pawn",
    "allows_outpost",
    "loses_tempo",
    "missed_tempo",
    "bad_trade",
    "weak_pawns",
    "slow_development",
]

COMPARE_PLIES = 8  # both lines are compared within their first four moves
OPENING_MOVES = 12
LOST = 25.0  # win probability below which an endgame is called lost
BEHIND = 2  # pawns: from here on, trading pieces helps the side that is ahead
ANY_LOSS = 101.0

ArrowTuple = tuple[chess.Square, chess.Square, ArrowRole]


@dataclass(frozen=True)
class Finding:
    reason: PositionalReason
    text: str
    marks: Marks


@dataclass(frozen=True)
class Context:
    board: chess.Board  # before the move
    move: chess.Move
    refutation: Line
    best: Line
    win_after: float = 50.0  # the mover's win probability after the move

    @property
    def mover(self) -> chess.Color:
        return self.board.turn

    @property
    def refuted(self) -> chess.Board:
        """Where the refutation settles."""
        return self.refutation.board(self._settled)

    @property
    def _settled(self) -> int:
        return self.refutation.quiet_end(COMPARE_PLIES)

    @property
    def improved(self) -> chess.Board:
        """Where the best line settles."""
        return self.best.board(self.best.quiet_end(COMPARE_PLIES))

    def mark_reply(
        self, *squares: tuple[chess.Square, SquareRole], arrows: tuple[ArrowTuple, ...] = ()
    ) -> Marks:
        """Marks on the position after the move, with an arrow for the opponent's reply."""
        reply = self.refutation.moves[0]
        shown: tuple[ArrowTuple, ...] = ((reply.from_square, reply.to_square, "reply"), *arrows)
        return Marks("after", self.refutation.start.fen(), shown, squares)

    def mark_best(self, *squares: tuple[chess.Square, SquareRole]) -> Marks:
        best = self.best.moves[0]
        arrow: ArrowTuple = (best.from_square, best.to_square, "best")
        return Marks("before", self.board.fen(), (arrow,), squares)

    def mark_refuted(self, *squares: tuple[chess.Square, SquareRole]) -> Marks:
        position: Literal["line", "after"] = (
            "line" if self.refuted is not self.refutation.start else "after"
        )
        path = self.refutation.path(self._settled)
        return Marks(position, self.refuted.fen(), (), squares, path)


def find_reason(context: Context, loss: float) -> Finding | None:
    """First reason, from the most to the least serious, that the lines prove."""
    if not context.refutation.moves or not context.best.moves:
        return None
    for detector, max_loss in _DETECTORS:
        if loss < max_loss and (finding := detector(context)) is not None:
            return finding
    return None


# --- king --------------------------------------------------------------------------------


def _king_exposed(c: Context) -> Finding | None:
    """Checks against a king that cannot castle any more, or several of them in a row."""
    checks = _checks(c.refutation)
    king = c.refutation.start.king(c.mover)
    assert king is not None
    marks = c.mark_reply((king, "king"))
    if _king_walks(c.refutation, c.mover) and not _king_walks(c.best, c.mover):
        if checks:
            text = "Deja al rey sin poder enrocar y expuesto a jaques."
            return Finding("king_exposed", text, marks)
        if _queens_on(c.refuted):
            text = "Obliga al rey a moverse y pierde el derecho a enrocar."
            return Finding("king_exposed", text, marks)
    forfeits = (
        c.board.piece_type_at(c.move.from_square) == chess.KING
        and not c.board.is_castling(c.move)
        and c.board.has_castling_rights(c.mover)
    )
    if forfeits and _queens_on(c.refuted) and not _king_walks(c.best, c.mover):
        text = "Mueve el rey y pierde el derecho a enrocar."
        return Finding("king_exposed", text, marks)
    rival_queen = c.refutation.start.pieces(chess.QUEEN, not c.mover)
    if rival_queen and checks >= 2 and checks > _checks(c.best, first=1):
        text = f"Deja al rey expuesto: tras {c.refutation.san(0)} recibe {checks} jaques."
        if c.refutation.board(1).is_check():
            text = f"Deja al rey expuesto a {checks} jaques, empezando por {c.refutation.san(0)}."
        return Finding("king_exposed", text, marks)
    return None


def _king_shield(c: Context) -> Finding | None:
    """The pawns in front of a castled king go missing, or the player pushes one of them."""
    king = c.board.king(c.mover)
    assert king is not None
    shield = _shield(c.board, c.mover)
    if not shield or not c.refuted.pieces(chess.QUEEN, not c.mover):
        return None
    for ply in (0, 2):
        taken = next((e for e in c.refutation.events if e.ply == ply), None)
        if taken and taken.piece == chess.PAWN and taken.square in shield:
            if any(e.square == taken.square and e.by != c.mover for e in c.best.events):
                return None  # it falls anyway
            san = c.refutation.san(ply)
            text = f"Permite {san}, que se lleva un peón que protegía al rey."
            return Finding(
                "king_shield", text, c.mark_reply((taken.square, "target"), (king, "king"))
            )
    pushed = c.move.from_square in shield and not c.board.is_capture(c.move)
    if pushed and c.best.moves[0].from_square not in shield:
        origin = chess.square_name(c.move.from_square)
        text = f"Adelanta el peón de {origin}, que protegía al rey, y debilita su enroque."
        return Finding(
            "king_shield", text, c.mark_reply((c.move.to_square, "weak_pawn"), (king, "king"))
        )
    return None


def _should_castle(c: Context) -> Finding | None:
    if not c.board.is_castling(c.best.moves[0]):
        return None
    text = f"Era el momento de enrocar ({c.best.san(0)})."
    return Finding("should_castle", text, c.mark_best())


def _checks(line: Line, first: int = 0) -> int:
    """Checks given by the opponent, whose first move in the line is number `first`."""
    return sum(line.board(p + 1).is_check() for p in range(first, len(line.moves), 2))


def _king_walks(line: Line, color: chess.Color) -> bool:
    """That side moves its king in the line, without castling, while it still could castle."""
    for ply, move in enumerate(line.moves):
        board = line.board(ply)
        if board.turn != color or board.piece_type_at(move.from_square) != chess.KING:
            continue
        return not board.is_castling(move) and board.has_castling_rights(color)
    return False


def _shield(board: chess.Board, color: chess.Color) -> chess.SquareSet:
    """Own pawns one or two squares ahead of a king that sits on a castled square."""
    king = board.king(color)
    if king is None or chess.square_file(king) in (3, 4):
        return chess.SquareSet()
    if chess.square_rank(king) != (0 if color == chess.WHITE else 7):
        return chess.SquareSet()
    step = 1 if color == chess.WHITE else -1
    files = range(max(0, chess.square_file(king) - 1), min(7, chess.square_file(king) + 1) + 1)
    ahead = chess.SquareSet(
        chess.square(f, chess.square_rank(king) + step * n) for f in files for n in (1, 2)
    )
    return ahead & board.pieces(chess.PAWN, color)


def _queens_on(board: chess.Board) -> bool:
    return all(board.pieces(chess.QUEEN, color) for color in chess.COLORS)


# --- pieces ------------------------------------------------------------------------------


def _wrong_recapture(c: Context) -> Finding | None:
    """Both moves capture on the same square, with different pieces."""
    best = c.best.moves[0]
    if captured_piece(c.board, c.move) is None or best.to_square != c.move.to_square:
        return None
    if best.from_square == c.move.from_square:
        return None
    piece = c.board.piece_type_at(best.from_square)
    assert piece is not None
    text = f"Había que capturar con {NAMES[piece]} ({c.best.san(0)}), no con {_moved_name(c)}."
    return Finding("wrong_recapture", text, c.mark_best((c.move.to_square, "target")))


def _moved_name(c: Context) -> str:
    piece = c.board.piece_type_at(c.move.from_square)
    assert piece is not None
    same = piece == c.board.piece_type_at(c.best.moves[0].from_square)
    return f"{NAMES[piece]} de {chess.square_name(c.move.from_square)}" if same else NAMES[piece]


def _allows_pin(c: Context) -> Finding | None:
    """The reply pins a piece, and it is still pinned when the line settles."""
    reply, start = c.refutation.moves[0], c.refutation.start
    played = c.refutation.board(1)
    for square in played.attacks(reply.to_square) & played.occupied_co[c.mover]:
        piece = played.piece_type_at(square)
        if piece in (None, chess.PAWN, chess.KING):
            continue
        pin = pin_at(played, square)
        if pin is None or pin.pinner != reply.to_square or pin_at(start, square) is not None:
            continue
        lasting = pin_at(c.refuted, square)
        if lasting is None or lasting.pinner != pin.pinner or pin_at(c.improved, square):
            continue
        assert piece is not None
        victim = name_at(played, square)
        state = f"{agree(piece, 'clavado')} contra {name_at(played, pin.behind)}"
        text = f"Permite una clavada: {c.refutation.san(0)} deja {victim} {state}."
        marks = Marks(
            "line",
            played.fen(),
            ((pin.pinner, pin.behind, "pin"),),
            ((pin.pinner, "attacker"), (square, "pinned"), (pin.behind, "target")),
            c.refutation.path(1),
        )
        return Finding("allows_pin", text, marks)
    return None


def _allows_seventh(c: Context) -> Finding | None:
    """A rook settles on the player's second rank."""
    rank = 1 if c.mover == chess.WHITE else 6
    reply = c.refutation.moves[0]
    if c.refutation.start.piece_type_at(reply.from_square) != chess.ROOK:
        return None
    if chess.square_rank(reply.to_square) != rank or chess.square_rank(reply.from_square) == rank:
        return None
    rooks = c.refuted.pieces(chess.ROOK, not c.mover) & chess.BB_RANKS[rank]
    if not rooks or c.improved.pieces(chess.ROOK, not c.mover) & chess.BB_RANKS[rank]:
        return None
    targets = (
        c.refutation.board(1).attacks(reply.to_square) & c.refutation.board(1).occupied_co[c.mover]
    )
    if not targets:
        return None
    row = "séptima" if rank == 6 else "segunda"
    text = f"Permite que la torre rival entre en la {row} fila ({c.refutation.san(0)})."
    return Finding("allows_seventh", text, c.mark_reply(*((s, "target") for s in targets)))


def _allows_outpost(c: Context) -> Finding | None:
    """A knight settles on a square no pawn can ever chase it from."""
    settled = _outposts(c.refuted, not c.mover)
    new = settled - _outposts(c.board, not c.mover) - _outposts(c.improved, not c.mover)
    arrived = {m.to_square for m in c.refutation.moves[:COMPARE_PLIES:2]}
    for square in new & arrived:
        name = chess.square_name(square)
        text = (
            f"Permite que un caballo rival se instale en {name}, donde ningún peón puede echarlo."
        )
        return Finding("allows_outpost", text, c.mark_refuted((square, "outpost")))
    return None


def _outposts(board: chess.Board, color: chess.Color) -> set[chess.Square]:
    found = set()
    for square in board.pieces(chess.KNIGHT, color):
        if not 3 <= _advance(square, color) <= 5:
            continue
        supported = board.attackers(color, square) & board.pieces(chess.PAWN, color)
        chasers = board.pieces(chess.PAWN, not color) & _neighbour_files(square)
        can_chase = any(_advance(p, color) > _advance(square, color) for p in chasers)
        if supported and not can_chase:
            found.add(square)
    return found


def _loses_tempo(c: Context) -> Finding | None:
    """The reply attacks the piece just moved, which has to move again."""
    if len(c.refutation.moves) < 2 or c.board.is_capture(c.move):
        return None
    reply, answer = c.refutation.moves[0], c.refutation.moves[1]
    piece = c.board.piece_type_at(c.move.from_square)
    if piece in (None, chess.PAWN, chess.KING) or answer.from_square != c.move.to_square:
        return None
    played = c.refutation.board(1)
    if played.is_capture(answer) or c.refutation.start.is_capture(reply):
        return None  # an exchange, not a chase
    if not _threatens(played, reply.to_square, c.move.to_square):
        return None
    if c.refutation.start.is_attacked_by(not c.mover, c.move.to_square) and exchange(
        c.refutation.start, c.move.to_square
    ):
        return None
    name = to_name(name_at(played, c.move.to_square))
    text = f"Pierde tiempo: {c.refutation.san(0)} ataca {name}, que tiene que volver a moverse."
    marks = c.mark_reply(
        (c.move.to_square, "target"), arrows=((reply.to_square, c.move.to_square, "attack"),)
    )
    return Finding("loses_tempo", text, marks)


def _missed_tempo(c: Context) -> Finding | None:
    """The best move attacks a piece that has to run away."""
    if len(c.best.moves) < 2 or c.board.is_capture(c.best.moves[0]):
        return None
    best, answer = c.best.moves[0], c.best.moves[1]
    played = c.best.board(1)
    target = answer.from_square
    if played.piece_type_at(target) in (chess.PAWN, chess.KING) or played.is_check():
        return None
    if played.is_capture(answer) or not _threatens(played, best.to_square, target):
        return None
    if not c.board.is_check() and exchange(c.board, target):
        return None  # it was already under attack
    name = to_name(name_at(played, target))
    text = f"{c.best.san(0)} ganaba tiempo: atacaba {name}, que tenía que moverse."
    return Finding("missed_tempo", text, c.mark_best((target, "target")))


def _threatens(board: chess.Board, attacker: chess.Square, target: chess.Square) -> bool:
    """The piece on `attacker` could take the one on `target` with profit if it stayed."""
    if board.is_check() or target not in board.attacks(attacker):
        return False
    waiting = after(board, chess.Move.null())
    capture = chess.Move(attacker, target)
    if not waiting.is_legal(capture):
        return False
    lost = exchange(after(waiting, capture), target)
    return value_at(board, target) - lost > 0


def _slow_development(c: Context) -> Finding | None:
    """In the opening: a pawn or an already developed piece when the best brings out a new one."""
    if c.board.fullmove_number > OPENING_MOVES or c.board.is_capture(c.move):
        return None
    if c.board.is_check() or c.refutation.start.is_check():
        return None
    piece = c.board.piece_type_at(c.move.from_square)
    home = _undeveloped(c.board, c.mover)
    best = c.best.moves[0]
    if piece in (None, chess.KING) or c.move.from_square in home or len(home) < 2:
        return None
    if best.from_square not in home or c.board.is_capture(best):
        return None
    if exchange(after(c.board, chess.Move.null()), c.move.from_square):
        return None  # it was attacked: moving it was not a whim
    if piece == chess.PAWN:
        if c.move.to_square in chess.SquareSet(chess.BB_CENTER):
            return None
        square = chess.square_name(c.move.from_square)
        text = f"Gasta una jugada en el peón de {square}: {c.best.san(0)} desarrollaba una pieza."
        return Finding("slow_development", text, c.mark_best((c.move.from_square, "target")))
    at_home = {chess.QUEEN: chess.D1, chess.ROOK: chess.A1}
    assert piece is not None
    first = at_home.get(piece)
    if first is not None and _relative(c.move.from_square, c.mover) in (first, chess.H1):
        text = f"Saca {NAMES[piece]} antes de tiempo: {c.best.san(0)} desarrollaba otra pieza."
    else:
        text = f"Mueve otra vez {NAMES[piece]}: {c.best.san(0)} desarrollaba una pieza nueva."
    return Finding("slow_development", text, c.mark_best((c.move.from_square, "target")))


def _undeveloped(board: chess.Board, color: chess.Color) -> chess.SquareSet:
    """Knights and bishops still on their starting squares."""
    rank = chess.BB_RANK_1 if color == chess.WHITE else chess.BB_RANK_8
    knights = board.pieces(chess.KNIGHT, color) & (chess.BB_FILE_B | chess.BB_FILE_G)
    bishops = board.pieces(chess.BISHOP, color) & (chess.BB_FILE_C | chess.BB_FILE_F)
    return (knights | bishops) & rank


def _lost_pawn_ending(c: Context) -> Finding | None:
    """The reply starts the trade of the last pieces, and the pawn ending is lost."""
    start = c.refutation.start
    if c.win_after > LOST or _pieces(c.refuted) or not _pieces(start) or not _pieces(c.improved):
        return None
    if not start.is_capture(c.refutation.moves[0]):
        return None
    text = f"Permite {c.refutation.san(0)}, que cambia las últimas piezas: el final de peones "
    text += "está perdido."
    return Finding("bad_trade", text, c.mark_reply((c.refutation.moves[0].to_square, "target")))


def _pieces(board: chess.Board) -> int:
    return chess.popcount(board.occupied & ~board.pawns & ~board.kings)


def _loses_bishop_pair(c: Context) -> Finding | None:
    """The opponent gets to trade a knight for one of the two bishops."""
    bishops = [len(b.pieces(chess.BISHOP, c.mover)) for b in (c.board, c.refuted, c.improved)]
    if bishops[0] < 2 or bishops[1] >= 2 or bishops[2] < 2:
        return None
    for event in c.refutation.events:
        if event.by == c.mover or event.piece != chess.BISHOP or event.ply > 2:
            continue
        taker = c.refutation.board(event.ply).piece_type_at(
            c.refutation.moves[event.ply].from_square
        )
        back = any(e.ply == event.ply + 1 and e.square == event.square for e in c.refutation.events)
        if taker == chess.KNIGHT and back:
            square = chess.square_name(event.square)
            text = f"Permite que un caballo rival se cambie por el alfil de {square}, "
            text += "y se pierde la pareja de alfiles."
            return Finding("bad_trade", text, c.mark_reply())
    return None


def _bad_trade(c: Context) -> Finding | None:
    """Trading when behind in material, or giving the bishop pair away."""
    captured = captured_piece(c.board, c.move)
    if captured in (None, chess.PAWN) or not c.refutation.moves:
        return None
    assert captured is not None
    reply = c.refutation.moves[0]
    own = c.board.piece_type_at(c.move.from_square)
    assert own is not None
    if reply.to_square != c.move.to_square or VALUES[own] != VALUES[captured]:
        return None
    if any(e.ply < 3 and e.piece == own for e in c.best.events):
        return None  # the best line trades it too
    marks = c.mark_reply((c.move.to_square, "target"))
    if material(c.board, not c.mover) - material(c.board, c.mover) >= BEHIND:
        traded = f"{NAMES[own]} por {NAMES[captured]}" if own != captured else _PLURAL[own]
        text = f"Cambia {traded} yendo por detrás en material, y eso ayuda a quien va ganando."
        return Finding("bad_trade", text, marks)
    pair = [len(c.board.pieces(chess.BISHOP, color)) >= 2 for color in chess.COLORS]
    if own == chess.BISHOP and captured == chess.KNIGHT and all(pair):
        text = "Cambia el alfil por el caballo y le deja al rival la pareja de alfiles."
        return Finding("bad_trade", text, marks)
    return None


_PLURAL = {
    chess.KNIGHT: "los caballos",
    chess.BISHOP: "los alfiles",
    chess.ROOK: "las torres",
    chess.QUEEN: "las damas",
}


# --- pawns -------------------------------------------------------------------------------


def _allows_passed_pawn(c: Context) -> Finding | None:
    """The opponent gets a passed pawn past the middle of the board."""
    rival = not c.mover
    known = {chess.square_file(s) for b in (c.board, c.improved) for s in passed_pawns(b, rival)}
    for square in passed_pawns(c.refuted, rival):
        if not _lasts(c, square):
            continue
        if chess.square_file(square) in known or _advance(square, rival) < 4:
            continue
        text = f"Permite al rival un peón pasado y avanzado en {chess.square_name(square)}."
        return Finding("allows_passed_pawn", text, c.mark_refuted((square, "passed_pawn")))
    return None


def _weak_pawns(c: Context) -> Finding | None:
    """Doubled, isolated or backward pawns the other two positions do not have."""
    for find, describe in _WEAKNESSES:
        known = {chess.square_file(s) for b in (c.board, c.improved) for s in find(b, c.mover)}
        lasting = set(find(c.refutation.board(c.refutation.quiet_end(LINE_PLIES)), c.mover))
        new = [
            s
            for s in find(c.refuted, c.mover)
            if chess.square_file(s) not in known and s in lasting
        ]
        if new:
            file = chess.FILE_NAMES[chess.square_file(new[0])]
            text = describe.format(file=file, square=chess.square_name(new[0]))
            squares = [s for s in new if chess.square_file(s) == chess.square_file(new[0])]
            return Finding("weak_pawns", text, c.mark_refuted(*((s, "weak_pawn") for s in squares)))
    return None


def _lasts(c: Context, square: chess.Square) -> bool:
    """Nothing captures on that square in the rest of the refutation."""
    start = c.refutation.quiet_end(COMPARE_PLIES)
    return all(e.square != square for e in c.refutation.events if e.ply >= start)


def passed_pawns(board: chess.Board, color: chess.Color) -> list[chess.Square]:
    """Pawns with no enemy pawn ahead on their file or the ones next to it."""
    enemies = board.pieces(chess.PAWN, not color)
    return [
        square
        for square in board.pieces(chess.PAWN, color)
        if not any(
            _advance(e, color) > _advance(square, color)
            for e in enemies & (_neighbour_files(square) | _file(square))
        )
    ]


def doubled_pawns(board: chess.Board, color: chess.Color) -> list[chess.Square]:
    pawns = board.pieces(chess.PAWN, color)
    return [s for s in pawns if len(pawns & _file(s)) > 1]


def isolated_pawns(board: chess.Board, color: chess.Color) -> list[chess.Square]:
    pawns = board.pieces(chess.PAWN, color)
    return [s for s in pawns if not pawns & _neighbour_files(s)]


def backward_pawns(board: chess.Board, color: chess.Color) -> list[chess.Square]:
    """Behind its neighbours, on a file open to the enemy, and unable to advance safely."""
    pawns, enemies = board.pieces(chess.PAWN, color), board.pieces(chess.PAWN, not color)
    found = []
    for square in pawns:
        neighbours = pawns & _neighbour_files(square)
        if not neighbours or enemies & _file(square):
            continue
        if any(_advance(n, color) <= _advance(square, color) for n in neighbours):
            continue
        ahead = square + (8 if color == chess.WHITE else -8)
        if board.attackers(not color, ahead) & enemies:
            found.append(square)
    return found


_WEAKNESSES: tuple[tuple[Callable[[chess.Board, chess.Color], list[chess.Square]], str], ...] = (
    (doubled_pawns, "No pierde material, pero deja peones doblados en la columna {file}."),
    (isolated_pawns, "No pierde material, pero deja un peón aislado en {square}."),
    (backward_pawns, "No pierde material, pero deja un peón retrasado en {square}."),
)


def _advance(square: chess.Square, color: chess.Color) -> int:
    """Ranks from that side's own back rank (0-7)."""
    rank = chess.square_rank(square)
    return rank if color == chess.WHITE else 7 - rank


def _relative(square: chess.Square, color: chess.Color) -> chess.Square:
    return square if color == chess.WHITE else chess.square_mirror(square)


def _file(square: chess.Square) -> chess.SquareSet:
    return chess.SquareSet(chess.BB_FILES[chess.square_file(square)])


def _neighbour_files(square: chess.Square) -> chess.SquareSet:
    file = chess.square_file(square)
    return chess.SquareSet(
        (chess.BB_FILES[file - 1] if file > 0 else 0)
        | (chess.BB_FILES[file + 1] if file < 7 else 0)
    )


# Win probability lost from which a minor defect cannot be the whole story.
SERIOUS_LOSS = 20.0
BIG_LOSS = 30.0

# In order: the first one the lines prove is told. `max_loss` keeps minor defects from being
# presented as the cause of a mistake they are too small for.
_DETECTORS: tuple[tuple[Callable[[Context], Finding | None], float], ...] = (
    (_king_exposed, ANY_LOSS),
    (_king_shield, ANY_LOSS),
    (_allows_seventh, ANY_LOSS),
    (_allows_passed_pawn, ANY_LOSS),
    (_should_castle, ANY_LOSS),
    (_lost_pawn_ending, ANY_LOSS),
    (_wrong_recapture, ANY_LOSS),
    (_allows_pin, BIG_LOSS),
    (_loses_tempo, BIG_LOSS),
    (_missed_tempo, SERIOUS_LOSS),
    (_allows_outpost, BIG_LOSS),
    (_bad_trade, BIG_LOSS),
    (_loses_bishop_pair, BIG_LOSS),
    (_slow_development, SERIOUS_LOSS),
    (_weak_pawns, SERIOUS_LOSS),
)
