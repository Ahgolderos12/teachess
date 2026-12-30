"""Spaced repetition of the player's own mistakes.

Only what was failed comes back: a mistake solved at the first try is done. A failed one
returns after the first interval, and each success in a review moves it to the next one
until it is learned. Failing again starts over. Days, not hours: one attempt counts per day.
Solving it before it is due (practising a whole game) changes nothing: remembering it
the next day does not prove it will be remembered in a week.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta

INTERVALS = (2, 7, 21)  # days until the next review

ExerciseKey = tuple[int, int]  # (game id, ply)


@dataclass(frozen=True)
class Attempt:
    game_id: int
    ply: int
    day: date
    solved: bool

    @property
    def key(self) -> ExerciseKey:
        return (self.game_id, self.ply)


def next_review(attempts: Iterable[Attempt]) -> date | None:
    """When the exercise comes back, given all its attempts; None if it is done."""
    step = 0
    due: date | None = None  # None: never failed, or learned
    for attempt in sorted(attempts, key=lambda a: a.day):
        if not attempt.solved:
            step = 0
        elif due is not None and attempt.day >= due:
            step += 1
        else:
            continue
        due = attempt.day + timedelta(days=INTERVALS[step]) if step < len(INTERVALS) else None
    return due


def group_attempts(attempts: Iterable[Attempt]) -> dict[ExerciseKey, list[Attempt]]:
    grouped: dict[ExerciseKey, list[Attempt]] = {}
    for attempt in attempts:
        grouped.setdefault(attempt.key, []).append(attempt)
    return grouped
