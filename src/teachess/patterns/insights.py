"""One game in depth: opening, accuracy by phase, clock and tactics of both players.

Read off the stored analysis and the clocks of the PGN; nothing here calls the engine.
"""

from collections.abc import Sequence
from statistics import mean
from typing import Any

import chess

from teachess.engine.explain import explain_analysis
from teachess.engine.models import MoveAnalysis, Phase
from teachess.engine.scoring import ACCEPTABLE_WIN, accuracy, played_loss
from teachess.patterns.diagnosis import (
    HASTY_MIN_CLOCK_FRACTION,
    SERIOUS,
    TIME_TROUBLE_FRACTION,
    quick_seconds,
)
from teachess.patterns.facts import GameFacts, UserMove, moves_of
from teachess.patterns.openings import line_json, opening_line, opening_record
from teachess.report.builder import PHASES

# Mistakes about winning or losing something concrete; the rest are positional.
_THEMES: dict[str, str] = {
    "allows_mate": "Mate",
    "missed_mate": "Mate",
    "hangs_moved_piece": "Pieza sin defensa",
    "leaves_piece": "Pieza sin defensa",
    "ignores_threat": "Amenaza sin atender",
    "allows_fork": "Ataque doble",
    "allows_discovered": "Ataque a la descubierta",
    "allows_skewer": "Enfilada",
    "allows_pin": "Clavada",
    "allows_defender_removal": "Eliminar al defensor",
    "allows_trap": "Pieza atrapada",
    "allows_promotion": "Coronación",
    "loses_material": "Ganar material",
    "missed_material": "Ganar material",
}
# A missed win of material says in its text which motive it was.
_MISSED_MOTIVES = {
    "ataque doble": "Ataque doble",
    "descubierta": "Ataque a la descubierta",
    "enfilada": "Enfilada",
    "clavada": "Clavada",
    "al defensor": "Eliminar al defensor",
    "atrapar": "Pieza atrapada",
    "coronar": "Coronación",
}


def game_insights(
    facts: GameFacts, moves: Sequence[MoveAnalysis], all_facts: Sequence[GameFacts]
) -> dict[str, Any]:
    color = facts.stored.game.user_color
    rival = moves_of(facts, moves, by_user=False)
    return {
        "opening": {
            "family": facts.opening_family,
            "line": line_json(
                opening_line(facts.stored.game.pgn, facts.opening_family)
            ),
            "record": opening_record(all_facts, facts.opening_family, color),
        },
        "phases": _phases(facts.user_moves, rival),
        "time": _time(facts, rival),
        "tactics": _tactics(facts, moves),
    }


MIN_PHASE_MOVES = 5  # with fewer moves a phase's accuracy says nothing


def _phases(mine: Sequence[UserMove], rival: Sequence[UserMove]) -> list[dict[str, Any]]:
    """Phases the game went through, with each side's accuracy and serious errors."""
    rows = []
    for phase in PHASES:
        own, theirs = _in_phase(mine, phase), _in_phase(rival, phase)
        if not own and not theirs:
            continue
        rows.append(
            {
                "phase": phase,
                "moves": len(own),
                "accuracy": _phase_accuracy(own),
                "opponent_accuracy": _phase_accuracy(theirs),
                "serious_errors": sum(um.move.classification in SERIOUS for um in own),
                "opponent_serious_errors": sum(um.move.classification in SERIOUS for um in theirs),
                "avg_seconds": _avg_seconds(own),
            }
        )
    return rows


def _time(facts: GameFacts, rival: Sequence[UserMove]) -> dict[str, Any] | None:
    """None without a clock: daily games and PGNs that do not carry the times."""
    base = facts.base_seconds
    mine = _side_time(facts.user_moves)
    if base is None or mine is None:
        return None
    quick = quick_seconds(base)
    hasty = [
        um.move.ply
        for um in facts.user_moves
        if um.move.classification in SERIOUS
        and um.seconds_spent is not None
        and um.seconds_spent <= quick
        and (left := facts.clock_fraction(um)) is not None
        and left >= HASTY_MIN_CLOCK_FRACTION
    ]
    trouble = next(
        (
            um.move.ply
            for um in facts.user_moves
            if (left := facts.clock_fraction(um)) is not None and left < TIME_TROUBLE_FRACTION
        ),
        None,
    )
    return {
        "base_seconds": base,
        "you": mine,
        "opponent": _side_time(rival),
        "hasty_errors": hasty,  # serious errors in a moment, with time to spare
        "quick_seconds": round(quick),
        "time_trouble_ply": trouble,  # first move with less than 10 % of the clock left
    }


def _side_time(moves: Sequence[UserMove]) -> dict[str, Any] | None:
    timed = [(um, um.seconds_spent) for um in moves if um.seconds_spent is not None]
    if not timed:
        return None
    longest, seconds = max(timed, key=lambda pair: pair[1])
    return {
        "avg_seconds": round(mean(spent for _, spent in timed), 1),
        "longest": {"ply": longest.move.ply, "seconds": round(seconds)},
        "left_seconds": timed[-1][0].move.clock_seconds,
    }


def _tactics(facts: GameFacts, moves: Sequence[MoveAnalysis]) -> list[dict[str, Any]]:
    """Every mistake of either side that has to do with mate or material, in order."""
    user = chess.WHITE if facts.stored.game.user_color == "white" else chess.BLACK
    found = []
    for index, m in enumerate(moves):
        explanation = explain_analysis(m)
        theme = _THEMES.get(explanation.reason) if explanation else None
        if explanation is None or theme is None:
            continue
        missed = explanation.reason.startswith("missed_")
        if explanation.reason == "missed_material":
            theme = next((t for k, t in _MISSED_MOTIVES.items() if k in explanation.text), theme)
        answer = moves[index + 1] if index + 1 < len(moves) else None
        found.append(
            {
                "ply": m.ply,
                "by_user": (chess.Board(m.fen_before).turn == chess.WHITE) == (user == chess.WHITE),
                "kind": "missed" if missed else "allowed",
                "theme": theme,
                # Whether the other side took the chance; None if there was no next move.
                "punished": None if missed or answer is None else answer.win_loss < ACCEPTABLE_WIN,
            }
        )
    return found


def _in_phase(moves: Sequence[UserMove], phase: Phase) -> list[UserMove]:
    return [um for um in moves if um.move.phase == phase]


def _phase_accuracy(moves: Sequence[UserMove]) -> float | None:
    return _accuracy(moves) if len(moves) >= MIN_PHASE_MOVES else None


def _accuracy(moves: Sequence[UserMove]) -> float | None:
    value = accuracy(played_loss(um.move) for um in moves)
    return None if value is None else round(value, 1)


def _avg_seconds(moves: Sequence[UserMove]) -> float | None:
    spent = [um.seconds_spent for um in moves if um.seconds_spent is not None]
    return round(mean(spent), 1) if spent else None
