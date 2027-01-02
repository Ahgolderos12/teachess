"""SyncService scheduling, with a job manager that runs jobs inline."""

import threading
from typing import Any

import pytest

from teachess.api import sync as sync_module
from teachess.api.jobs import JobError, JobManager, Progress
from teachess.api.sync import SyncBusyError, SyncService
from tests.test_api import InlineExecutor


def test_periodic_sync_runs_at_startup_and_then_every_interval(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(sync_module, "STARTUP_DELAY_SECONDS", 0.01)
    runs = threading.Semaphore(0)

    def run(progress: Progress) -> dict[str, Any]:
        runs.release()
        return {"new": 0}

    service = SyncService(JobManager(InlineExecutor()), run, interval_seconds=0.02)  # type: ignore[arg-type]
    service.start()
    try:
        assert runs.acquire(timeout=2) and runs.acquire(timeout=2)  # startup + one interval
        status = service.status()
        assert status["job"]["status"] == "done" and status["next_run_at"] is not None
    finally:
        service.stop()


def test_manual_sync_is_refused_while_one_is_running() -> None:
    release = threading.Event()

    def slow(progress: Progress) -> dict[str, Any]:
        release.wait(2)
        return {}

    service = SyncService(JobManager(), slow, interval_seconds=0)
    service.trigger()
    with pytest.raises(SyncBusyError):
        service.trigger()
    release.set()


def test_disabled_sync_never_starts_a_thread() -> None:
    service = SyncService(JobManager(), lambda _: {}, interval_seconds=0, has_players=lambda: False)
    service.start()
    assert service.status()["configured"] is False
    with pytest.raises(RuntimeError):
        service.trigger()


class Watched:
    """A service with a clock that the test moves, whose syncs return what the test says."""

    def __init__(self) -> None:
        self.now = 1_000.0
        self.new = 0
        self.fails = False
        self.runs = 0
        self.service = SyncService(
            JobManager(InlineExecutor()),  # type: ignore[arg-type]
            self._run,
            interval_seconds=6 * 3600,
            clock=lambda: self.now,
        )
        self.service.trigger()

    def _run(self, progress: Progress) -> dict[str, Any]:
        self.runs += 1
        if self.fails:
            raise JobError("sin conexión")
        return {"new": self.new}

    def look(self) -> dict[str, Any]:
        """What the scheduler does with the web open."""
        self.service._start(quiet=True)
        return self.service.status()


def test_quiet_sync_only_shows_when_it_finds_a_game() -> None:
    watched = Watched()
    shown = watched.service.status()["job"]["id"]
    for _ in range(120):  # more than the jobs that are remembered
        status = watched.look()
        assert status["job"]["id"] == shown
    assert status["checked_at"] is not None
    watched.fails = True
    assert watched.look()["job"]["id"] == shown

    watched.fails, watched.new = False, 1
    status = watched.look()
    assert status["job"]["id"] != shown and status["job"]["result"] == {"new": 1}


def test_quiet_sync_clears_the_error_of_the_last_one_shown() -> None:
    watched = Watched()
    watched.fails = True
    watched.service.trigger()
    assert watched.service.status()["job"]["status"] == "error"
    watched.fails = False
    assert watched.look()["job"]["status"] == "done"


def test_asking_for_a_sync_shows_the_quiet_one_under_way() -> None:
    release = threading.Event()

    def slow(progress: Progress) -> dict[str, Any]:
        release.wait(2)
        return {}

    service = SyncService(JobManager(), slow, interval_seconds=3600)
    quiet = service._start(quiet=True)
    assert service.quiet and service.status()["job"] is None
    assert service.trigger()["id"] == quiet["id"]
    assert service.status()["job"]["id"] == quiet["id"] and not service.quiet
    release.set()


def test_web_open_syncs_often_and_closed_seldom(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sync_module, "STARTUP_DELAY_SECONDS", 0.0)
    monkeypatch.setattr(sync_module, "TICK_SECONDS", 0.005)
    watched = Watched()
    service = watched.service
    service.start()

    def runs_after(seconds: float) -> int:
        before = watched.runs
        watched.now += seconds
        threading.Event().wait(0.1)
        return watched.runs - before

    try:
        assert runs_after(400) == 0  # nobody has the web open
        service.watched()
        assert runs_after(0) == 1  # just opened: the last sync is older than five minutes
        service.watched()
        assert runs_after(100) == 0
        service.watched()
        threading.Event().wait(0.02)
        watched.now += 100
        service.watched()
        assert runs_after(101) == 1
        assert runs_after(6 * 3600) == 1
    finally:
        service.stop()
