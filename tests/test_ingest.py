from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest

from teachess.db import repository as repo
from teachess.ingest import chesscom, http, lichess
from teachess.ingest.pgn_file import FetchResult, load_pgn_file

FIXTURES = Path(__file__).parent / "fixtures"
LICHESS_PGN = (FIXTURES / "lichess_alice.pgn").read_text(encoding="utf-8")


# --- shared HTTP helper -------------------------------------------------------


def test_get_retries_once_after_rate_limit() -> None:
    calls: list[str] = []
    waits: list[float] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.headers["User-Agent"])
        return httpx.Response(429 if len(calls) == 1 else 200, text="ok")

    client = http.make_client(transport=httpx.MockTransport(handler))
    response = http.get(client, "https://example.org/x", sleep=waits.append)
    assert response.text == "ok"
    assert waits == [http.RATE_LIMIT_WAIT_SECONDS]
    assert calls[0].startswith("teachess/")


def test_get_maps_404_to_ingest_error() -> None:
    client = http.make_client(transport=httpx.MockTransport(lambda r: httpx.Response(404)))
    with pytest.raises(http.IngestError, match="no existe"):
        http.get(client, "https://example.org/x", not_found_message="no existe")


def test_get_maps_network_error_to_ingest_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("boom", request=request)

    client = http.make_client(transport=httpx.MockTransport(handler))
    with pytest.raises(http.IngestError, match="No se pudo conectar"):
        http.get(client, "https://example.org/x")


def test_get_if_changed_reuses_the_answer_the_server_says_is_current() -> None:
    asked: list[str | None] = []
    current = ["one"]

    def handler(request: httpx.Request) -> httpx.Response:
        known = request.headers.get("If-None-Match")
        asked.append(known)
        if known == current[0]:
            return httpx.Response(304)
        return httpx.Response(200, text=current[0], headers={"ETag": current[0]})

    client = http.make_client(transport=httpx.MockTransport(handler))
    url = "https://example.org/etag"
    assert [http.get_if_changed(client, url).text for _ in range(2)] == ["one", "one"]
    current[0] = "two"
    assert http.get_if_changed(client, url).text == "two"
    assert asked == [None, "one", "one"]


# --- Lichess -------------------------------------------------------------------


def test_lichess_fetch_parses_valid_games_and_skips_others() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, text=LICHESS_PGN)

    client = http.make_client(transport=httpx.MockTransport(handler))
    result = lichess.fetch_games(client, "alice", max_games=10)

    request = seen[0]
    assert request.url.path == "/api/games/user/alice"
    assert request.url.params["max"] == "10"
    assert request.url.params["clocks"] == "true"
    assert request.headers["Accept"] == "application/x-chess-pgn"

    assert [g.external_id for g in result.games] == ["AbCd1234", "EfGh5678"]
    assert result.skipped == 2  # illegal move + atomic variant
    first, second = result.games
    assert first.user_color == "white"
    assert first.played_at == "2026-10-01T10:00:00+00:00"
    assert first.url == "https://lichess.org/AbCd1234"
    assert "[%clk 0:09:45]" in first.pgn
    assert second.user_color == "black"
    assert second.result == "0-1"


# --- Chess.com -----------------------------------------------------------------

SCHOLAR_PGN = (
    '[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n\n'
    "1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0\n"
)
FOOLS_PGN = '[White "Dave"]\n[Black "Alice"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1\n'


def chesscom_game(game_id: int, pgn: str, *, rules: str = "chess") -> dict[str, object]:
    return {
        "url": f"https://www.chess.com/game/live/{game_id}",
        "pgn": pgn,
        "time_control": "600",
        "end_time": 1_790_000_000 + game_id,
        "rules": rules,
    }


