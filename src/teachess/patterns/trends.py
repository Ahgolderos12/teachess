"""How the player changes with time: the latest months against the ones before, and what
happens inside each session of games played one after another."""

from calendar import monthrange
from collections import Counter
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from statistics import mean
from typing import Any

from teachess.patterns.diagnosis import phase_error_rates, record
from teachess.patterns.facts import GameFacts, sustained_advantage
from teachess.patterns.ratings import rating_after

PERIOD_MONTHS = 3
PERIOD_GAMES = 10  # analysed; fewer say nothing (also in web/src/trends.ts)
# A game further than this from the previous one starts another session.
SESSION_GAP = timedelta(hours=1)
PLACES = ((1, 1), (2, 2), (3, 3), (4, 10_000))


def compare_periods(finished: Sequence[GameFacts], today: date | None = None) -> dict[str, Any]:
    """The last three months and the three before them (`finished` newest first).

    Someone who was not playing then is compared with the last three months they did play.
    """
    today = today or datetime.now(UTC).date()
    middle = months_before(today, PERIOD_MONTHS)
    dated = [(f, day[:10]) for f in finished if (day := f.stored.game.played_at)]
    recent = [f for f, day in dated if day > middle.isoformat()]
    until, previous = _previous([(f, day) for f, day in dated if day <= middle.isoformat()], middle)
    # One rating has to stand for both: the class most played lately.
    classes = Counter(f.time_class for f in recent if f.user_elo is not None)
    main = classes.most_common(1)[0][0] if classes else None
    return {
        "months": PERIOD_MONTHS,
        "time_class": main,
        "recent": _period(recent, main),
        "previous": _period(previous, main),
        # Days of the previous period, and whether it is right before the recent one.
        "previous_since": months_before(until, PERIOD_MONTHS).isoformat(),
        "previous_until": until.isoformat(),
        "adjacent": until == middle,
    }


def _previous(older: list[tuple[GameFacts, str]], middle: date) -> tuple[date, list[GameFacts]]:
    """The last day and the games of the newest three months with enough of them."""

    def ending(until: date) -> list[GameFacts]:
        since = months_before(until, PERIOD_MONTHS).isoformat()
        return [f for f, day in older if since < day <= until.isoformat()]

    for until in [middle, *(date.fromisoformat(day) for day in dict.fromkeys(d for _, d in older))]:
        games = ending(until)
        if sum(f.analysed for f in games) >= PERIOD_GAMES:
            return until, games
    return middle, ending(middle)


def months_before(day: date, months: int) -> date:
    """The same day some months earlier, or the last one of that month if it is shorter."""
    index = day.year * 12 + day.month - 1 - months
    year, month = index // 12, index % 12 + 1
    return date(year, month, min(day.day, monthrange(year, month)[1]))


def _period(games: list[GameFacts], main: str | None) -> dict[str, Any]:
    analysed = [f for f in games if f.analysed]
    winning = [f for f in analysed if sustained_advantage(f.user_moves)]
    lost = [f for f in games if f.outcome == "loss"]
    rated = [f for f in games if f.time_class == main and f.user_elo is not None]
    blunders = [sum(um.move.classification == "blunder" for um in f.user_moves) for f in analysed]
    return {
        "record": record(games),
        "analysed": len(analysed),
        "rating": rating_after(rated[0]) if rated else None,  # at the end of the period
        "accuracy": _avg([f.accuracy for f in analysed if f.accuracy is not None]),
        "blunders_per_game": _avg(blunders, 2),
        "serious_by_phase": {
            phase: row["serious_per_100"] for phase, row in phase_error_rates(analysed).items()
        },
        "conversion_pct": _share([f.outcome == "win" for f in winning]),
        "winning_games": len(winning),
        "time_losses_pct": _share([f.termination == "time" for f in lost]),
        "losses": len(lost),
    }


def session_places(newest_first: Sequence[GameFacts]) -> list[dict[str, Any]]:
    """Results of the first game of each session, of the second… Daily games have no sessions."""
    groups = _group([f for f in newest_first if f.time_class != "daily"])
    places = [(place, f) for group in groups for place, f in enumerate(group, start=1)]
    return [
        {"key": str(first), **record(f for place, f in places if first <= place <= last)}
        for first, last in PLACES
    ]


def _group(newest_first: list[GameFacts]) -> list[list[GameFacts]]:
    """Sessions in order, each with its games in order. A game without its time has none."""
    groups: list[list[GameFacts]] = []
    last: datetime | None = None
    for f in reversed(newest_first):
        moment = _moment(f)
        if moment is None:
            continue
        if last is None or moment - last > SESSION_GAP:
            groups.append([])
        groups[-1].append(f)
        last = moment
    return groups


def _moment(f: GameFacts) -> datetime | None:
    played = f.stored.game.played_at or ""
    if len(played) <= 10:
        return None
    try:
        moment = datetime.fromisoformat(played)
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def _share(hits: list[bool]) -> float | None:
    return round(100 * mean(hits), 1) if hits else None


def _avg(values: Sequence[float], digits: int = 1) -> float | None:
    return round(mean(values), digits) if values else None
