"""The background refinement gives way to the player and never loses or repeats a game."""

import threading
from collections.abc import Callable, Iterator

import pytest

from teachess.api.jobs import JobManager
from teachess.api.refine import Refiner

WAIT = 5


@pytest.fixture
def jobs() -> Iterator[JobManager]:
    manager = JobManager()
    yield manager
    manager.shutdown()


def test_the_open_game_goes_first_and_new_ones_are_picked_up(jobs: JobManager) -> None:
    todo = [3, 2, 1]
    order: list[int] = []
    done = threading.Event()

    def refine(game_id: int, _depth: int, _: Callable[[], None]) -> None:
        order.append(game_id)
        todo.remove(game_id)
        if game_id == 3:
            todo.append(9)
            refiner.start()  # already running: the same run takes it
        if not todo:
            done.set()

    refiner = Refiner(jobs, lambda: [(i, 18) for i in todo], refine)
    refiner.prefer(1)
    refiner.start()
    assert done.wait(WAIT)
    assert order == [1, 3, 2, 9]


def test_a_failing_game_is_skipped(jobs: JobManager) -> None:
    order: list[int] = []
    done = threading.Event()

    def refine(game_id: int, _depth: int, _: Callable[[], None]) -> None:
        order.append(game_id)
        if game_id == 2:
            raise RuntimeError("engine died")
        done.set()

    refiner = Refiner(jobs, lambda: [(2, 18), (1, 18)], refine)
    refiner.start()
    assert done.wait(WAIT)
    assert order == [2, 1]
    assert refiner.failed((2, 18)) and not refiner.failed((1, 18))


def test_it_waits_while_the_player_waits(jobs: JobManager) -> None:
    reached, passed = threading.Event(), threading.Event()

    def refine(_: int, _depth: int, checkpoint: Callable[[], None]) -> None:
        reached.set()
        checkpoint()
        passed.set()

    refiner = Refiner(jobs, lambda: [(1, 18)], refine)
    with refiner.paused():
        refiner.start()
        assert reached.wait(WAIT)
        assert not passed.wait(0.1)
        assert refiner.remaining() == 1
    assert passed.wait(WAIT)


def test_stopping_interrupts_a_game(jobs: JobManager) -> None:
    reached, finished = threading.Event(), threading.Event()

    def refine(_: int, _depth: int, checkpoint: Callable[[], None]) -> None:
        reached.set()
        try:
            checkpoint()
        finally:
            finished.set()

    refiner = Refiner(jobs, lambda: [(1, 18)], refine)
    with refiner.paused():
        refiner.start()
        assert reached.wait(WAIT)
        refiner.stop()
        assert finished.wait(WAIT)
