"""Why a move fails, in one Spanish sentence, read off the engine's own lines.

Every claim is checked on the board along Stockfish's refutation (or its best line): who
captures what, whether a piece was defended, which pieces a move attacks. When no concrete
reason shows up the text says so instead of making one up. Nothing here calls the engine.

`lines.py` follows a line, `tactics.py` finds the motive behind a capture and `positional.py`
the reasons that involve no material. `Explanation.marks` says what to draw on the board.
"""

from dataclasses import dataclass, replace
from typing import Any, Literal

import chess

from teachess.engine.created import CreatedMotif, created_tactic, tactics_to_draw
from teachess.engine.lines import (
    SHOWN_PLIES,
    VALUES,
    ArrowRole,
    Capture,
    Line,
    Marks,
    SquareRole,
    after,
    agree,
    captured_piece,
    follow,
    name_at,
    piece_name,
    value_at,
)
from teachess.engine.models import MoveAnalysis, PositionEval
from teachess.engine.positional import Context, PositionalReason, find_reason
from teachess.engine.scoring import INACCURACY_WIN, win_percent
from teachess.engine.tactics import Motif, Tactic, find_tactic, pinned_defender

Reason = (
    Literal[
        "allows_mate",
        "missed_mate",
        "hangs_moved_piece",
        "ignores_threat",
        "leaves_piece",
        "allows_fork",
        "allows_discovered",
        "allows_skewer",
        "allows_pin",
        "allows_defender_removal",
        "allows_trap",
        "allows_promotion",
        "allows_draw",
        "missed_draw",
        "loses_material",
        "missed_material",
        "positional",
    ]
    | PositionalReason
)

# Reasons whose text or marks give the best move away.
_REVEALING: frozenset[Reason] = frozenset(
    {
        "missed_mate",
        "missed_draw",
        "missed_material",
        "should_castle",
        "wrong_recapture",
        "missed_tempo",
        "slow_development",
    }
)

_ALLOWED: dict[Motif, Reason] = {
    "fork": "allows_fork",
    "discovered": "allows_discovered",
    "skewer": "allows_skewer",
    "pin": "allows_pin",
    "defender": "allows_defender_removal",
    "trapped": "allows_trap",
}

# Mates and perpetual checks are only clear at the end of the line.
_WHOLE_LINE: frozenset[Reason] = frozenset(
    {"allows_mate", "missed_mate", "allows_draw", "missed_draw"}
)

# Told even when no material falls soon. Pins are weighed with the other positional reasons.
_ALLOWED_BLOW: dict[CreatedMotif, Reason] = {
    "fork": "allows_fork",
    "discovered": "allows_discovered",
    "skewer": "allows_skewer",
}

MIN_LOSS = 1  # pawns
HUMAN_MATE = 5  # longer forced mates are beyond what a person is expected to see

FALLBACK = "No pierde material a corto plazo, pero empeora la posición."
FALLBACK_LOST_ANYWAY = "Ya se perdía material de todas formas, pero así la posición queda peor."


@dataclass(frozen=True)
class Explanation:
    reason: Reason
    text: str
    line: str  # SAN line that proves it ("" if there is none)
    moves: int | None  # moves until the point is reached (1: straight away)
    marks: Marks | None = None  # what to draw on the board
    start: chess.Board | None = None  # board where the line below starts
    steps: tuple[chess.Move, ...] = ()  # moves to play on the board, up to the point

    @property
    def reveals_best(self) -> bool:
        """The explanation names the best move, so it would spoil an exercise."""
        return self.reason in _REVEALING

    def to_dict(self, *, marks: bool = True) -> dict[str, Any]:
        result: dict[str, Any] = {
            "reason": self.reason,
            "text": self.text,
            "line": self.line,
            "moves": self.moves,
            "reveals_best": self.reveals_best,
        }
        if marks:
            result["marks"] = self.marks.to_dict() if self.marks else None
            result["sequence"] = self._sequence()
        return result

    def _sequence(self) -> dict[str, Any] | None:
        """The line move by move, with every board, to follow it to the end."""
        if self.start is None or not self.steps:
            return None
        board = self.start.copy(stack=False)
        steps = []
        for move in self.steps:
            san = board.san(move)
            drawn = tactics_to_draw(board, move, good=True)
            board.push(move)
            created = drawn.to_dict() if drawn else None
            steps.append({"san": san, "uci": move.uci(), "fen": board.fen(), "created": created})
        return {"start_fen": self.start.fen(), "steps": steps}


