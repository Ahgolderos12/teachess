"""The player's older games, downloaded once in the background, newest first.

A sync only brings the latest games, to be quick. This walks the rest back to the first one. It
remembers how far it got, so closing Teachess in the middle loses nothing.
"""

import logging
import threading
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from typing import Any

from teachess.api.jobs import JobInterrupted, JobManager, Progress
from teachess.api.services import HttpClientFactory
from teachess.db import repository as repo
from teachess.ingest import chesscom, http, lichess
from teachess.ingest.models import Platform

log = logging.getLogger(__name__)

HISTORY_GAMES = 5000  # per player and platform; more would slow every page down

Players = Callable[[], list[tuple[Platform, str]]]


def _key(platform: Platform, username: str) -> str:
    return f"history:{platform}:{username.casefold()}"


class History:
    def __init__(
        self,
        jobs: JobManager,
        db_path: Path,
        http_client: HttpClientFactory,
        players: Players,
        max_games: int,  # 0: only the latest games
        on_games: Callable[[], None] = lambda: None,  # some have just been stored
    ):
        self._jobs = jobs
        self._db_path = db_path
        self._http_client = http_client
        self._players = players
        self._max_games = max_games
        self._on_games = on_games
        self._lock = threading.Lock()
        self._active = False
        self._stopped = False
        self._found = 0

    def start(self) -> None:
        """Bring what is missing. No-op if already on it or if nothing is."""
        if self._max_games <= 0 or not self._unfinished():
            return
        with self._lock:
            if self._active or self._stopped:
                return
            self._active = True
            self._found = 0
        self._jobs.submit("history", self._run)

    def stop(self) -> None:
        self._stopped = True

    def downloading(self) -> int | None:
        """Older games found so far; None when idle."""
        with self._lock:
            return self._found if self._active else None

    def complete(self) -> set[str]:
        """Players (casefold) of Chess.com with every game downloaded."""
        with closing(repo.connect(self._db_path)) as conn:
            return {
                user.casefold()
                for platform, user in self._players()
                if platform == "chesscom"
                and (repo.get_ui_state(conn, _key(platform, user)) or {}).get("complete")
            }

    def reopen(self, platform: Platform, username: str) -> None:
        """A sync was full: between its games and the stored ones there may be others."""
        with closing(repo.connect(self._db_path)) as conn:
            repo.set_ui_state(conn, _key(platform, username), {"complete": False, "done": []})

    def _unfinished(self) -> list[tuple[Platform, str]]:
        with closing(repo.connect(self._db_path)) as conn:
            return [
                (platform, user)
                for platform, user in self._players()
                if not (repo.get_ui_state(conn, _key(platform, user)) or {}).get("complete")
            ]

    def _run(self, _: Progress) -> dict[str, Any]:
        try:
            for platform, user in self._unfinished():
                try:
                    self._download(platform, user)
                except http.IngestError as exc:  # the next sync tries again
                    log.warning("Older games from %s: %s", platform, exc)
        except JobInterrupted:
            raise
        except BaseException:
            self._idle()
            raise
        self._idle()
        return {"found": self._found}

    def _idle(self) -> None:
        with self._lock:
            self._active = False

    def _download(self, platform: Platform, username: str) -> None:
        key = _key(platform, username)
        with closing(repo.connect(self._db_path)) as conn, self._http_client() as client:
            known = repo.list_external_ids(conn, platform, username)
            done: list[str] = (repo.get_ui_state(conn, key) or {}).get("done", [])
            pages = (chesscom if platform == "chesscom" else lichess).history(
                client, username, done, known
            )
            for name, games in pages:
                if self._stopped:
                    return
                new = 0
                for game in games:
                    if len(known) >= self._max_games:
                        break
                    known.add(game.external_id)
                    new += repo.insert_game(conn, game)
                if name is not None:
                    done.append(name)
                full = len(known) >= self._max_games
                repo.set_ui_state(conn, key, {"complete": full, "done": done})
                with self._lock:
                    self._found += new
                if new:
                    self._on_games()
                if full:
                    return
            repo.set_ui_state(conn, key, {"complete": True, "done": done})
