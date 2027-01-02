"""Background analysis, one game at a time: older games without one, and quick or outdated
ones redone at full depth.

It gives way to whatever the player is waiting for: while a quick analysis runs, the workers
stop before their next position. The game the player has open goes first.
"""

import logging
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from teachess.api.jobs import JobError, JobInterrupted, JobManager, Progress

log = logging.getLogger(__name__)

Work = tuple[int, int]  # game id and depth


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
        outdated: Callable[[], list[Work]],  # what is left, most urgent first
        refine: Callable[[int, int, Callable[[], None]], Any],  # game id, depth, checkpoint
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
        self._failed: set[Work] = set()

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

    @property
    def preferred(self) -> int | None:
        with self._cond:
            return self._preferred

    def failed(self, work: Work) -> bool:
        """It was tried since Teachess opened, and could not be done."""
        with self._cond:
            return work in self._failed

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
        attempted: set[Work] = set()  # never retry a failing game within the same run
        try:
            while (work := self._next(attempted)) is not None:
                attempted.add(work)
                game_id, depth = work
                try:
                    with self._turn():
                        self._refine(game_id, depth, self._checkpoint)
                    refined += 1
                except (JobError, RefineStopped):  # no engine, or shutting down
                    raise
                except Exception:  # noqa: BLE001 - one bad game must not block the rest
                    log.exception("Game %s could not be refined", game_id)
                    with self._cond:
                        self._failed.add(work)
        except RefineStopped:
            self._idle()
        except JobInterrupted:
            raise
        except BaseException:
            self._idle()
            raise
        return {"refined": refined}

    def _idle(self) -> None:
        with self._cond:
            self._active = False

    def _next(self, attempted: set[Work]) -> Work | None:
        """The next game, or None (and no longer active) when nothing is left."""
        while True:
            with self._cond:
                if self._stopped:
                    raise RefineStopped
                self._again = False
            left = [work for work in self._outdated() if work not in attempted]
            with self._cond:
                self._remaining = len(left)
                if left:
                    return next((work for work in left if work[0] == self._preferred), left[0])
                if not self._again:
                    self._active = False
                    return None
