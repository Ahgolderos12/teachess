"""Rating points won or lost in each game."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta

from teachess.db.repository import StoredGame
from teachess.ingest.models import ImportedGame, Platform
from teachess.patterns.ratings import FULL_IMPORT, rating_changes

START = datetime(2026, 11, 1, tzinfo=UTC)


def stored(
    game_id: int,
    hour: int,
    elo: int | None,
    result: str = "1-0",
    *,
    time_control: str | None = "600",
    platform: Platform = "chesscom",
    username: str = "me",
    tags: str = "",
) -> StoredGame:
    elo_tag = f'[WhiteElo "{elo}"]\n' if elo else ""
    game = ImportedGame(
        platform=platform,
        external_id=str(game_id),
        username=username,
        user_color="white",
        white=username,
        black="rival",
        result=result,
        time_control=time_control,
        played_at=(START + timedelta(hours=hour)).isoformat(),
        url=None,
        pgn=f'{elo_tag}{tags}[Result "{result}"]\n\n1. e4 e5 {result}\n',
    )
    return StoredGame(id=game_id, game=game, imported_at=START.isoformat(), analyzed_depth=None)


def test_change_is_the_difference_with_the_previous_game_of_the_class() -> None:
    games = [
        stored(1, 5, 1056),
        stored(2, 4, 1048, "0-1"),
        stored(3, 3, 700, time_control="180"),  # blitz has its own rating
        stored(4, 2, 1055, "1/2-1/2"),
        stored(5, 1, 1055),  # oldest rapid game: unknown
    ]
    assert rating_changes(games) == {1: 8, 2: -7, 4: 0}


def test_players_do_not_mix() -> None:
    games = [stored(1, 2, 1200, username="other"), stored(2, 1, 1000)]
    assert rating_changes(games) == {}


def test_change_that_contradicts_the_result_is_not_shown() -> None:
    games = [stored(1, 3, 1010, "0-1"), stored(2, 2, 990), stored(3, 1, 1000)]
    assert rating_changes(games) == {}


def test_unknown_after_an_import_that_may_have_left_games_out() -> None:
    def history(new_games: int) -> list[StoredGame]:
        # Ids follow the import order: newest first, after the game that was already stored.
        new = [stored(1 + n, 100 - n, 1100 - n) for n in range(1, new_games + 1)]
        return [*new, stored(1, 0, 1000)]

    full = rating_changes(history(FULL_IMPORT))
    assert FULL_IMPORT + 1 not in full and len(full) == FULL_IMPORT - 1
    assert FULL_IMPORT in rating_changes(history(FULL_IMPORT - 1))  # reached the known game


def test_lichess_states_the_change_and_other_pgns_have_none() -> None:
    games = [
        stored(1, 3, 1500, "0-1", platform="lichess", tags='[WhiteRatingDiff "-6"]\n'),
        stored(2, 2, 1495, platform="lichess"),  # casual game
        stored(3, 1, 1000, platform="pgn"),
    ]
    assert rating_changes(games) == {1: -6}


def test_a_complete_history_has_no_gaps() -> None:
    games = [stored(1, 0, 1000), *(stored(100 - h, h, 1000 + h) for h in range(1, 51))]
    assert 99 not in rating_changes(games)
    assert rating_changes(games, {"me"})[99] == 1


def test_casual_games_move_no_rating() -> None:
    casual = stored(2, 2, 1000)
    casual = replace(casual, game=replace(casual.game, rated=False))
    assert rating_changes([stored(1, 3, 1008), casual, stored(3, 1, 1000)]) == {1: 8}


def test_a_casual_game_says_the_rating_before_the_next_one() -> None:
    # Points that no stored game explains appeared between the first game and the casual one.
    casual = stored(2, 2, 1070)
    casual = replace(casual, game=replace(casual.game, rated=False))
    games = [stored(1, 3, 1057, "0-1"), casual, stored(3, 1, 1056)]
    assert rating_changes(games) == {1: -13}
