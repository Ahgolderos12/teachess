"""One thing to learn from a game, as soon as it ends: fixed sentences over stored analysis.

Only one, on purpose. The first of these that the game has: it was lost on the clock, a move of
the player's cost dear, a move worth repeating, a smaller slip, or nothing to correct. Neither an
LLM nor the engine is called.
"""

from collections.abc import Sequence
from typing import Any

from teachess.coach.questions import OFTEN_GAMES
from teachess.engine.badges import analysis_badge
from teachess.engine.explain import Reason, explain_analysis
from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import ACCEPTABLE_WIN, SERIOUS_WIN
from teachess.memory.mistakes import kind_of, player_mistakes
from teachess.patterns.diagnosis import (
    DEFAULT_WINDOW,
    HASTY_MIN_CLOCK_FRACTION,
    quick_seconds,
    sustained_advantage,
)
from teachess.patterns.facts import GameFacts, UserMove
from teachess.patterns.story import clock_text
from teachess.report.builder import move_label

NOT_LOST = 40.0  # losing on time here threw points away

# What to do next time, by what went wrong.
_RULES: dict[Reason, str] = {
    "allows_mate": "Antes de mover, mira todos los jaques que tiene tu rival",
    "missed_mate": "Si el rey rival está expuesto, mira primero tus jaques",
    "hangs_moved_piece": "Antes de soltar la pieza, mira si te la pueden comer ahí",
    "leaves_piece": "Antes de mover, mira qué pieza dejas sin defensa",
    "ignores_threat": "Tras cada jugada rival, pregúntate qué amenaza",
    "allows_fork": "Busca las casillas desde las que te atacan dos piezas a la vez",
    "allows_discovered": "Vigila las piezas rivales que esperan detrás de otra",
    "allows_skewer": "No pongas tu rey o tu dama en línea con otra pieza tuya",
    "allows_pin": "No dejes una pieza en línea con tu rey o tu dama",
    "allows_defender_removal": "Mira qué pieza defiende a cada una de las tuyas",
    "allows_trap": "Antes de avanzar una pieza, comprueba que puede volver",
    "allows_promotion": "Frena a tiempo los peones que van a coronar",
    "allows_draw": "Cuando vas ganando, vigila el jaque continuo",
    "missed_draw": "Cuando vas perdiendo, busca un jaque continuo",
    "loses_material": "Cuenta los cambios hasta el final antes de empezarlos",
    "missed_material": "Antes de mover, busca si puedes ganar material",
    "king_exposed": "No abras líneas cerca de tu rey",
    "king_shield": "No muevas sin motivo los peones de tu enroque",
    "should_castle": "Pon el rey a salvo cuanto antes",
    "wrong_recapture": "Antes de recapturar, compara con qué pieza conviene",
    "allows_seventh": "No dejes entrar las torres rivales en tu segunda fila",
    "allows_passed_pawn": "Frena los peones pasados antes de que avancen",
    "allows_outpost": "No regales casillas que ya no puedes defender con peones",
    "loses_tempo": "No dejes que tu rival gane tiempo atacando tus piezas",
    "missed_tempo": "Busca jugadas que mejoren una pieza y ataquen a la vez",
    "bad_trade": "Cambia piezas solo cuando el cambio te favorezca",
    "weak_pawns": "Cuida tus peones: los que quedan débiles no se arreglan",
    "slow_development": "Saca todas tus piezas antes de atacar",
}
_NO_RULE = "En los momentos difíciles, compara al menos dos jugadas"
# How the habit reads after "también te costó caro".
_HABITS = {
    "mate": "Permitir un mate",
    "material": "Dejar material sin defender",
    "tactic": "Permitir un golpe táctico",
    "missed": "Dejar pasar una jugada que ganaba",
    "position": "Descuidar la posición",
}


def game_lesson(
    facts: GameFacts, moves: Sequence[MoveAnalysis], games: Sequence[GameFacts]
) -> dict[str, Any] | None:
    """`title`: what to take away. `text`: what happened. `habit`: how often, if it repeats.

    `ply`: the move to look at; None if it is the whole game. `games`: the player's, newest
    first. None: the game is not analysed.
    """
    if not facts.user_moves:
        return None
    worst = facts.decisive_error() or max(facts.user_moves, key=lambda um: um.move.win_loss)
    return (
        _lost_on_time(facts, games)
        or (_mistake(facts, worst, games) if worst.move.win_loss >= SERIOUS_WIN else None)
        or _good_move(facts, moves)
        or (_mistake(facts, worst, games) if worst.move.win_loss >= ACCEPTABLE_WIN else None)
        or _clean(facts)
    )


