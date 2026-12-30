"""Automatic sync: import the player's new games and analyse them, periodically.

Runs as an ordinary background job (so the web can follow its progress) at startup and then
every `interval` seconds while `teachess serve` is running. Only one sync runs at a time.

While somebody has the web open it also looks every few minutes, quietly: the web only hears of
such a sync if it finds a new game (`announce`).
"""

import logging
import threading
import time
from collections.abc import Callable
from typing import Any

from teachess.api.jobs import JobFunction, JobManager

log = logging.getLogger(__name__)

STARTUP_DELAY_SECONDS = 5.0  # let the server finish starting before the first sync
WATCHED_INTERVAL_SECONDS = 300.0  # between syncs while the web is open
WATCHED_FOR_SECONDS = 150.0  # an open page asks for the status at least once a minute
TICK_SECONDS = 5.0


class SyncBusyError(RuntimeError):
    pass


class SyncService:
    def __init__(
        self,
        jobs: JobManager,
        run: JobFunction,
        interval_seconds: float,  # 0: no automatic sync (manual only)
        clock: Callable[[], float] = time.time,
        has_players: Callable[[], bool] = lambda: True,  # the player can say who they are later
    ):
        self._jobs = jobs
        self._run = run
        self._interval = interval_seconds
        self._clock = clock
        self._has_players = has_players
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._job_id: str | None = None  # the sync the web shows
        self._shown: dict[str, Any] | None = None  # its last state, once its job is forgotten
        self._quiet_id: str | None = None  # a sync under way that has found nothing yet
        self._checked_at: float | None = None  # last quiet sync that ended well
        self._seen_at: float | None = None
        self._last_run: float | None = None
        self._started_at: float | None = None

    @property
    def configured(self) -> bool:
        return self._has_players()

    def start(self) -> None:
        """Start the periodic sync thread (no-op if disabled)."""
        if self._interval <= 0 or self._thread is not None:
            return
        self._started_at = self._clock()
        self._thread = threading.Thread(target=self._loop, name="sync", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    @property
    def quiet(self) -> bool:
        """Whether the sync under way has not been shown."""
        with self._lock:
            return self._quiet_id is not None

    def watched(self) -> None:
        """Somebody has the web open."""
        with self._lock:
            self._seen_at = self._clock()

    def announce(self) -> None:
        """The sync under way has found something: show it."""
        with self._lock:
            if self._quiet_id:
                self._job_id, self._quiet_id = self._quiet_id, None

    def trigger(self) -> dict[str, Any]:
        """Start a sync now. Raises SyncBusyError if one is already running."""
        return self._start(quiet=False)

    def _start(self, quiet: bool) -> dict[str, Any]:
        if not self.configured:
            raise RuntimeError("Sincronización no configurada.")
        with self._lock:
            self._settle()
            if self._quiet_id:  # already looking: the player who asks now sees that one
                job = self._jobs.get(self._quiet_id)
                if job and not quiet:
                    self._job_id, self._quiet_id = self._quiet_id, None
                    return job
                raise SyncBusyError("Ya hay una sincronización en marcha.")
            current = self._visible_job()
            if current and current["status"] in ("queued", "running"):
                raise SyncBusyError("Ya hay una sincronización en marcha.")
            self._last_run = self._clock()
            # `announce` waits for this lock: by then the id of the job is known.
            job = self._jobs.submit("sync", self._run)
            if quiet:
                self._quiet_id = job["id"]
            else:
                self._job_id = job["id"]
        return job

    def _settle(self) -> None:
        """Forget a quiet sync that has ended, unless it has news or the last one shown failed."""
        job = self._jobs.get(self._quiet_id) if self._quiet_id else None
        if job is None or job["status"] in ("queued", "running"):
            return
        if job["status"] == "done":
            self._checked_at = job["created_at"]
            shown = self._visible_job()
            news = bool(job["result"] and job["result"].get("new"))
            if news or shown is None or shown["status"] == "error":
                self._job_id = job["id"]
        self._quiet_id = None

    def _visible_job(self) -> dict[str, Any] | None:
        job = self._jobs.get(self._job_id) if self._job_id else None
        self._shown = job or self._shown
        return self._shown

    def _is_watched(self) -> bool:
        return self._seen_at is not None and self._clock() - self._seen_at < WATCHED_FOR_SECONDS

    def _next_run(self) -> float | None:
        if self._started_at is None:
            return None
        if self._last_run is None:
            return self._started_at + STARTUP_DELAY_SECONDS
        watched = self._is_watched()
        wait = min(self._interval, WATCHED_INTERVAL_SECONDS) if watched else self._interval
        return self._last_run + wait

    def status(self) -> dict[str, Any]:
        with self._lock:
            self._settle()
            job = self._visible_job()
            next_run = self._next_run()
            checked_at = self._checked_at
        return {
            "configured": self.configured,
            "interval_hours": round(self._interval / 3600, 2) if self._interval > 0 else None,
            "next_run_at": next_run,
            "checked_at": checked_at,
            "job": job,
        }

    def _loop(self) -> None:
        while not self._stop.wait(self.tick()):
            pass

    def tick(self) -> float:
        """Start a sync if one is due. Returns the seconds to wait before asking again."""
        with self._lock:
            if self._started_at is None:
                self._started_at = self._clock()
            wait = (self._next_run() or 0) - self._clock()
            first = self._last_run is None
            quiet = not first and self._is_watched()
        if wait > 0:
            return min(wait, TICK_SECONDS)
        try:
            if self.configured:
                self._start(quiet)
        except SyncBusyError:
            pass  # a manual sync is already running: that counts
        except Exception:  # noqa: BLE001 - the scheduler must survive anything
            log.exception("Automatic sync could not start")
        with self._lock:
            self._last_run = self._clock()
        return 0
