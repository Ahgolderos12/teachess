"""Ratings by area: the player against the rivals of the same games."""

from dataclasses import replace

from teachess.patterns.facts import GameFacts, SideCounts
from teachess.patterns.skills import skill_ratings
from teachess.patterns.stats import player_stats
from tests.test_patterns import LOST, WON, build

SAME = SideCounts(
    opening_errors=1, blunders=2, chances=2, taken=1, winning=True, converted=True, clock_errors=1
)


def games(count: int, you: SideCounts = SAME, rival: SideCounts = SAME) -> list[GameFacts]:
    return [
        replace(
            build(i),
            sides=(you, rival),
            user_elo=1000,
            user_elo_before=1000,
            opponent_elo_before=1000,
        )
        for i in range(count)
    ]


def areas(facts: list[GameFacts]) -> dict[str, int | None]:
    [row] = skill_ratings(facts)
    return {area["key"]: area["rating"] for area in row["areas"]}


def test_playing_like_the_rivals_gives_the_players_own_rating() -> None:
    assert set(areas(games(20)).values()) == {1000}


def test_each_area_moves_with_its_own_figure_only() -> None:
    better = {
        "openings": replace(SAME, opening_errors=0),
        "blunders": replace(SAME, blunders=1),
        "tactics": replace(SAME, taken=2),
        "clock": replace(SAME, clock_errors=0),
    }
    for key, you in better.items():
        found = areas(games(20, you))
        assert (found.pop(key) or 0) > 1000
        assert set(found.values()) == {1000}
    assert (areas(games(20, replace(SAME, converted=False)))["conversion"] or 0) < 1000


def test_the_same_difference_counts_less_with_fewer_games() -> None:
    you = replace(SAME, blunders=1)
    few, many = areas(games(10, you))["blunders"], areas(games(50, you))["blunders"]
    assert 1000 < (few or 0) < (many or 0)


def test_no_figures_without_enough_data() -> None:
    assert skill_ratings(games(9)) == []
    found = areas(games(20, replace(SAME, clock_errors=None, winning=False, converted=False)))
    assert found["clock"] is None
    assert found["conversion"] is None


def test_sides_are_counted_from_the_analysis() -> None:
    clocks = {ply: 600.0 - ply for ply in range(1, 41)} | {25: 30.0}
    f = build(
        1,
        evals={6: WON, 25: LOST},
        losses={5: 12.0, 6: 40.0, 7: 0.0, 25: 80.0, 26: 15.0},
        clocks=clocks,
        termination="Black won on time",
    )
    assert f.sides is not None
    you, rival = f.sides
    assert you == SideCounts(
        opening_errors=1, blunders=1, chances=1, taken=1, winning=True, converted=False,
        clock_errors=2,  # in time trouble, and the game lost on time
    )  # fmt: skip
    assert (rival.opening_errors, rival.blunders) == (1, 1)
    assert (rival.chances, rival.taken) == (1, 0)
    assert (rival.winning, rival.converted) == (True, True)
    assert rival.clock_errors == 1  # played in a second with plenty of time


def test_statistics_carry_the_skills_and_what_each_game_was_worth() -> None:
    stats = player_stats(games(12))
    assert stats["skills"][0]["games"] == 12
    assert "game_rating" in stats["timeline"][0]
