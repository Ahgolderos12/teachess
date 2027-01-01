from dataclasses import replace
from datetime import date, timedelta

import chess

from teachess.db.repository import StoredGame
from teachess.engine.analysis import analyse_game
from teachess.ingest.models import ImportedGame
from teachess.patterns.facts import GameFacts, build_game_facts
from teachess.training.review import Attempt
from teachess.training.today import DAILY_EXERCISES, exercises, game_exercises, today
from tests.fakes import SCHOLAR_PGN, ScriptedEngine, read

DAY = date(2026, 12, 29)


def scholar_facts(game_id: int = 1, color: str = "black", analysed: bool = True) -> GameFacts:
    game = ImportedGame(
        platform="lichess",
        external_id=str(game_id),
        username="alice",
        user_color=color,  # type: ignore[arg-type]
        white="alice" if color == "white" else "Bob",
        black="Bob" if color == "white" else "alice",
        result="1-0",
        time_control="600",
        played_at="2026-10-01T10:00:00+00:00",
        url=None,
        pgn=SCHOLAR_PGN,
    )
    stored = StoredGame(game_id, game, "2026-10-01", 10 if analysed else None)
    moves = analyse_game(read(SCHOLAR_PGN), ScriptedEngine(), 10) if analysed else None
    return build_game_facts(stored, moves)


def played_on(game_id: int, day: str) -> GameFacts:
    facts = scholar_facts(game_id)
    game = replace(facts.stored.game, played_at=f"{day}T10:00:00+00:00")
    return replace(facts, stored=replace(facts.stored, game=game))


def test_exercise_is_the_players_own_mistake() -> None:
    [exercise] = exercises([scholar_facts()], DAY, None)
    assert exercise["id"] == "1-6" and exercise["opponent"] == "Bob"
    assert exercise["label"] == "3..."
    assert (exercise["played_san"], exercise["best_san"]) == ("Nf6", "g6")
    assert exercise["color"] == "black"
    assert exercise["win_after"] == 0.0 < exercise["win_before"]  # from the player's side
    board = chess.Board(exercise["fen"])
    assert board.is_legal(chess.Move.from_uci(exercise["best_uci"]))


def test_rivals_errors_and_small_slips_are_not_exercises() -> None:
    assert exercises([scholar_facts(color="white")], DAY, None) == []


def test_order_is_stable_within_a_day_and_changes_between_days() -> None:
    games = [scholar_facts(i) for i in range(1, 21)]
    first = [e["id"] for e in exercises(games, DAY, None)]
    assert len(first) == DAILY_EXERCISES
    assert first == [e["id"] for e in exercises(list(reversed(games)), DAY, None)]
    assert first != [e["id"] for e in exercises(games, date(2026, 12, 30), None)]


def test_weak_phase_goes_first() -> None:
    games = [scholar_facts(i) for i in range(1, 6)]
    endgame = games[3]
    moves = tuple(replace(um, move=replace(um.move, phase="endgame")) for um in endgame.user_moves)
    games[3] = replace(endgame, user_moves=moves)
    assert exercises(games, DAY, "endgame")[0]["game_id"] == endgame.game_id


def test_mistakes_the_player_could_see_go_before_the_weak_phase() -> None:
    games = [replace(scholar_facts(i), user_elo=1000) for i in range(1, 6)]
    # Game 1: the same mistake, but the punishment is a mate in six. It is the weak phase.
    [um] = [u for u in games[0].user_moves if u.move.ply == 6]
    far = replace(um.move, eval_after=replace(um.move.eval_after, mate=6), phase="endgame")
    games[0] = replace(games[0], user_moves=(replace(um, move=far),))
    found = exercises(games, DAY, "endgame")
    assert [e["level"] for e in found] == ["visible"] * 4 + ["hard"]
    assert found[-1]["game_id"] == 1


def test_failed_exercises_come_back_first_and_solved_ones_do_not() -> None:
    games = [scholar_facts(i) for i in range(1, 6)]
    past = DAY - timedelta(days=2)
    attempts = [Attempt(4, 6, past, False), Attempt(5, 6, past, True), Attempt(3, 6, DAY, False)]
    found = exercises(games, DAY, None, attempts)
    assert [e["game_id"] for e in found[:1]] == [4] and found[0]["review"] is True
    assert {e["game_id"] for e in found[1:]} == {1, 2}
    assert not any(e["review"] for e in found[1:])


def test_reviews_may_be_older_than_the_window_of_new_exercises() -> None:
    games = [played_on(i, f"2026-{12 - i // 10:02}-10") for i in range(1, 31)]  # 30 is the oldest
    attempts = [Attempt(30, 6, DAY - timedelta(days=10), False)]
    found = exercises(games, DAY, None, attempts)
    assert found[0]["game_id"] == 30
    assert all(e["game_id"] <= 20 for e in found[1:])


def test_daily_dose_ends_and_progress_is_reported() -> None:
    games = [scholar_facts(i) for i in range(1, 21)]
    attempts = [Attempt(i, 6, DAY, i > 3) for i in range(1, DAILY_EXERCISES + 1)]
    page = today(games, DAY, attempts)
    assert page["exercises"] == []
    assert page["progress"] == {
        "done": DAILY_EXERCISES,
        "solved": DAILY_EXERCISES - 3,
        "scheduled": 3,
        "next_review": "2026-12-31",
    }


def test_exercise_explains_the_mistake() -> None:
    [exercise] = exercises([scholar_facts()], DAY, None)
    assert exercise["explanation"]["text"] == "Permite mate en una jugada."


def test_week_and_streak_count_the_days_with_answers() -> None:
    days = [timedelta(days=n) for n in (1, 2, 3, 5, 9)]
    attempts = [Attempt(1, 6, DAY - back, back.days != 2) for back in days]
    page = today([], DAY, attempts)
    assert page["streak"] == 3  # not trained yet today: the streak is still alive
    assert [d["done"] for d in page["week"]] == [0, 1, 0, 1, 1, 1, 0]
    assert [d["solved"] for d in page["week"]] == [0, 1, 0, 1, 0, 1, 0]
    assert today([], DAY, [*attempts, Attempt(2, 6, DAY, True)])["streak"] == 4
    assert today([], DAY, attempts[1:])["streak"] == 0


def test_today_without_analysis() -> None:
    page = today([scholar_facts(analysed=False)], DAY)
    assert page["exercises"] == [] and page["focus"]["phase"] is None
    assert page["focus"]["games"] == 0


def test_a_game_can_be_practised_whole_even_if_already_answered() -> None:
    game = scholar_facts()
    [fresh] = game_exercises(game)
    assert fresh["id"] == "1-6" and fresh["review"] is False
    [solved] = game_exercises(game, [Attempt(1, 6, DAY, True)])
    assert solved["review"] is False
    [failed] = game_exercises(game, [Attempt(1, 6, DAY, False), Attempt(2, 6, DAY, False)])
    assert failed["review"] is True
    assert game_exercises(scholar_facts(color="white")) == []
    assert game_exercises(scholar_facts(analysed=False)) == []