def test_chesscom_walks_archives_newest_first_until_max() -> None:
    base = "https://api.chess.com/pub/player/alice/games"
    pages = {
        "/pub/player/alice/games/archives": {"archives": [f"{base}/2026/09", f"{base}/2026/10"]},
        "/pub/player/alice/games/2026/10": {
            "games": [
                chesscom_game(3, SCHOLAR_PGN),
                chesscom_game(4, FOOLS_PGN, rules="chess960"),
                chesscom_game(5, FOOLS_PGN),
            ]
        },
        "/pub/player/alice/games/2026/09": {
            "games": [chesscom_game(1, SCHOLAR_PGN), chesscom_game(2, SCHOLAR_PGN)]
        },
    }
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested.append(request.url.path)
        page = pages.get(request.url.path)
        return httpx.Response(200, json=page) if page else httpx.Response(404)

    client = http.make_client(transport=httpx.MockTransport(handler))
    result = chesscom.fetch_games(client, "Alice", max_games=3)

    assert [g.external_id for g in result.games] == ["live/5", "live/3", "live/2"]
    assert result.skipped == 1
    assert [g.user_color for g in result.games] == ["black", "white", "white"]
    assert result.games[0].played_at == "2026-09-21T14:13:25+00:00"
    assert result.games[0].time_control == "600"
    assert requested[0].endswith("/archives")


NOW = datetime(2026, 10, 30, tzinfo=UTC)
MONTH = "/pub/player/alice/games/2026/10"
LIVE = "/pub/player/alice/games/live/600/0"


def chesscom_pgn(game_id: int, pgn: str) -> str:
    """The game as the month's PGN has it: with its end time, without its id."""
    end = datetime.fromtimestamp(1_790_000_000 + game_id, UTC)
    return f'[EndDate "{end:%Y.%m.%d}"]\n[EndTime "{end:%H:%M:%S}"]\n[TimeControl "600"]\n{pgn}'


def fetch_from(pages: dict[str, object], max_games: int = 10) -> tuple[FetchResult, list[str]]:
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested.append(request.url.path)
        page = pages.get(request.url.path)
        if page is None:
            return httpx.Response(404)
        if isinstance(page, str):
            return httpx.Response(200, text=page)
        return httpx.Response(200, json=page)

    client = http.make_client(transport=httpx.MockTransport(handler))
    return chesscom.fetch_games(client, "Alice", max_games, now=NOW), requested


def late_archive() -> dict[str, object]:
    """Game 1 is in the monthly archive; game 2, just played, is not."""
    archived = {**chesscom_game(1, SCHOLAR_PGN), "time_class": "rapid"}
    return {
        "/pub/player/alice/games/archives": {"archives": [f"https://api.chess.com{MONTH}"]},
        MONTH: {"games": [archived]},
        LIVE: {"games": [chesscom_game(1, SCHOLAR_PGN), chesscom_game(2, FOOLS_PGN)]},
    }


def test_chesscom_finds_a_game_the_month_lacks_through_its_pgn() -> None:
    pages = late_archive()
    pages[f"{MONTH}/pgn"] = chesscom_pgn(2, FOOLS_PGN) + "\n" + chesscom_pgn(1, SCHOLAR_PGN)
    result, _ = fetch_from(pages)
    assert [(g.platform, g.external_id) for g in result.games] == [
        ("chesscom", "live/2"),
        ("chesscom", "live/1"),
    ]


def test_chesscom_finds_a_game_the_month_lacks_through_the_rating() -> None:
    pages = late_archive()
    pages["/pub/player/alice/stats"] = {"chess_rapid": {"last": {"date": 1_790_000_002}}}
    result, _ = fetch_from(pages)
    assert [g.external_id for g in result.games] == ["live/2", "live/1"]


def test_chesscom_game_only_in_the_pgn_becomes_one_when_published() -> None:
    pages = late_archive()
    pages[f"{MONTH}/pgn"] = chesscom_pgn(2, FOOLS_PGN) + "\n" + chesscom_pgn(1, SCHOLAR_PGN)
    del pages[LIVE]
    early, _ = fetch_from(pages)
    assert [g.platform for g in early.games] == ["pgn", "chesscom"]
    assert early.games[0].played_at == "2026-09-21T14:13:22+00:00"

    pages[MONTH] = {"games": [chesscom_game(1, SCHOLAR_PGN), chesscom_game(2, FOOLS_PGN)]}
    published, _ = fetch_from(pages)
    with closing(repo.connect(":memory:")) as conn:
        assert [repo.insert_game(conn, g) for g in early.games] == [True, True]
        assert [repo.insert_game(conn, g) for g in published.games] == [False, False]
        assert {g.game.external_id for g in repo.list_games(conn)} == {"live/1", "live/2"}


