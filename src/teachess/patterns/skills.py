"""How strong the player is in each area of the game, as a rating.

Each area compares what the player did with what their rivals did in the same games, and turns
the difference into rating points. How many points each difference is worth was measured on 1169
rapid and blitz games of the user (2338 sides, rated 200 to 1250, January 2027): in all five
areas, stronger players do better. It is a guide, not a measure: outside those ratings it assumes
that the trend goes on.
"""

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from statistics import mean
from typing import Any, Literal

from teachess.patterns.facts import TIME_CLASSES, GameFacts, SideCounts

SKILL_GAMES = 50  # the latest ones of each time class
MIN_SKILL_GAMES = 10
# How far an area usually is from the player's rating. With few games a difference may be luck,
# so each one is pulled towards the rating as much as its margin of error asks for.
_SPREAD = 200.0

Key = Literal["openings", "blunders", "tactics", "conversion", "clock"]


@dataclass(frozen=True)
class _Area:
    key: Key
    points: float  # rating points for each unit of log-rate (errors) or log-odds (chances)
    count: Callable[[SideCounts], int | None]
    out_of: Callable[[SideCounts], int] | None = None  # None: errors, the fewer the better


_AREAS = (
    _Area("openings", 1000.0, lambda s: s.opening_errors),
    _Area("blunders", 1250.0, lambda s: s.blunders),
    _Area("tactics", 1250.0, lambda s: s.taken, lambda s: s.chances),
    _Area("conversion", 1000.0, lambda s: int(s.converted), lambda s: int(s.winning)),
    _Area("clock", 1350.0, lambda s: s.clock_errors),
)


def skill_ratings(analysed: Sequence[GameFacts]) -> list[dict[str, Any]]:
    """Rating of each area in each time class with enough games (facts newest first)."""
    rows = []
    for time_class in TIME_CLASSES:
        games = [
            f
            for f in analysed
            if f.time_class == time_class
            and f.sides
            and f.user_elo
            and f.user_elo_before
            and f.opponent_elo_before
        ][:SKILL_GAMES]
        if len(games) < MIN_SKILL_GAMES:
            continue
        rating = games[0].user_elo or 0
        gap = mean((f.opponent_elo_before or 0) - (f.user_elo_before or 0) for f in games)
        rows.append(
            {
                "time_class": time_class,
                "games": len(games),
                "rating": rating,
                "areas": [_area(area, games, rating, gap) for area in _AREAS],
            }
        )
    return rows


def _area(area: _Area, games: Sequence[GameFacts], rating: int, gap: float) -> dict[str, Any]:
    """`you` and `rivals`: errors per game, or percentage of the chances taken."""
    pairs = [f.sides for f in games if f.sides and area.count(f.sides[0]) is not None]
    yours = [you for you, _ in pairs]
    theirs = [rival for _, rival in pairs]
    unknown = {"key": area.key, "rating": None, "you": None, "rivals": None, "cases": None}
    if len(pairs) < MIN_SKILL_GAMES:
        return unknown
    you, rivals = (sum(area.count(s) or 0 for s in side) for side in (yours, theirs))
    if area.out_of is None:
        better, error = _less_often(you, rivals)
        figures = {"you": round(you / len(pairs), 1), "rivals": round(rivals / len(pairs), 1)}
        cases = None
    else:
        cases, their_cases = (sum(area.out_of(s) for s in side) for side in (yours, theirs))
        if not cases or not their_cases:
            return unknown
        better, error = _more_likely(you, cases, rivals, their_cases)
        figures = {
            "you": round(100 * you / cases),
            "rivals": round(100 * rivals / their_cases),
        }
    trust = _SPREAD**2 / (_SPREAD**2 + (area.points * error) ** 2)
    value = rating + trust * (gap + area.points * better)
    return {
        "key": area.key,
        "rating": max(100, min(3000, 10 * round(value / 10))),
        **figures,
        "cases": cases,  # the player's chances, for the percentages
    }


def _less_often(you: int, rivals: int) -> tuple[float, float]:
    """Log-ratio of two counts of errors, positive if the player made fewer, and its error."""
    mine, theirs = you + 0.5, rivals + 0.5
    return math.log(theirs / mine), math.sqrt(1 / mine + 1 / theirs)


def _more_likely(you: int, cases: int, rivals: int, their_cases: int) -> tuple[float, float]:
    """Log-odds ratio of taking a chance, positive if the player does it more, and its error."""
    cells = [n + 0.5 for n in (you, cases - you, rivals, their_cases - rivals)]
    better = math.log(cells[0] / cells[1]) - math.log(cells[2] / cells[3])
    return better, math.sqrt(sum(1 / n for n in cells))
