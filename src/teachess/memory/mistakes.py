"""The player's mistakes grouped by what goes wrong, to tell how often each thing happens."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from teachess.engine.explain import Reason, explain_analysis
from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import SERIOUS_WIN
from teachess.patterns.facts import GameFacts
from teachess.report.builder import move_label

# Kind of mistake, as it reads after "Lo que más se repite es…".
KINDS = {
    "mate": "permitir un mate",
    "material": "dejar material sin defender",
    "tactic": "permitir un golpe táctico (un doble, una clavada, una descubierta…)",
    "missed": "dejar pasar una jugada que ganaba",
    "position": "descuidar la posición (el rey, el desarrollo o los peones)",
}
_KIND_BY_REASON: dict[Reason, str] = {
    "allows_mate": "mate",
    "hangs_moved_piece": "material",
    "ignores_threat": "material",
    "leaves_piece": "material",
    "loses_material": "material",
    "allows_fork": "tactic",
    "allows_discovered": "tactic",
    "allows_skewer": "tactic",
    "allows_pin": "tactic",
    "allows_defender_removal": "tactic",
    "allows_trap": "tactic",
    "allows_promotion": "tactic",
    "missed_mate": "missed",
    "missed_material": "missed",
}
# Without a kind: draws are too particular, and "positional" means that no reason was found.
_NO_KIND: frozenset[Reason] = frozenset({"allows_draw", "missed_draw", "positional"})
ALLOWED_KINDS = ("mate", "material", "tactic")  # the rival had a strong reply


@dataclass(frozen=True)
class Mistake:
    facts: GameFacts
    move: MoveAnalysis
    kind: str | None  # key of KINDS

    @property
    def serious(self) -> bool:
        return self.move.win_loss >= SERIOUS_WIN

    def to_dict(self) -> dict[str, Any]:
        """Enough to name the move and link to it."""
        return {
            "game_id": self.facts.game_id,
            "ply": self.move.ply,
            "move": f"{move_label(self.move)}{self.move.san}",
            "opponent": self.facts.opponent,
        }


def kind_of(move: MoveAnalysis) -> str | None:
    explanation = explain_analysis(move)
    if explanation is None or explanation.reason in _NO_KIND:
        return None
    return _KIND_BY_REASON.get(explanation.reason, "position")


def player_mistakes(games: Sequence[GameFacts]) -> list[Mistake]:
    """Every inaccuracy or worse of the player, in the order of the games."""
    return [
        Mistake(f, um.move, kind_of(um.move))
        for f in games
        for um in f.user_moves
        if um.move.classification != "ok"
    ]
