"""Chess.com published-data API: a player's monthly archives and just-finished games.

Chess.com regenerates each of its lists on its own schedule, so the monthly archive can miss a
game that another list already has. `_unarchived_games` looks for those.
"""

from collections.abc import Collection, Iterator
from datetime import UTC, datetime
from typing import Any

import httpx

from teachess.ingest import http
from teachess.ingest.models import ImportedGame
from teachess.ingest.pgn_file import (
    FetchResult,
    load_pgn_text,
    parse_games,
    pgn_played_at,
    user_color,
)

BASE_URL = "https://api.chess.com/pub"


LIVE_CLASSES = ("rapid", "blitz", "bullet")


def avatar(client: httpx.Client, username: str) -> str | None:
    """The picture the player chose on Chess.com, if any."""
    profile = http.get(client, f"{BASE_URL}/player/{username.lower()}").json()
    url = profile.get("avatar")
    return url if isinstance(url, str) and url.startswith("https://") else None


def fetch_games(
    client: httpx.Client, username: str, max_games: int, now: datetime | None = None
) -> FetchResult:
    """Newest games first, walking monthly archives backwards until max_games."""
    not_found = f"El usuario «{username}» no existe en Chess.com."
    player_url = f"{BASE_URL}/player/{username.lower()}"
    archives: list[str] = http.get_if_changed(
        client, f"{player_url}/games/archives", not_found_message=not_found
    ).json()["archives"]
    month_url = f"{player_url}/games/{now or datetime.now(UTC):%Y/%m}"

    # The list of months is refreshed late too: the current one is read even if it is missing.
    listed = month_url in archives
    current = _games(client, month_url, optional=not listed)
    recent, by_hand = _unarchived_games(client, player_url, month_url, username, current)

    result = FetchResult(games=by_hand[:max_games])
    for month in _months(client, [*recent, *current], archives, month_url):
        for raw in reversed(month):  # each archive is in chronological order
            if len(result.games) >= max_games:
                return result
            game = _to_imported(raw, username)
            if game is None:
                result.skipped += 1
            else:
                result.games.append(game)
    return result


def history(
    client: httpx.Client, username: str, done: Collection[str], known: Collection[str]
) -> Iterator[tuple[str | None, list[ImportedGame]]]:
    """Every month not in `done`, newest first, with its games that are not `known` (their ids).

    The name of the month comes along if it can no longer change: the two newest ones may.
    """
    archives: list[str] = http.get_if_changed(
        client, f"{BASE_URL}/player/{username.lower()}/games/archives"
    ).json()["archives"]
    for age, url in enumerate(reversed(archives)):
        if url in done:
            continue
        month = http.get(client, url).json()["games"]
        games = [
            game
            for raw in sorted(month, key=_end_time, reverse=True)
            if _external_id(raw) not in known and (game := _to_imported(raw, username))
        ]
        yield url if age >= 2 else None, games


def _external_id(raw: dict[str, Any]) -> str:
    return str(raw.get("url") or "").rstrip("/").split("/game/", 1)[-1]


def _months(
    client: httpx.Client, current: list[dict[str, Any]], archives: list[str], month_url: str
) -> Iterator[list[dict[str, Any]]]:
    """The current month and then the older ones, each downloaded only when it is reached."""
    yield sorted(current, key=_end_time)
    for url in reversed(archives):
        if url != month_url:
            yield _games(client, url)


def _games(client: httpx.Client, url: str, *, optional: bool = False) -> list[dict[str, Any]]:
    try:
        games: list[dict[str, Any]] = http.get_if_changed(client, url).json()["games"]
    except http.IngestError:
        if optional:
            return []
        raise
    return games


def _end_time(raw: dict[str, Any]) -> int:
    return int(raw.get("end_time") or 0)


def _unarchived_games(
    client: httpx.Client,
    player_url: str,
    month_url: str,
    username: str,
    archived: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[ImportedGame]]:
    """Games newer than the monthly archive, which can take more than 20 minutes to add them.

    The month's PGN and the player's ratings tell that there is one, and at which time control;
    the list of games at that time control has it whole. A game that only the PGN has comes
    second, as imported by hand (the PGN lacks its id): once archived, both become one.
    Failing here is not an error: those games will come in a later sync.
    """
    newest = max(map(_end_time, archived), default=0)
    from_pgn = _newer_in_pgn(client, f"{month_url}/pgn", username, newest)
    controls = [game.time_control for game in from_pgn]
    controls += _controls_played_since(client, f"{player_url}/stats", archived)

    found: list[dict[str, Any]] = []
    for control in dict.fromkeys(controls):
        base, _, increment = (control or "").partition("+")
        if not base.isdecimal():  # daily games ("1/86400") have no such list
            continue
        url = f"{player_url}/games/live/{base}/{increment or 0}"
        found += [g for g in _games(client, url, optional=True) if _end_time(g) > newest]

    ends = {datetime.fromtimestamp(_end_time(g), UTC).isoformat(timespec="seconds") for g in found}
    return found, [game for game in from_pgn if game.played_at not in ends]


def _newer_in_pgn(client: httpx.Client, url: str, username: str, newest: int) -> list[ImportedGame]:
    """Games of the month's PGN (newest first) that ended after `newest`."""
    try:
        text = http.get_if_changed(client, url).text
    except http.IngestError:
        return []
    since = datetime.fromtimestamp(newest, UTC).isoformat(timespec="seconds")
    newer: list[ImportedGame] = []
    for parsed in parse_games(text):
        if parsed is None:  # a variant
            continue
        played_at = pgn_played_at(parsed)
        if not played_at or "T" not in played_at or played_at <= since:
            break
        newer += load_pgn_text(str(parsed), username).games
    return newer


def _controls_played_since(
    client: httpx.Client, url: str, archived: list[dict[str, Any]]
) -> list[str]:
    """Usual time control of each speed whose rating changed after its last archived game."""
    try:
        stats = http.get_if_changed(client, url).json()
    except http.IngestError:
        return []
    controls: list[str] = []
    for speed in LIVE_CLASSES:
        played = [g for g in archived if g.get("time_class") == speed and g.get("rated", True)]
        if not played:
            continue
        last = max(played, key=_end_time)
        rated_at = stats.get(f"chess_{speed}", {}).get("last", {}).get("date", 0)
        if rated_at > _end_time(last) and last.get("time_control"):
            controls.append(last["time_control"])
    return controls


def _to_imported(raw: dict[str, Any], username: str) -> ImportedGame | None:
    if raw.get("rules") != "chess" or not raw.get("pgn") or not raw.get("url"):
        return None
    parsed = next(parse_games(raw["pgn"]), None)
    if parsed is None:
        return None
    side = user_color(parsed, username)
    if side is None:
        return None
    end_time = raw.get("end_time")
    return ImportedGame(
        platform="chesscom",
        external_id=_external_id(raw),
        username=username,
        user_color=side,
        white=parsed.headers.get("White", "?"),
        black=parsed.headers.get("Black", "?"),
        result=parsed.headers.get("Result", "*"),
        time_control=raw.get("time_control"),
        played_at=(
            datetime.fromtimestamp(end_time, UTC).isoformat(timespec="seconds")
            if end_time
            else None
        ),
        url=raw["url"],
        pgn=str(parsed),
        rated=rated if isinstance(rated := raw.get("rated"), bool) else None,
    )
