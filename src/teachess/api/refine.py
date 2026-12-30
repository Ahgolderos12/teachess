"""Background refinement: redo quick or outdated analyses at full depth, one game at a time.

It gives way to whatever the player is waiting for: while a quick analysis runs, the workers
stop before their next position. The game the player has open goes first.
"""

import logging
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from teachess.api.jobs import JobError, JobManager, Progress

log = logging.getLogger(__name__)


class RefineStopped(Exception):
    """Raised inside the workers when the server is shutting down."""


class Processor:
    """Who may use the engine's processors. Shared by every account of a published Teachess."""

    def __init__(self) -> None:
        self.cond = threading.Condition()
        self.foreground = 0  # analyses somebody is waiting for
        self.refining = False  # one background refinement at a time

    @contextmanager
    def paused(self) -> Iterator[None]:
        """Hold the background work while an analysis the player waits for runs."""
        with self.cond:
            self.foreground += 1
        try:
            yield
        finally:
            with self.cond:
                self.foreground -= 1
                self.cond.notify_all()


class Refiner:
    def __init__(
        self,
        jobs: JobManager,
        outdated: Callable[[], list[int]],  # games to refine, most recent first
        refine: Callable[[int, Callable[[], None]], Any],  # game id, checkpoint
        processor: Processor | None = None,
    ):
        self._jobs = jobs
        self._outdated = outdated
        self._refine = refine
        self._processor = processor or Processor()
        self._cond = self._processor.cond
        self._stopped = False
        self._active = False
        self._again = False  # games were added while the job was finishing
        self._preferred: int | None = None
        self._remaining = 0

    def start(self) -> None:
        """Refine everything outstanding. No-op if already on it."""
        with self._cond:
            if self._stopped:
                return
            if self._active:
                self._again = True
                return
            self._active = True
        self._jobs.submit("refine", self._run)

    def prefer(self, game_id: int) -> None:
        """The player is looking at this game: refine it next."""
        with self._cond:
            self._preferred = game_id

    def stop(self) -> None:
        with self._cond:
            self._stopped = True
            self._cond.notify_all()

    @contextmanager
    def paused(self) -> Iterator[None]:
        """Leave the processor to an analysis the player is waiting for."""
        with self._processor.paused():
            yield

    def remaining(self) -> int:
        """Games still to refine; 0 when idle."""
        with self._cond:
            return max(1, self._remaining) if self._active else 0  # 1: about to look

    def _checkpoint(self) -> None:
        with self._cond:
            self._cond.wait_for(lambda: self._stopped or self._processor.foreground == 0)
            if self._stopped:
                raise RefineStopped

    @contextmanager
    def _turn(self) -> Iterator[None]:
        with self._cond:
            self._cond.wait_for(lambda: self._stopped or not self._processor.refining)
            if self._stopped:
                raise RefineStopped
            self._processor.refining = True
        try:
            yield
        finally:
            with self._cond:
                self._processor.refining = False
                self._cond.notify_all()

    def _run(self, _: Progress) -> dict[str, Any]:
        refined = 0
        attempted: set[int] = set()  # never retry a failing game within the same run
        try:
            while (game_id := self._next(attempted)) is not None:
                attempted.add(game_id)
                try:
                    with self._turn():
                        self._refine(game_id, self._checkpoint)
                    refined += 1
                except (JobError, RefineStopped):  # no engine, or shutting down
                    raise
                except Exception:  # noqa: BLE001 - one bad game must not block the rest
                    log.exception("Game %s could not be refined", game_id)
        except RefineStopped:
            self._idle()
        except BaseException:
            self._idle()
            raise
        return {"refined": refined}

    def _idle(self) -> None:
        with self._cond:
            self._active = False

    def _next(self, attempted: set[int]) -> int | None:
        """The next game, or None (and no longer active) when nothing is left."""
        while True:
            with self._cond:
                if self._stopped:
                    raise RefineStopped
                self._again = False
            ids = [i for i in self._outdated() if i not in attempted]
            with self._cond:
                self._remaining = len(ids)
                if ids:
                    return self._preferred if self._preferred in ids else ids[0]
                if not self._again:
                    self._active = False
                    return None
