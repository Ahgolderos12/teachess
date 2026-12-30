"""One sentence that sums up a game: the moment that decided it and the player's accuracy."""

from collections.abc import Sequence
from typing import Any

import chess

from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import MISTAKE_WIN, accuracy, win_percent
from teachess.patterns.facts import LOST_BELOW_WIN, GameFacts
from teachess.report.builder import move_label, mover

MIN_GAMES_FOR_AVERAGE = 5  # with fewer games "your average" says nothing

_ENDINGS = {
    "time": " por tiempo",
    "resignation": " por abandono",
    "abandoned": " por abandono",
}


def game_story(
    facts: GameFacts, moves: Sequence[MoveAnalysis], average_accuracy: float | None
) -> dict[str, Any]:
    """`average_accuracy` None: not enough games to compare with."""
    moment = _key_moment(facts, moves)
    sentence = _moment_text(facts, moment) if moment else _no_moment_text(facts)
    own = accuracy(um.move.win_loss for um in facts.user_moves)
    return {
        "text": f"{sentence}{_accuracy_text(own, average_accuracy)}.",
        "ply": moment.ply if moment else None,
    }


def _key_moment(facts: GameFacts, moves: Sequence[MoveAnalysis]) -> MoveAnalysis | None:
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


def _accuracy_text(own: float | None, average: float | None) -> str:
    if own is None:
        return ""
    if average is None:
        return f"; tu precisión fue {round(own)}"
    # Compared as shown, so the sentence never says that 71 is above 71.
    difference = round(own) - round(average)
    if difference == 0:
        return f"; tu precisión ({round(own)}) fue la de tu media"
    side = "por encima" if difference > 0 else "por debajo"
    return f"; tu precisión ({round(own)}) estuvo {side} de tu media ({round(average)})"


def _by_user(facts: GameFacts, m: MoveAnalysis) -> bool:
    return chess.COLOR_NAMES[mover(m)] == facts.stored.game.user_color