def explain_analysis(move: MoveAnalysis) -> Explanation | None:
    return explain_move(
        chess.Board(move.fen_before),
        chess.Move.from_uci(move.uci),
        move.eval_before,
        move.eval_after,
        move.win_loss,
    )


def explain_move(
    board: chess.Board,
    move: chess.Move,
    before: PositionEval,
    after_eval: PositionEval,
    loss: float,
) -> Explanation | None:
    """Reason for a move that loses at least an inaccuracy; None for good moves."""
    if loss < INACCURACY_WIN:
        return None
    refutation = follow(after(board, move), after_eval.pv)
    best = follow(board, before.pv)
    explanation = _find_reason(board, move, before, after_eval, loss, refutation, best)
    line = best if explanation.reveals_best else refutation
    steps = line.moves[: _steps_to_point(explanation, line)]
    return replace(explanation, start=line.start, steps=steps)


def _steps_to_point(explanation: Explanation, line: Line) -> int:
    """Moves of the line needed to see everything the text says."""
    if explanation.reason in _WHOLE_LINE:
        return len(line.moves)
    # Up to the capture that settles the balance; without one, the short line of the text.
    plies = SHOWN_PLIES if explanation.moves is None else line.reached + 1
    marks = explanation.marks
    if marks is not None and marks.position == "line":
        boards = (p for p in range(len(line.moves) + 1) if line.board(p).fen() == marks.fen)
        plies = max(plies, next(boards, 0))
    return min(plies, len(line.moves))


def _find_reason(
    board: chess.Board,
    move: chess.Move,
    before: PositionEval,
    after_eval: PositionEval,
    loss: float,
    refutation: Line,
    best: Line,
) -> Explanation:
    mate = _mate_for(after_eval, not board.turn)
    if mate is not None:
        return _allowed_mate(refutation, mate)
    missed_mate = _mate_for(before, board.turn)
    if missed_mate is not None and best.moves:
        return _missed_mate(best, missed_mate)

    # The loss is at least an inaccuracy, so a dead draw means that a better position is gone
    # (after the move) or that a worse one could have been saved (before it).
    if after_eval.cp == 0 and _perpetual(refutation.start, after_eval.pv):
        text = f"Permite tablas por jaque continuo, empezando por {refutation.san(0)}."
        marks = _line_marks(refutation, "after", refutation.start.king(board.turn))
        return Explanation("allows_draw", text, refutation.shown(), None, marks)
    if before.cp == 0 and _perpetual(board, before.pv):
        text = f"{best.san(0)} aseguraba tablas por jaque continuo."
        marks = _line_marks(best, "before", board.king(not board.turn))
        return Explanation("missed_draw", text, best.shown(), None, marks)

    captured = captured_piece(board, move)
    lost = refutation.net - (VALUES[captured] if captured else 0)
    missed = best.net + lost
    if lost >= MIN_LOSS and refutation.events:
        key = _key_capture(refutation, lost, move.to_square, captured)
        # A piece that the best line loses too is not what this move did wrong.
        inevitable = missed < MIN_LOSS and any(
            (e.piece, e.square) == (key.piece, key.square) and e.by != board.turn
            for e in best.events
        )
        if not inevitable:
            return _material_loss(board, move, refutation, key, lost)
    if best.net > 0 and missed >= MIN_LOSS and best.moves:
        return _missed_material(best)
    white = win_percent(after_eval)
    win_after = white if board.turn == chess.WHITE else 100 - white
    return _positional(Context(board, move, refutation, best, win_after), loss, lost)


