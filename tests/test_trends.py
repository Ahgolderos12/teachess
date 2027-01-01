"""The latest months against the ones before, and the sessions of games."""

from dataclasses import replace
from datetime import date

from teachess.patterns.facts import GameFacts
from teachess.patterns.trends import compare_periods, months_before, sessions
from tests.test_patterns import build

TODAY = date(2027, 1, 1)
WIN, LOSS = "1-0", "0-1"


def game(game_id: int, played_at: str, result: str = WIN, **extra: str) -> GameFacts:
    termination = "alice won by resignation" if result == WIN else "bob won on time"
    return build(
        game_id, result=result, played_at=played_at, **{"termination": termination, **extra}
    )


def newest_first(*games: GameFacts) -> list[GameFacts]:
    return list(reversed(games))


def test_months_before_keeps_the_day_when_the_month_has_it() -> None:
    assert months_before(TODAY, 3) == date(2026, 10, 1)
    assert months_before(date(2026, 5, 31), 3) == date(2026, 2, 28)
    assert months_before(date(2027, 3, 15), 12) == date(2026, 3, 15)


def test_periods_split_the_last_six_months_in_two() -> None:
    games = newest_first(
        game(1, "2026-07-01T10:00:00+00:00"),  # the day it starts is already outside
        game(2, "2026-07-02T10:00:00+00:00", LOSS),
        game(3, "2026-10-01T10:00:00+00:00"),
        game(4, "2026-10-02T10:00:00+00:00"),
        build(5, played_at="2026-12-31", losses={11: 45.0}),
    )
    periods = compare_periods(games, TODAY)
    previous, recent = periods["previous"], periods["recent"]
    assert periods["time_class"] == "rapid"
    assert previous["record"]["games"] == 2 and previous["record"]["wins"] == 1
    assert previous["time_losses_pct"] == 100.0
    assert previous["blunders_per_game"] == 0
    assert recent["record"]["games"] == 2 and recent["blunders_per_game"] == 0.5
    assert recent["rating"] == 1000
    assert recent["time_losses_pct"] == 0.0


def test_after_a_break_it_compares_with_the_last_months_played() -> None:
    old = [game(i, f"2025-03-{i:02}T10:00:00+00:00") for i in range(1, 11)]
    stray = game(11, "2026-08-01T10:00:00+00:00", LOSS)  # one game says nothing
    now = game(12, "2026-12-30T10:00:00+00:00")
    periods = compare_periods(newest_first(*old, stray, now), TODAY)
    assert periods["previous"]["record"]["games"] == 10 and periods["adjacent"] is False
    assert (periods["previous_since"], periods["previous_until"]) == ("2024-12-10", "2025-03-10")
    few = compare_periods(newest_first(*old[:3], stray, now), TODAY)
    assert few["adjacent"] is True and few["previous"]["record"]["games"] == 1


def test_periods_without_games() -> None:
    periods = compare_periods([], TODAY)
    assert periods["time_class"] is None
    assert periods["recent"]["accuracy"] is None and periods["recent"]["record"]["games"] == 0


def test_a_session_ends_after_an_hour_without_games() -> None:
    games = newest_first(
        game(1, "2026-12-30T20:00:00+00:00", LOSS),
        game(2, "2026-12-30T20:20:00+00:00", LOSS),
        game(3, "2026-12-30T21:20:00+00:00"),  # an hour later, still the same one
        game(4, "2026-12-30T22:21:00+00:00"),
        game(5, "2026-12-30T22:40:00+00:00", LOSS),
        game(6, "2026-12-30"),  # without the time there is no telling
        game(7, "2026-12-30T22:41:00+00:00", time_control="1/86400"),  # daily
        game(8, "2025-12-30T22:40:00+00:00"),  # too old
    )
    found = sessions(games, TODAY)
    assert found["count"] == 2 and found["longest"] == 3 and found["avg_games"] == 2.5
    assert [[g["game_id"] for g in s["games"]] for s in found["latest"]] == [[4, 5], [1, 2, 3]]
    assert [row["games"] for row in found["by_position"]] == [2, 2, 1, 0, 0]
    assert found["after_loss"]["games"] == 2 and found["after_loss"]["score_pct"] == 50.0
    assert found["after_win"]["games"] == 1 and found["after_win"]["score_pct"] == 0.0


def test_the_rating_of_a_session_goes_from_before_it_to_its_end() -> None:
    first = replace(game(1, "2026-12-30T20:00:00+00:00"), user_elo=1008, user_elo_before=1000)
    second = replace(game(2, "2026-12-30T20:20:00+00:00"), user_elo=1015, user_elo_before=1008)
    [session] = sessions(newest_first(first, second), TODAY)["latest"]
    assert session["rating_change"] == 15
    unknown = replace(first, user_elo=None, user_elo_before=None)
    assert sessions([unknown], TODAY)["latest"][0]["rating_change"] is None
