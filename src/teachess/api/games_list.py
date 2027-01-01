"""Rows of the games list, kept in the database: a game only changes when it is analysed again."""

import hashlib
import sqlite3
import threading
import time
from collections.abc import Collection, Sequence
from functools import lru_cache
from pathlib import Path
from typing import Any

import teachess
from teachess.api import serializers
from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.scoring import average_accuracy
from teachess.patterns.cards import game_card
from teachess.patterns.facts import build_game_facts
from teachess.patterns.ratings import rating_changes
from teachess.patterns.story import MIN_GAMES_FOR_AVERAGE
from teachess.report.builder import build_game_report

# After an update every row has to be made again. The newest ones first; when this time is over,
# the others are shown as they were until the next request.
REFRESH_SECONDS = 1.0
_rows_lock = threading.Lock()


@lru_cache(maxsize=1)
def _code_stamp() -> str:
    """Changes when any code that a row depends on does."""
    root = Path(teachess.__file__).parent
    digest = hashlib.sha1(usedforsecurity=False)
    for folder in ("engine", "patterns", "report", "api"):
        for path in sorted((root / folder).glob("*.py*")):  # compiled in the browser
            digest.update(path.read_bytes())
    return digest.hexdigest()[:12]


def _data_stamp(game: StoredGame, version: int) -> str:
    """Changes when the game or its analysis does."""
    source = f"{game.game}|{game.analyzed_depth}|{version}"
    return hashlib.sha1(source.encode(), usedforsecurity=False).hexdigest()[:16]


def load_games_list(
    conn: sqlite3.Connection, user: str | None, limit: int, complete: Collection[str] = ()
) -> dict[str, Any]:
    """Newest first. The average only makes sense for one player with enough games."""
    stored = repo.list_games(conn, username=user)
    changes = rating_changes(stored, complete)
    favorites = repo.get_favorites(conn)
    count_casual = repo.get_preferences(conn).count_casual
    # Kept apart from the stored rows: these change without the game being analysed again.
    rows = [
        row
        | {
            "rated": game.game.rated,
            "counted": count_casual or game.game.rated is not False,
            "favorite": game.id in favorites,
            "rating_change": changes.get(game.id),
        }
        for game, row in zip(stored[:limit], _load_rows(conn, stored[:limit]), strict=True)
    ]
    return {"games": rows, "average_accuracy": _average(conn, stored)}


def load_badges(conn: sqlite3.Connection, user: str) -> dict[int, dict[str, int]]:
    """The player's notable badges in each analysed game, by game id."""
    games = [g for g in repo.list_games(conn, username=user) if g.analyzed_depth is not None]
    return {
        game.id: row["badges"] for game, row in zip(games, _load_rows(conn, games), strict=True)
    }


def _load_rows(conn: sqlite3.Connection, games: Sequence[StoredGame]) -> list[dict[str, Any]]:
    """The row of each game, made only if it is new or has changed."""
    with _rows_lock:  # several pages ask at once: the first one does the work
        return _refresh_rows(conn, games)


def _refresh_rows(conn: sqlite3.Connection, games: Sequence[StoredGame]) -> list[dict[str, Any]]:
    versions = repo.list_analysis_versions(conn)
    known = repo.get_game_cards(conn)
    started = time.monotonic()
    rows: list[dict[str, Any]] = []
    made: list[tuple[int, str, dict[str, Any]]] = []
    for game in games:
        data = _data_stamp(game, versions.get(game.id, 0))
        stamp = f"{data}:{_code_stamp()}"
        old_stamp, row = known.get(game.id, ("", {}))
        late = time.monotonic() - started > REFRESH_SECONDS
        # A row without the same fields as today's would break the page.
        usable = old_stamp.startswith(f"{data}:") and (not made or made[-1][2].keys() == row.keys())
        if old_stamp != stamp and not (late and usable):
            row = _row(conn, game)
            made.append((game.id, stamp, row))
        rows.append(row)
    if made:
        repo.put_game_cards(conn, made)
    return rows


def _row(conn: sqlite3.Connection, game: StoredGame) -> dict[str, Any]:
    moves = repo.get_move_analysis(conn, game.id) if game.analyzed_depth is not None else []
    report = build_game_report(game, moves) if game.analyzed_depth is not None else None
    return serializers.game_row(game, report) | game_card(build_game_facts(game, moves), moves)


def _average(conn: sqlite3.Connection, games: list[StoredGame]) -> float | None:
    """Mean over the games, like the accuracy in the Progress page."""
    users = {g.game.username for g in games}
    if len(users) != 1:
        return None
    losses = repo.list_user_accuracy_losses(conn, users.pop())
    if len(losses) < MIN_GAMES_FOR_AVERAGE:
        return None
    average = average_accuracy(losses.values())
    return None if average is None else round(average, 1)