def _perpetual(start: chess.Board, pv: tuple[str, ...]) -> bool:
    """The side that starts the line gives check until a position comes back.

    Engines cut a drawn line right before the repetition, so its next move counts too.
    """
    board = start.copy(stack=False)
    seen = {board.epd(): 0}
    checks: list[bool] = []
    for ply, uci in enumerate(pv, start=1):
        move = chess.Move.from_uci(uci)
        if not board.is_legal(move):
            return False
        board.push(move)
        if board.turn != start.turn:
            checks.append(board.is_check())
        first = seen.setdefault(board.epd(), ply)
        if first != ply:
            return all(checks[first // 2 :])
    for move in board.legal_moves:
        repeated = seen.get(after(board, move).epd())
        if repeated is not None:
            gives_check = board.turn != start.turn or board.gives_check(move)
            return gives_check and bool(checks) and all(checks[repeated // 2 :])
    return False


# --- mates -------------------------------------------------------------------------------


def _allowed_mate(line: Line, mate: int) -> Explanation:
    if mate > HUMAN_MATE:
        text = f"Permite un mate forzado, aunque largo ({mate} jugadas)."
    else:
        text = "Permite mate en una jugada." if mate == 1 else f"Permite mate en {mate} jugadas."
    marks = _line_marks(line, "after", _king_square(line.start, line.start.turn), "mate")
    return Explanation("allows_mate", text, line.shown(), mate, marks)


def _missed_mate(line: Line, mate: int) -> Explanation:
    best = line.san(0)
    if mate > HUMAN_MATE:
        text = f"{best} ganaba por la fuerza, aunque el mate está a {mate} jugadas."
    else:
        when = "en una jugada" if mate == 1 else f"en {mate} jugadas"
        text = f"Había mate {when}, empezando por {best}."
    marks = _line_marks(line, "before", _king_square(line.start, line.start.turn))
    return Explanation("missed_mate", text, line.shown(), mate, marks)


def _king_square(board: chess.Board, attacker: chess.Color) -> chess.Square | None:
    return board.king(not attacker)


def _line_marks(
    line: Line,
    position: Literal["before", "after"],
    king: chess.Square | None = None,
    reply: ArrowRole = "reply",
) -> Marks | None:
    """First move of a line on its starting position."""
    if not line.moves:
        return None
    first = line.moves[0]
    role: ArrowRole = "best" if position == "before" else reply
    squares: tuple[tuple[chess.Square, SquareRole], ...]
    squares = () if king is None else ((king, "king"),)
    return Marks(position, line.start.fen(), ((first.from_square, first.to_square, role),), squares)


# --- material ----------------------------------------------------------------------------


def _material_loss(
    board: chess.Board, move: chess.Move, line: Line, key: Capture, lost: int
) -> Explanation:
    shown = line.shown()
    reply = line.san(0)
    moves = key.ply // 2 + 1

    if key.promotion:
        marks = _target_marks(line, key, "after")
        text = "Permite que un peón rival corone."
        return Explanation("allows_promotion", text, shown, moves, marks)
    if key.ply == 0:
        return _loses_at_once(board, move, line, key, lost)

    total = _amount(lost, key.value)
    tactic = find_tactic(line, key)
    if tactic is not None:
        text = f"{_allowed_text(tactic, reply)}{total}."
        marks = _tactic_marks(line, tactic, "after")
        return Explanation(_ALLOWED[tactic.motif], text, shown, moves, marks)
    text = f"Permite {reply}, y en {moves} jugadas cae {piece_name(key.piece, key.square)}{total}."
    return Explanation("loses_material", text, shown, moves, _target_marks(line, key, "after"))


def _loses_at_once(
    board: chess.Board, move: chess.Move, line: Line, key: Capture, lost: int
) -> Explanation:
    """The very reply takes the piece."""
    victim = piece_name(key.piece, key.square)
    reply = line.san(0)
    ending = f"{reply}{_amount(lost, key.value)}."
    marks = _target_marks(line, key, "after")
    reason: Reason
    if key.square == move.to_square:
        reason = "hangs_moved_piece"
        defended = line.start.is_attacked_by(board.turn, key.square)
        state = f"mal {agree(key.piece, 'defendido')}" if defended else "sin defensa"
        text = f"Deja {victim} {state}: lo aprovecha {ending}"
    elif _already_loose(board, key.square):
        reason = "ignores_threat"
        text = f"No atiende la amenaza sobre {victim}: cae con {ending}"
    else:
        reason = "leaves_piece"
        guarded = move.from_square in board.attackers(board.turn, key.square)
        why = "Deja de defender" if guarded else "Deja a tiro"
        text = f"{why} {victim}: cae con {ending}"
    pin = pinned_defender(line.start, line.moves[0])
    if pin is not None:
        defender = line.start.piece_type_at(pin.pinned)
        assert defender is not None
        pinned = name_at(line.start, pin.pinned)
        state = agree(defender, "clavado")
        behind = name_at(line.start, pin.behind)
        text = f"{text[:-1]}, y {pinned} no puede recapturar porque está {state} contra {behind}."
        assert marks is not None
        marks = Marks(
            marks.position,
            marks.fen,
            (*marks.arrows, (pin.pinner, pin.behind, "pin")),
            (*marks.squares, (pin.pinned, "pinned")),
        )
    return Explanation(reason, text, line.shown(), 1, marks)


def _missed_material(best: Line) -> Explanation:
    shown = best.shown()
    first = best.san(0)
    key = _key_capture(best, best.net)
    moves = key.ply // 2 + 1
    if key.promotion:
        text = f"{first} permitía coronar un peón."
        return Explanation("missed_material", text, shown, moves, _line_marks(best, "before"))
    victim = piece_name(key.piece, key.square)
    total = _amount(best.net, key.value)
    tactic = find_tactic(best, key)
    if key.ply == 0:
        text = f"Se podía capturar {victim} con {first}{total}."
    elif tactic is not None:
        text = f"{_missed_text(tactic, first)}{total}."
        marks = _tactic_marks(best, tactic, "before")
        return Explanation("missed_material", text, shown, moves, marks)
    else:
        text = f"{first} ganaba {victim} en {moves} jugadas{total}."
    return Explanation("missed_material", text, shown, moves, _target_marks(best, key, "before"))


def _key_capture(
    line: Line,
    total: int,
    moved: chess.Square | None = None,
    already: chess.PieceType | None = None,
) -> Capture:
    """The capture that explains a balance of `total`: the first one worth at least half of it.

    Trades do not count. A capture is worth what is left once the pieces taken in a row on its
    square are added up, minus what its victim had taken before, minus what the other side
    took just before it. `moved`/`already`: the piece just moved had captured that.
    """
    side = line.start.turn
    by_ply: dict[int, list[Capture]] = {}
    for event in line.events:
        by_ply.setdefault(event.ply, []).append(event)

    def swap(ply: int) -> int:
        """Balance, for the side to move at `ply`, of the captures in a row on one square."""
        total, sign, square = 0, 1, by_ply[ply][0].square
        while ply in by_ply and by_ply[ply][0].square == square:
            total += sign * sum(e.value for e in by_ply[ply])
            ply, sign = ply + 1, -sign
        return total

    def gain(event: Capture) -> int:
        loot = sum(e.value for e in line.events if e.capturer == event.origin and e.ply < event.ply)
        if event.origin == moved and already is not None:
            loot += VALUES[already]
        return swap(event.ply) - loot - max(0, paid(event))

    def paid(event: Capture) -> int:
        """What the other side had just taken elsewhere, unless it was a recapture."""
        previous, earlier = by_ply.get(event.ply - 1), by_ply.get(event.ply - 2)
        if not previous or previous[0].square == event.square:
            return 0
        if earlier and earlier[0].square == previous[0].square:
            return 0
        return swap(event.ply - 1)

    won = [e for e in line.events if e.by == side and e.ply <= line.reached]
    enough = [e for e in won if gain(e) * 2 >= total]
    return enough[0] if enough else max(won, key=lambda e: (gain(e), -e.ply))


def _allowed_text(tactic: Tactic, reply: str) -> str:
    if tactic.ply == 0:
        return f"{tactic.allowed}: {tactic.present}"
    lead = tactic.allowed.removeprefix("Permite ")
    return f"Permite {reply} y, después, {lead}: {tactic.present}"


def _missed_text(tactic: Tactic, best: str) -> str:
    if tactic.ply == 0:
        return f"{tactic.missed}: {tactic.past}"
    lead = tactic.allowed.removeprefix("Permite ")
    return f"{best} preparaba {lead}: {tactic.past}"


def _tactic_marks(line: Line, tactic: Tactic, start: Literal["before", "after"]) -> Marks:
    """The motive drawn on the position where it is on the board."""
    if tactic.motif == "defender":  # drawn before the defender disappears
        position: Literal["before", "after", "line"] = start if tactic.ply == 0 else "line"
        plies = tactic.ply
    else:
        position, plies = "line", tactic.ply + 1
    fen = line.board(plies).fen()
    return Marks(position, fen, tactic.arrows, tactic.squares, line.path(plies))


def _target_marks(line: Line, key: Capture, start: Literal["before", "after"]) -> Marks | None:
    """The first move of the line and, if it is still standing there, the piece that falls."""
    marks = _line_marks(line, start)
    if marks is None or key.promotion or line.start.piece_type_at(key.square) != key.piece:
        return marks
    if line.start.color_at(key.square) == key.by:
        return marks
    return Marks(marks.position, marks.fen, marks.arrows, ((key.square, "target"),))


def _amount(net: int, named: int) -> str:
    """Adds the final balance when it differs from the piece named in the sentence."""
    return "" if net == named else f" (al final, {_worth(net)})"


def _worth(net: int) -> str:
    return "un peón" if net == 1 else f"material por valor de {net} peones"


def _already_loose(board: chess.Board, square: chess.Square) -> bool:
    """The opponent was already threatening to win that piece before the move."""
    if board.is_check():
        return False
    waiting = after(board, chess.Move.null())
    piece = board.piece_type_at(square)
    attackers = [
        m.from_square for m in waiting.generate_legal_captures(to_mask=chess.BB_SQUARES[square])
    ]
    if piece is None or not attackers:
        return False
    cheapest = min(value_at(board, s) for s in attackers)
    return cheapest < VALUES[piece] or not board.is_attacked_by(board.turn, square)


# --- no material at stake ----------------------------------------------------------------


def _positional(context: Context, loss: float, lost: int) -> Explanation:
    """Say what the lines do show about kings, pieces and pawns, or admit there is nothing."""
    shown = context.refutation.shown()
    finding = find_reason(context, loss)
    if finding is not None:
        line = context.best.shown() if finding.reason in _REVEALING else shown
        text = finding.text
        if lost >= MIN_LOSS:
            text = _sentence(text.removeprefix("No pierde material, pero "))
        return Explanation(finding.reason, text, line, None, finding.marks)
    if lost < MIN_LOSS and context.refutation.moves:
        # No material falls soon, but the best reply is a blow of its own.
        start, reply = context.refutation.start, context.refutation.moves[0]
        blow = created_tactic(start, reply)
        if blow is not None and blow.motif in _ALLOWED_BLOW:
            text = f"Permite {start.san(reply)}. {blow.text}"
            marks = _line_marks(context.refutation, "after")
            return Explanation(_ALLOWED_BLOW[blow.motif], text, shown, None, marks)
    text = FALLBACK if lost < MIN_LOSS else FALLBACK_LOST_ANYWAY
    return Explanation("positional", text, shown, None, _line_marks(context.refutation, "after"))


def _sentence(text: str) -> str:
    return text[:1].upper() + text[1:]


def _mate_for(evaluation: PositionEval, color: chess.Color) -> int | None:
    """Moves to mate if `color` has a forced one."""
    if evaluation.mate is None or (evaluation.mate > 0) != (color == chess.WHITE):
        return None
    return abs(evaluation.mate) or None
