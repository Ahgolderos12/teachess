"""The story of a game: how it got to the moment that decided it, why, and what came after."""

from collections.abc import Sequence
from typing import Any

import chess

from teachess.engine.explain import explain_analysis
from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import MISTAKE_WIN, win_percent
from teachess.patterns.facts import LOST_BELOW_WIN, GameFacts
from teachess.report.builder import move_label, mover

MIN_GAMES_FOR_AVERAGE = 5  # with fewer games "your average" says nothing
NOTABLE_SWING = 15.0  # points of win probability worth telling

_ENDINGS = {
    "time": " por tiempo",
    "resignation": " por abandono",
    "abandoned": " por abandono",
}


def game_story(
    facts: GameFacts, moves: Sequence[MoveAnalysis], average_accuracy: float | None
) -> dict[str, Any]:
    """`average_accuracy` None: not enough games to compare with.

    `before` and `after` tell how the game got to its moment and what came of it.
    """
    moment = key_moment(facts, moves)
    return {
        "text": f"{_moment_text(facts, moment) if moment else _no_moment_text(facts)}.",
        "ply": moment.ply if moment else None,
        "before": _before_text(facts, moves, moment),
        "why": _why_text(facts, moment) if moment else None,
        "after": _after_text(facts, moves, moment),
        "average_accuracy": None if average_accuracy is None else round(average_accuracy, 1),
    }


def _before_text(
    facts: GameFacts, moves: Sequence[MoveAnalysis], moment: MoveAnalysis | None
) -> str | None:
    """How the opening went and the best or worst point before the moment."""
    limit = moment.ply - 1 if moment else len(moves)
    opening = [m.ply for m in moves if m.phase == "opening" and m.ply <= limit]
    if not opening:
        return None
    start = facts.win_curve[opening[-1] - 1]
    if moment and moment.phase == "opening":  # decided before the opening was over
        return f"Aún estabas en la apertura e ibas {_standing(start)} ({round(start)} %)."
    text = f"Saliste de la apertura {_standing(start)} ({round(start)} %)"
    later = range(opening[-1], limit)  # indexes in the curve, after the opening
    if not later:
        return f"{text}."
    peak, low = (pick(later, key=lambda i: facts.win_curve[i]) for pick in (max, min))
    # The turn that matters most: how high they got, or how far they fell.
    up, down = facts.win_curve[peak] - start, start - facts.win_curve[low]
    if max(up, down) < NOTABLE_SWING:
        return f"{text} y la partida siguió pareja."
    index = peak if up >= down else low
    verb = "llegaste a tener" if up >= down else "bajaste hasta"
    where = f"{move_label(moves[index])}{moves[index].san}"
    return f"{text} y {verb} un {round(facts.win_curve[index])} % tras {where}."


def _why_text(facts: GameFacts, moment: MoveAnalysis) -> str | None:
    """Why the move fails and, if it was the player's, how long they thought."""
    explanation = explain_analysis(moment)
    parts = [explanation.text] if explanation else []
    own = next((um for um in facts.user_moves if um.move is moment), None)
    if own and own.seconds_spent is not None and moment.clock_seconds is not None:
        spent, left = round(own.seconds_spent), clock_text(moment.clock_seconds)
        parts.append(f"La jugaste en {spent} s, con {left} en el reloj.")
    return " ".join(parts) or None


def _after_text(
    facts: GameFacts, moves: Sequence[MoveAnalysis], moment: MoveAnalysis | None
) -> str:
    ending = _ending_text(facts)
    rest = facts.win_curve[moment.ply :] if moment else ()
    if not rest or facts.outcome not in ("win", "loss"):
        return ending
    if all(win in (0.0, 100.0) for win in rest):  # a forced mate: nothing else to tell
        return ending
    if facts.outcome == "win":
        return f"Desde ahí no bajaste del {round(min(rest))} %. {ending}"
    return f"Desde ahí no pasaste del {round(max(rest))} %. {ending}"


def _ending_text(facts: GameFacts) -> str:
    verb = {"win": "Ganaste", "loss": "Perdiste", "draw": "Quedó en tablas"}.get(
        facts.outcome or "", "La partida se quedó"
    )
    how = (
        " por jaque mate"
        if facts.termination == "checkmate"
        else _ENDINGS.get(facts.termination, "")
    )
    return f"{verb}{how} en la jugada {facts.full_moves}."


def _standing(win: float) -> str:
    if win >= 57:
        return "mejor"
    return "igualado" if win > 43 else "peor"


def clock_text(seconds: float) -> str:
    return f"{int(seconds) // 60}:{int(seconds) % 60:02}"


def key_moment(facts: GameFacts, moves: Sequence[MoveAnalysis]) -> MoveAnalysis | None:
    """The move that decided the game or, if nothing did, its biggest swing (None: no swing)."""
    if facts.outcome == "loss":
        error = facts.decisive_error()
        return error.move if error else None
    if facts.outcome == "win":
        return _rival_decisive_error(facts, moves)
    # Draws and unfinished games were not decided: the biggest swing, whoever made it.
    serious = [m for m in moves if m.win_loss >= MISTAKE_WIN]
    return max(serious, key=lambda m: m.win_loss, default=None)


def _rival_decisive_error(facts: GameFacts, moves: Sequence[MoveAnalysis]) -> MoveAnalysis | None:
    """Mirror of `GameFacts.decisive_error` for games the player won."""
    for m in moves:
        if m.win_loss < MISTAKE_WIN or _by_user(facts, m):
            continue
        if all(win > 100 - LOST_BELOW_WIN for win in facts.win_curve[m.ply - 1 :]):
            return m
    return None


def _moment_text(facts: GameFacts, m: MoveAnalysis) -> str:
    white = facts.stored.game.user_color == "white"
    before, after = (
        round(win if white else 100 - win)
        for win in (win_percent(m.eval_before), win_percent(m.eval_after))
    )
    who = "" if _by_user(facts, m) else " de tu rival"
    move = f"{move_label(m)}{m.san}{who}"
    decided = facts.outcome in ("win", "loss")
    lead = "La partida se decidió en" if decided else "El mayor vuelco fue"
    verb = "subió" if after > before else "cayó"
    return f"{lead} {move}: tu probabilidad de ganar {verb} del {before} al {after} %"


def _no_moment_text(facts: GameFacts) -> str:
    final = facts.win_curve[-1] if facts.win_curve else LOST_BELOW_WIN
    how = _ENDINGS.get(facts.termination, "")
    if facts.outcome == "loss":
        if final >= LOST_BELOW_WIN:
            return f"Perdiste{how} en una posición que no estaba perdida"
        return "No hubo un error decisivo: la partida se te fue poco a poco"
    if facts.outcome == "win":
        if final <= LOST_BELOW_WIN:
            return f"Ganaste{how} sin tener ventaja en el tablero"
        return "No hubo un error decisivo: fuiste sumando ventaja poco a poco"
    return "Nadie cometió un error serio"


def _by_user(facts: GameFacts, m: MoveAnalysis) -> bool:
    return chess.COLOR_NAMES[mover(m)] == facts.stored.game.user_color