def test_chesscom_up_to_date_month_does_not_download_the_long_list() -> None:
    pages = late_archive()
    pages[f"{MONTH}/pgn"] = chesscom_pgn(1, SCHOLAR_PGN)
    pages["/pub/player/alice/stats"] = {"chess_rapid": {"last": {"date": 1_790_000_001}}}
    result, requested = fetch_from(pages)
    assert [g.external_id for g in result.games] == ["live/1"]
    assert LIVE not in requested


def test_chesscom_reads_the_current_month_before_it_is_listed() -> None:
    pages = late_archive()
    pages["/pub/player/alice/games/archives"] = {"archives": []}
    result, _ = fetch_from(pages)
    assert [g.external_id for g in result.games] == ["live/1"]


def test_chesscom_unknown_user() -> None:
    client = http.make_client(transport=httpx.MockTransport(lambda r: httpx.Response(404)))
    with pytest.raises(http.IngestError, match="Chess.com"):
        chesscom.fetch_games(client, "nobody", max_games=5)


# --- local PGN file ------------------------------------------------------------


def test_pgn_file_matches_user_by_name(tmp_path: Path) -> None:
    path = tmp_path / "otb.pgn"
    path.write_text(SCHOLAR_PGN + "\n" + FOOLS_PGN, encoding="utf-8")
    result = load_pgn_file(path, "alice")
    assert [g.user_color for g in result.games] == ["white", "black"]
    assert all(g.platform == "pgn" for g in result.games)
    # Same content, same id: re-importing the file must not duplicate games.
    assert load_pgn_file(path, "alice").games[0].external_id == result.games[0].external_id


def test_pgn_file_color_override_and_unknown_player(tmp_path: Path) -> None:
    path = tmp_path / "otb.pgn"
    path.write_text(SCHOLAR_PGN, encoding="utf-8")
    assert load_pgn_file(path, "zoe").skipped == 1
    forced = load_pgn_file(path, "zoe", color="black")
    assert forced.games[0].user_color == "black"


def test_pgn_name_wins_over_color_and_own_account_over_typed_name(tmp_path: Path) -> None:
    path = tmp_path / "live.pgn"
    path.write_text(SCHOLAR_PGN, encoding="utf-8")
    assert load_pgn_file(path, "alice", color="black").games[0].user_color == "white"
    game = load_pgn_file(path, "Bob", color="black", own_names=["ALICE"]).games[0]
    assert (game.username, game.user_color) == ("ALICE", "white")
    # None of the player's accounts is in the game: the typed name counts.
    assert load_pgn_file(path, "Bob", own_names=["zoe"]).games[0].user_color == "black"


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        ('[Date "2026.12.30"]', "2026-12-30"),
        (
            '[UTCDate "2026.12.30"]\n[UTCTime "16:20:00"]\n[EndDate "2026.12.30"]\n'
            '[EndTime "16:33:10 GMT+0000"]',
            "2026-12-30T16:33:10+00:00",
        ),
        ('[UTCDate "2026.12.30"]\n[UTCTime "16:20:00"]', "2026-12-30T16:20:00+00:00"),
        ('[Date "2026.12.30"]\n[EndTime "8:33:10 PST"]', "2026-12-30"),
        ('[Date "2026.??.??"]\n[EndTime "8:33:10"]', None),
    ],
)
def test_pgn_time_is_used_only_when_it_is_known(
    tmp_path: Path, headers: str, expected: str | None
) -> None:
    path = tmp_path / "game.pgn"
    path.write_text(f"{headers}\n{SCHOLAR_PGN}", encoding="utf-8")
    assert load_pgn_file(path, "alice").games[0].played_at == expected
