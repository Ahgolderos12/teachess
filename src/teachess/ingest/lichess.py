"""Lichess games export: GET /api/games/user/{username} (PGN, newest first)."""

import re
from collections.abc import Collection, Iterator
from datetime import UTC, datetime

import httpx

from teachess.ingest import http
from teachess.ingest.models import ImportedGame, rated_from_event
from teachess.ingest.pgn_file import FetchResult, parse_games, pgn_date, user_color

BASE_URL = "https://lichess.org"
PAGE = 200  # games asked for at a time: about ten seconds at the speed Lichess sends them
_START = re.compile(r'\[UTCDate "([\d.]+)"\]\s*\[UTCTime "([\d:]+)"\]')


def fetch_games(client: httpx.Client, username: str, max_games: int) -> FetchResult:
    return _parse(_export(client, username, {"max": max_games}), username)


def history(
    client: httpx.Client, username: str, done: Collection[str], known: Collection[str]
) -> Iterator[tuple[str, list[ImportedGame]]]:
    """The games in pages, newest first, going on from the oldest moment in `done`."""
    until = min(map(int, done), default=None)
    while True:
        params = {"max": PAGE} | ({"until": until} if until is not None else {})
        text = _export(client, username, params)
        started = [
            datetime.strptime(" ".join(moment), "%Y.%m.%d %H:%M:%S").replace(tzinfo=UTC)
            for moment in _START.findall(text)
        ]
        if not started:
            return
        # Up to the end of that second: a game may come twice, but none is missed.
        oldest = int(min(started).timestamp()) * 1000 + 999
        if until is not None and oldest >= until:
            return
        until = oldest
        yield str(until), [g for g in _parse(text, username).games if g.external_id not in known]
        if len(started) < PAGE:
            return


def _export(client: httpx.Client, username: str, params: dict[str, int]) -> str:
    return http.get(
        client,
        f"{BASE_URL}/api/games/user/{username}",
        params={
            **params,
            "clocks": "true",
            "opening": "true",
            "finished": "true",
            "sort": "dateDesc",
        },
        headers={"Accept": "application/x-chess-pgn"},
        not_found_message=f"El usuario «{username}» no existe en Lichess.",
    ).text


def _parse(text: str, username: str) -> FetchResult:
    result = FetchResult()
    for game in parse_games(text):
        side = user_color(game, username) if game else None
        site = game.headers.get("Site", "") if game else ""
        if game is None or side is None or not site:
            result.skipped += 1
            continue
        result.games.append(
            ImportedGame(
                platform="lichess",
                external_id=site.rstrip("/").rsplit("/", 1)[-1],
                username=username,
                user_color=side,
                white=game.headers.get("White", "?"),
                black=game.headers.get("Black", "?"),
                result=game.headers.get("Result", "*"),
                time_control=game.headers.get("TimeControl"),
                played_at=_played_at(pgn_date(game), game.headers.get("UTCTime")),
                url=site,
                pgn=str(game),
                rated=rated_from_event(game.headers.get("Event", "")),
            )
        )
    return result


def _played_at(date: str | None, time: str | None) -> str | None:
    if date is None:
        return None
    return f"{date}T{time}+00:00" if time else date
