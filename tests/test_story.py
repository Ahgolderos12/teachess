from dataclasses import replace
from typing import Any

from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.analysis import analyse_game
from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import played_loss
from teachess.ingest.models import ImportedGame
from teachess.patterns.facts import build_game_facts
from teachess.patterns.story import game_story
from tests.fakes import SCHOLAR_PGN, ScriptedEngine, ev, read

MOVES = analyse_game(read(SCHOLAR_PGN), ScriptedEngine(), 10)


def imported(color: str = "black", result: str = "1-0") -> ImportedGame:
    return ImportedGame(
        platform="lichess",
        external_id="1",
        username="alice",
        user_color=color,  # type: ignore[arg-type]
        white="alice" if color == "white" else "Bob",
        black="Bob" if color == "white" else "alice",
        result=result,
        time_control="600",
        played_at="2026-10-01T10:00:00+00:00",
        url=None,
        pgn=SCHOLAR_PGN,
    )


def story(
    color: str = "black",
    result: str = "1-0",
    moves: list[MoveAnalysis] = MOVES,
    average: float | None = None,
    **changes: Any,
) -> dict[str, Any]:
    facts = build_game_facts(StoredGame(1, imported(color, result), "2026-10-01", 10), moves)
    return game_story(replace(facts, **changes), moves, average)


def quiet(cp: int) -> list[MoveAnalysis]:
    """The same moves without errors, all with the same evaluation."""
    return [replace(m, eval_before=ev(cp), eval_after=ev(cp), win_loss=0.0) for m in MOVES]


def test_a_loss_is_decided_by_the_players_error() -> None:
    found = story()
    assert found["ply"] == 6
    assert found["text"].startswith(
        "La partida se decidió en 3...Nf6: tu probabilidad de ganar cayó"
    )
    assert found["text"].endswith(" al 0 %.")


def test_a_win_is_decided_by_the_rivals_error() -> None:
    found = story(color="white")
    assert found["ply"] == 6
    assert "3...Nf6 de tu rival: tu probabilidad de ganar subió" in found["text"]
    assert " al 100 %" in found["text"]


def test_a_draw_tells_the_biggest_swing_without_calling_it_decisive() -> None:
    found = story(result="1/2-1/2")
    assert found["ply"] == 6 and found["text"].startswith("El mayor vuelco fue 3...Nf6:")


def test_games_without_a_decisive_error() -> None:
    assert story(moves=quiet(300))["text"].startswith("No hubo un error decisivo: la partida se te")
    assert story("white", moves=quiet(300))["text"].startswith("No hubo un error decisivo: fuiste")
    assert story(result="*", moves=quiet(0))["text"].startswith("Nadie cometió un error grave")
    on_time = story(moves=quiet(-300), termination="time")
    assert on_time["text"].startswith("Perdiste por tiempo en una posición que no estaba perdida")
    assert on_time["ply"] is None
    left = story("white", moves=quiet(-300), termination="abandoned")
    assert left["text"].startswith("Ganaste por abandono sin tener ventaja en el tablero")


def test_the_story_says_how_it_got_there_why_and_how_it_ended() -> None:
    lost = story(average=70.24)
    # White was slightly worse after 2. Qh5; the deciding move came with the opening not over.
    assert lost["before"] == "En plena apertura, mejor (59 %)."
    later = [replace(m, phase="middlegame") if m.ply >= 6 else m for m in MOVES]
    assert story(moves=later)["before"] == "Mejor tras la apertura (59 %)."
    assert lost["why"].startswith("Permite mate en una jugada.")
    assert lost["after"] == "Perdiste por jaque mate en la jugada 4."  # nothing left to tell
    assert lost["average_accuracy"] == 70.2


def test_the_thinking_time_is_told_only_for_the_players_own_move() -> None:
    timed = [replace(m, clock_seconds=600.0 - 10 * m.ply) for m in MOVES]
    assert "La jugaste en 20 s, con 9:00 en el reloj." in story(moves=timed)["why"]
    assert "La jugaste" not in story(color="white", moves=timed)["why"]


def test_accuracy_losses_are_only_the_players(tmp_path: Any) -> None:
    conn = repo.connect(tmp_path / "test.sqlite")
    repo.insert_game(conn, imported())
    [stored] = repo.list_games(conn)
    repo.save_move_analysis(conn, stored.id, MOVES, 10)
    losses = repo.list_user_accuracy_losses(conn, "alice")
    assert losses == {stored.id: [played_loss(m) for m in MOVES if m.ply % 2 == 0]}
    assert repo.list_user_accuracy_losses(conn, "Bob") == {}
    conn.close()
