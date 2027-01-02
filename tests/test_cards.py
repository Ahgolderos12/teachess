from dataclasses import replace
from typing import Any

import chess

from teachess.api import games_list
from teachess.api.games_list import load_games_list
from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.models import MoveAnalysis
from teachess.patterns.cards import game_card
from teachess.patterns.facts import build_game_facts
from tests.fakes import ev
from tests.test_story import MOVES, imported, quiet


def card(color: str = "black", moves: list[MoveAnalysis] = MOVES, **game: Any) -> dict[str, Any]:
    stored = StoredGame(1, imported(color, **game), "2026-10-01", 10 if moves else None)
    return game_card(build_game_facts(stored, moves), moves)


def test_the_moment_is_the_position_after_the_move_that_decided_the_game() -> None:
    found = card()
    moment = found["moment"]
    assert (moment["ply"], moment["move"], moment["uci"]) == (6, "3...Nf6", "g8f6")
    assert moment["fen"] == MOVES[6].fen_before
    assert moment["by_user"] and moment["badge"] == "blunder" and moment["why"]
    assert moment["win_before"] > moment["win_after"] == 0
    assert found["badges"] == {"blunder": 1}


def test_a_win_shows_the_rivals_error_but_only_counts_your_badges() -> None:
    found = card(color="white")
    assert found["moment"]["by_user"] is False
    assert found["moment"]["win_before"] < found["moment"]["win_after"]
    assert "blunder" not in found["badges"]


def test_the_preview_is_the_end_of_the_game_with_its_last_move() -> None:
    found = card()
    assert chess.Board(found["final_fen"]).is_checkmate()
    assert found["last_move"] == {"uci": "h5f7", "badge": "best"}


def test_without_analysis_there_is_only_the_final_position() -> None:
    found = card(moves=[])
    assert found["moment"] is None and found["badges"] == {} and not found["slipped"]
    assert found["final_fen"].split()[0].count("/") == 7
    assert found["termination"] == "checkmate"
    assert found["last_move"] is None


def test_an_advantage_slipped_only_if_the_game_was_not_won() -> None:
    winning = quiet(900)
    assert card(color="white", moves=winning, result="0-1")["slipped"]
    assert not card(color="white", moves=winning)["slipped"]
    assert not card(moves=winning)["slipped"]  # it was the rival who was winning
    late = [replace(m, eval_after=ev(0)) for m in winning[:-1]]
    assert not card(color="white", moves=late, result="0-1")["slipped"]


def test_the_list_only_rebuilds_the_games_analysed_again(monkeypatch: Any, tmp_path: Any) -> None:
    built: list[int] = []

    def build(game: StoredGame, moves: list[MoveAnalysis]) -> Any:
        built.append(game.id)
        return build_game_facts(game, moves)

    monkeypatch.setattr(games_list, "build_game_facts", build)
    with repo.connect(tmp_path / "t.sqlite") as conn:
        for name in ("a", "b"):
            repo.insert_game(conn, replace(imported(), external_id=name))
        first, second = 1, 2
        assert {g["id"] for g in load_games_list(conn, None, 10)["games"]} == {first, second}
        load_games_list(conn, None, 10)
        assert sorted(built) == [first, second]
        repo.save_move_analysis(conn, first, MOVES, 12)
        [again] = [g for g in load_games_list(conn, None, 10)["games"] if g["id"] == first]
        assert again["moment"]["ply"] == 6 and built[2:] == [first]
        badges = games_list.load_badges(conn, again["username"])
        assert badges == {first: again["badges"]} and built[2:] == [first]  # nothing made again


def test_after_an_update_the_oldest_rows_wait_their_turn(monkeypatch: Any, tmp_path: Any) -> None:
    with repo.connect(tmp_path / "t.sqlite") as conn:
        repo.insert_game(conn, imported())
        load_games_list(conn, None, 10)
        monkeypatch.setattr(games_list, "_code_stamp", lambda: "new code")
        monkeypatch.setattr(games_list, "REFRESH_SECONDS", -1)
        [row] = load_games_list(conn, None, 10)["games"]  # as it was, but shown
        assert row["id"] == 1 and "new code" not in repo.get_game_cards(conn)[1][0]
        monkeypatch.setattr(games_list, "REFRESH_SECONDS", 60)
        load_games_list(conn, None, 10)
        assert repo.get_game_cards(conn)[1][0].endswith("new code")


def test_a_row_without_a_new_field_is_made_again(monkeypatch: Any, tmp_path: Any) -> None:
    with repo.connect(tmp_path / "t.sqlite") as conn:
        for name in ("a", "b"):
            repo.insert_game(conn, replace(imported(), external_id=name))
        load_games_list(conn, None, 10)
        old = repo.get_game_cards(conn)
        old[1][1].pop("slipped")
        repo.put_game_cards(conn, [(1, *old[1]), (2, "other", old[2][1])])  # 2 goes first
        monkeypatch.setattr(games_list, "_code_stamp", lambda: "new code")
        monkeypatch.setattr(games_list, "REFRESH_SECONDS", -1)
        assert all("slipped" in g for g in load_games_list(conn, None, 10)["games"])
