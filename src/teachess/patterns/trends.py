"""How the player changes with time: the latest months against the ones before, and what
happens inside each session of games played one after another."""

from calendar import monthrange
from collections import Counter
from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime, timedelta
from statistics import mean
from typing import Any

from teachess.patterns.diagnosis import phase_error_rates, record, sustained_advantage
from teachess.patterns.facts import GameFacts
from teachess.patterns.ratings import rating_after

PERIOD_MONTHS = 3
PERIOD_GAMES = 10  # analysed; fewer say nothing (also in web/src/trends.ts)
# A game further than this from the previous one starts another session.
SESSION_GAP = timedelta(hours=1)
SESSION_MONTHS = 12  # older habits say little about today's
LATEST_SESSIONS = 8
POSITIONS = ((1, "1.ª partida"), (2, "2.ª partida"), (3, "3.ª partida"),
             (4, "4.ª y 5.ª"), (6, "6.ª o más"))  # fmt: skip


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


def sessions(finished: Sequence[GameFacts], today: date | None = None) -> dict[str, Any]:
    """Games played one after another (`finished` newest first), without the daily ones."""
    today = today or datetime.now(UTC).date()
    since = months_before(today, SESSION_MONTHS).isoformat()
    groups = _group(
        [f for f in finished if f.time_class != "daily" and (f.stored.game.played_at or "") > since]
    )
    places = [(place, f) for group in groups for place, f in enumerate(group, start=1)]
    pairs = [pair for group in groups for pair in zip(group, group[1:], strict=False)]

    def score(chosen: Callable[[GameFacts], bool]) -> dict[str, Any]:
        return record(after for before, after in pairs if chosen(before))

    by_position = []
    for index, (low, label) in enumerate(POSITIONS):
        high = POSITIONS[index + 1][0] if index + 1 < len(POSITIONS) else 10_000
        row = record(f for place, f in places if low <= place < high)
        by_position.append({"key": label, **row})
    return {
        "months": SESSION_MONTHS,
        "count": len(groups),
        "avg_games": _avg([len(group) for group in groups]),
        "longest": max((len(group) for group in groups), default=0),
        "by_position": by_position,
        "after_win": score(lambda f: f.outcome == "win"),
        "after_loss": score(lambda f: f.outcome == "loss"),
        "latest": [_session(group) for group in reversed(groups[-LATEST_SESSIONS:])],
    }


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


def _session(games: list[GameFacts]) -> dict[str, Any]:
    changes = []
    for time_class in {f.time_class for f in games}:
        rated = [
            f for f in games if f.time_class == time_class and f.stored.game.rated is not False
        ]
        if rated:
            before, after = rated[0].user_elo_before, rating_after(rated[-1])
            if before is not None and after is not None:
                changes.append(after - before)
    return {
        "started_at": games[0].stored.game.played_at,
        "games": [
            {"game_id": f.game_id, "outcome": f.outcome, "opponent": f.opponent} for f in games
        ],
        "rating_change": sum(changes) if changes else None,
        "accuracy": _avg([f.accuracy for f in games if f.accuracy is not None]),
    }


def _share(hits: list[bool]) -> float | None:
    return round(100 * mean(hits), 1) if hits else None


def _avg(values: Sequence[float], digits: int = 1) -> float | None:
    return round(mean(values), digits) if values else None
