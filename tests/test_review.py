from datetime import date, timedelta

from teachess.training.review import INTERVALS, Attempt, next_review

DAY = date(2026, 12, 29)


def attempts(*results: tuple[int, bool]) -> list[Attempt]:
    return [Attempt(1, 6, DAY + timedelta(days=offset), solved) for offset, solved in results]


def after(days: int) -> date:
    return DAY + timedelta(days=days)


def test_solved_at_the_first_try_never_comes_back() -> None:
    assert next_review(attempts((0, True))) is None
    assert next_review([]) is None


def test_failed_exercise_comes_back_at_growing_intervals_until_learned() -> None:
    first, second, third = INTERVALS
    history = [(0, False)]
    assert next_review(attempts(*history)) == after(first)
    history.append((first, True))
    assert next_review(attempts(*history)) == after(first + second)
    history.append((first + second, True))
    assert next_review(attempts(*history)) == after(first + second + third)
    history.append((first + second + third, True))
    assert next_review(attempts(*history)) is None


def test_failing_a_review_starts_over() -> None:
    history = attempts((0, False), (2, True), (9, False))
    assert next_review(history) == after(9 + INTERVALS[0])
    assert next_review(reversed(history)) == after(9 + INTERVALS[0])  # order does not matter