def _lost_on_time(facts: GameFacts, games: Sequence[GameFacts]) -> dict[str, Any] | None:
    win = facts.win_curve[-1]
    if facts.outcome != "loss" or facts.termination != "time" or win < NOT_LOST:
        return None
    timed = [um for um in facts.user_moves if um.seconds_spent is not None]
    longest = max(timed, key=lambda um: um.seconds_spent or 0, default=None)
    text = f"Perdiste por tiempo cuando aún tenías un {round(win)} % de probabilidades de ganar."
    if longest is not None:
        text += f" La jugada que más pensaste fue {_name(longest.move)}: {_spent(longest)}."
    others = _others(facts, games)
    lost = sum(g.outcome == "loss" and g.termination == "time" for g in others)
    return _lesson(
        "clock",
        "Guarda tiempo para el final",
        text,
        longest.move if longest else None,
        _habit("Perder por tiempo", lost, len(others)),
    )


def _mistake(facts: GameFacts, error: UserMove, games: Sequence[GameFacts]) -> dict[str, Any]:
    move = error.move
    explanation = explain_analysis(move)
    title = _RULES.get(explanation.reason, _NO_RULE) if explanation else _NO_RULE
    clock = ""
    if _hasty(facts, error) and move.clock_seconds is not None:
        clock = f" en {_spent(error)}, con {clock_text(move.clock_seconds)} en el reloj"
    parts = [f"Jugaste {_name(move)}{clock}."]
    if explanation is not None:
        parts.append(explanation.text)
    ahead = sustained_advantage(facts.user_moves)
    if facts.outcome != "win" and ahead is not None and ahead.move.ply < move.ply:
        parts.append("Antes habías tenido la partida ganada.")
    kind = kind_of(move)
    habit = None
    if kind is not None:
        others = _others(facts, games)
        same = {m.facts.game_id for m in player_mistakes(others) if m.serious and m.kind == kind}
        habit = _habit(_HABITS[kind], len(same), len(others))
    names_best = explanation is not None and explanation.reveals_best
    return _lesson("mistake", title, " ".join(parts), move, habit, names_best=names_best)


def _good_move(facts: GameFacts, moves: Sequence[MoveAnalysis]) -> dict[str, Any] | None:
    """The last of the player's moves that was hard to find: it is the one that counted."""
    by_ply = {m.ply: m for m in moves}
    for um in reversed(facts.user_moves):
        badge = analysis_badge(um.move, by_ply.get(um.move.ply - 1))
        if badge == "brilliant":
            text = f"Con {_name(um.move)} entregaste material y Stockfish te da la razón."
        elif badge == "great":
            text = f"{_name(um.move)} era la jugada que había que encontrar, y la encontraste."
        else:
            continue
        return _lesson("good", "Esto te salió bien: repítelo", text, um.move, None)
    return None


def _clean(facts: GameFacts) -> dict[str, Any]:
    return _lesson(
        "clean",
        "Juega así más veces",
        "No cometiste ningún error importante en toda la partida.",
        None,
        None,
    )


def _lesson(
    kind: str,
    title: str,
    text: str,
    move: MoveAnalysis | None,
    habit: str | None,
    *,
    names_best: bool = False,
) -> dict[str, Any]:
    return {
        "kind": kind,
        "title": title,
        "text": text,
        "habit": habit,
        "ply": move.ply if move else None,
        "names_best": names_best,  # the moves without a number are the player's, not the reply
    }


def _others(facts: GameFacts, games: Sequence[GameFacts]) -> list[GameFacts]:
    """The latest games, without this one."""
    return [g for g in games if g.analysed and g.game_id != facts.game_id][:DEFAULT_WINDOW]


def _habit(what: str, times: int, games: int) -> str | None:
    if times < OFTEN_GAMES:
        return None
    return f"{what} también te costó caro en {times} de {games} partidas recientes."


def _hasty(facts: GameFacts, um: UserMove) -> bool:
    left = facts.clock_fraction(um)
    return (
        facts.base_seconds is not None
        and um.seconds_spent is not None
        and um.seconds_spent <= quick_seconds(facts.base_seconds)
        and left is not None
        and left >= HASTY_MIN_CLOCK_FRACTION
    )


def _name(move: MoveAnalysis) -> str:
    return f"{move_label(move)}{move.san}"


def _spent(um: UserMove) -> str:
    seconds = round(um.seconds_spent or 0)
    return "1 segundo" if seconds <= 1 else f"{seconds} segundos"
