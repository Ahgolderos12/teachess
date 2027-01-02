import sqlite3
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import date
from pathlib import Path
from threading import Barrier

import pytest

from teachess.db import repository as repo
from teachess.db import schema
from teachess.db.schema import _SCHEMA_V1, SCHEMA_VERSION
from teachess.engine.models import MoveAnalysis, PositionEval
from teachess.ingest.models import ImportedGame
from teachess.training.review import Attempt

GAME = ImportedGame(
    platform="lichess",
    external_id="abcd1234",
    username="Alice",
    user_color="white",
    white="Alice",
    black="Bob",
    result="1-0",
    time_control="600+0",
    played_at="2026-10-01T10:00:00+00:00",
    url="https://lichess.org/abcd1234",
    pgn='[White "Alice"]\n[Black "Bob"]\n\n1. e4 e5 1-0\n',
)

START_EVAL = PositionEval(cp=30, mate=None, best_move="e2e4", pv=("e2e4", "e7e5"), depth=12)
AFTER_EVAL = PositionEval(cp=None, mate=-3, best_move=None, pv=(), depth=0)

MOVE = MoveAnalysis(
    ply=1,
    san="e4",
    uci="e2e4",
    fen_before="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    eval_before=START_EVAL,
    eval_after=AFTER_EVAL,
    best_move_san="e4",
    cp_loss=0,
    win_loss=0.0,
    classification="ok",
    phase="opening",
    clock_seconds=598.5,
)


@pytest.fixture
def conn() -> Iterator[sqlite3.Connection]:
    connection = repo.connect(":memory:")
    yield connection
    connection.close()


def test_connect_creates_file_and_schema(tmp_path: Path) -> None:
    db_path = tmp_path / "nested" / "teachess.sqlite"
    connection = repo.connect(db_path)
    assert db_path.is_file()
    assert connection.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    connection.close()
    # Reopening an up-to-date database must not try to recreate tables.
    repo.connect(db_path).close()


def test_insert_game_is_idempotent(conn: sqlite3.Connection) -> None:
    assert repo.insert_game(conn, GAME) is True
    assert repo.insert_game(conn, GAME) is False
    games = repo.list_games(conn)
    assert len(games) == 1
    assert games[0].game == GAME
    assert games[0].analyzed_depth is None


def test_list_games_filters_case_insensitive_user_and_pending(conn: sqlite3.Connection) -> None:
    repo.insert_game(conn, GAME)
    other = replace(GAME, external_id="zzz", username="carol", played_at="2026-10-02")
    repo.insert_game(conn, other)

    assert [g.game.external_id for g in repo.list_games(conn)] == ["zzz", "abcd1234"]
    assert [g.game.external_id for g in repo.list_games(conn, username="alice")] == ["abcd1234"]

    alice_id = repo.list_games(conn, username="alice")[0].id
    repo.save_move_analysis(conn, alice_id, [MOVE], depth=12)
    pending = repo.list_games(conn, pending_only=True)
    assert [g.game.external_id for g in pending] == ["zzz"]


def test_move_analysis_roundtrip_and_replace(conn: sqlite3.Connection) -> None:
    repo.insert_game(conn, GAME)
    game_id = repo.list_games(conn)[0].id

    repo.save_move_analysis(conn, game_id, [MOVE], depth=12)
    assert repo.get_move_analysis(conn, game_id) == [MOVE]

    second = replace(MOVE, ply=2, san="e5", uci="e7e5", clock_seconds=None)
    repo.save_move_analysis(conn, game_id, [second], depth=14)
    assert repo.get_move_analysis(conn, game_id) == [second]
    stored = repo.get_game(conn, game_id)
    assert stored is not None and stored.analyzed_depth == 14


def test_get_game_missing_returns_none(conn: sqlite3.Connection) -> None:
    assert repo.get_game(conn, 999) is None


def test_position_eval_cache(conn: sqlite3.Connection) -> None:
    fen = MOVE.fen_before
    assert repo.get_position_eval(conn, fen, 12) is None
    repo.put_position_eval(conn, fen, 12, START_EVAL)
    assert repo.get_position_eval(conn, fen, 12) == START_EVAL
    assert repo.get_position_eval(conn, fen, 14) is None


def test_second_move_is_stored_and_old_cache_entries_can_be_skipped(
    conn: sqlite3.Connection,
) -> None:
    fen = MOVE.fen_before
    both = replace(START_EVAL, second_cp=12)
    repo.put_position_eval(conn, fen, 12, both)
    assert repo.get_position_eval(conn, fen, 12, min_lines=2) == both
    conn.execute("UPDATE position_evals SET lines = 1")  # as stored before v4
    assert repo.get_position_eval(conn, fen, 12, min_lines=2) is None
    assert repo.get_position_eval(conn, fen, 12) is not None

    repo.insert_game(conn, GAME)
    move = replace(MOVE, eval_before=replace(MOVE.eval_before, second_mate=-3))
    repo.save_move_analysis(conn, 1, [move], depth=12)
    assert repo.get_move_analysis(conn, 1) == [move]


def test_outdated_games(conn: sqlite3.Connection) -> None:
    repo.insert_game(conn, GAME)
    assert repo.list_outdated_games(conn, 12) == []  # pending, not outdated
    repo.save_move_analysis(conn, 1, [MOVE], depth=12)
    assert repo.list_outdated_games(conn, 12) == []
    assert repo.list_outdated_games(conn, 14) == [1]
    conn.execute("UPDATE games SET analysis_version = 1")
    assert repo.list_outdated_games(conn, 12) == [1]


def test_only_the_first_attempt_of_the_day_is_kept(conn: sqlite3.Connection) -> None:
    repo.insert_game(conn, GAME)
    failed = Attempt(1, 6, date(2026, 12, 29), False)
    assert repo.record_attempt(conn, failed, "g8f6") is True
    assert repo.record_attempt(conn, replace(failed, solved=True), "g7g6") is False
    later = replace(failed, day=date(2026, 12, 31), solved=True)
    assert repo.record_attempt(conn, later, None) is True
    assert repo.list_attempts(conn, "ALICE") == [failed, later]
    assert repo.list_attempts(conn, "nobody") == []


def test_several_connections_can_create_the_database_at_once(tmp_path: Path) -> None:
    together = Barrier(4)

    def open_database(path: Path) -> int:
        together.wait()
        connection = repo.connect(path)
        version: int = connection.execute("PRAGMA user_version").fetchone()[0]
        connection.close()
        return version

    with ThreadPoolExecutor(4) as pool:
        for number in range(10):
            paths = [tmp_path / f"{number}.sqlite"] * 4
            assert list(pool.map(open_database, paths)) == [SCHEMA_VERSION] * 4


def test_a_migration_that_fails_leaves_the_database_as_it_was(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(conn: sqlite3.Connection) -> None:
        raise RuntimeError("power cut")

    path = tmp_path / "games.sqlite"
    with monkeypatch.context() as patch:
        patch.setattr(schema, "_STEPS", (*schema._STEPS[:-1], fail))
        with pytest.raises(RuntimeError):
            repo.connect(path)
    untouched = sqlite3.connect(path)
    assert untouched.execute("SELECT COUNT(*) FROM sqlite_master").fetchone()[0] == 0
    untouched.close()
    repo.connect(path).close()


def test_migration_from_v1_rescores_stored_moves(tmp_path: Path) -> None:
    db_path = tmp_path / "v1.sqlite"
    legacy = sqlite3.connect(db_path)
    legacy.executescript(_SCHEMA_V1)
    legacy.execute("PRAGMA user_version = 1")
    legacy.execute(
        "INSERT INTO games (id, platform, external_id, username, user_color, white, black, "
        "result, pgn, imported_at, analyzed_depth) "
        "VALUES (1, 'pgn', 'x', 'alice', 'white', 'alice', 'bob', '1-0', '', '', 10)"
    )
    start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    after_e4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"
    rows = [
        # White, +8 -> +4: a centipawn "blunder" that is only a mistake by win probability.
        (1, 1, "a2a3", start, 800, None, "e2e4", 400, None, 400, "blunder"),
        # Black played the engine's move: no loss whatever the evaluations say.
        (1, 2, "e7e5", after_e4, 0, None, "e7e5", 900, None, 0, "ok"),
    ]
    legacy.executemany(
        "INSERT INTO move_analysis (game_id, ply, san, uci, fen_before, before_cp, before_mate, "
        "before_best, before_pv, before_depth, after_cp, after_mate, after_pv, after_depth, "
        "cp_loss, classification, phase) "
        "VALUES (?, ?, 'm', ?, ?, ?, ?, ?, '', 10, ?, ?, '', 10, ?, ?, 'opening')",
        rows,
    )
    legacy.commit()
    legacy.close()

    connection = repo.connect(db_path)
    assert connection.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    moves = repo.get_move_analysis(connection, 1)
    assert [m.classification for m in moves] == ["mistake", "ok"]
    assert moves[0].win_loss == pytest.approx(13.7, abs=0.1)
    assert moves[0].cp_loss == 400  # kept for the ACPL
    assert moves[1].win_loss == 0.0
    connection.close()


def test_migration_to_v8_relabels_stored_moves(tmp_path: Path) -> None:
    db_path = tmp_path / "v7.sqlite"
    repo.connect(db_path).close()
    old = sqlite3.connect(db_path)
    old.execute(
        "INSERT INTO games (id, platform, external_id, username, user_color, white, black, "
        "result, pgn, imported_at, analyzed_depth) "
        "VALUES (1, 'pgn', 'x', 'alice', 'white', 'alice', 'bob', '1-0', '', '', 10)"
    )
    old.executemany(
        "INSERT INTO move_analysis (game_id, ply, san, uci, fen_before, before_pv, before_depth, "
        "after_pv, after_depth, cp_loss, win_loss, classification, phase) "
        "VALUES (1, ?, 'm', 'a2a3', '', '', 10, '', 10, 0, ?, ?, 'opening')",
        [(1, 4.0, "ok"), (2, 7.0, "ok"), (3, 12.0, "inaccuracy"), (4, 22.0, "mistake")],
    )
    old.execute("ALTER TABLE games DROP COLUMN rated")
    old.execute("PRAGMA user_version = 7")
    old.commit()
    old.close()
    connection = repo.connect(db_path)
    rows = connection.execute("SELECT win_loss, classification FROM move_analysis ORDER BY ply")
    assert [tuple(r) for r in rows] == [
        (4.0, "ok"),
        (7.0, "inaccuracy"),
        (12.0, "mistake"),
        (22.0, "blunder"),
    ]
    connection.close()


def by_hand(**changes: str) -> ImportedGame:
    values = {"external_id": "hash", "played_at": "2026-10-02", "url": None, **changes}
    return replace(GAME, platform="pgn", **values)  # type: ignore[arg-type]


def test_downloading_a_game_imported_by_hand_does_not_duplicate_it(
    conn: sqlite3.Connection,
) -> None:
    assert repo.insert_game(conn, by_hand(username="Bob", user_color="black"))
    game_id = repo.list_games(conn)[0].id
    repo.save_move_analysis(conn, game_id, [MOVE], depth=12)
    repo.record_attempt(conn, Attempt(game_id, 1, date(2026, 10, 2), True), "e2e4")

    assert repo.insert_game(conn, GAME) is False
    (stored,) = repo.list_games(conn)
    assert (stored.id, stored.game, stored.analyzed_depth) == (game_id, GAME, 12)
    assert repo.list_outdated_games(conn, 12) == [game_id]  # scored again, with the clocks
    assert repo.list_attempts(conn, "Alice") == []

    assert repo.insert_game(conn, by_hand()) is False  # and the other way round
    assert len(repo.list_games(conn)) == 1


def test_different_games_between_the_same_players_are_kept(conn: sqlite3.Connection) -> None:
    repo.insert_game(conn, by_hand())
    assert repo.insert_game(conn, replace(GAME, pgn=GAME.pgn.replace("e5", "c5")))
    assert repo.insert_game(conn, replace(GAME, external_id="later", played_at="2026-11-02"))
    assert repo.insert_game(conn, by_hand(external_id="another round"))


def test_delete_game_removes_what_hangs_from_it(conn: sqlite3.Connection) -> None:
    repo.insert_game(conn, GAME)
    game_id = repo.list_games(conn)[0].id
    repo.save_move_analysis(conn, game_id, [MOVE], depth=12)
    repo.set_thought(conn, game_id, 1, "centro")
    repo.delete_game(conn, game_id)
    assert repo.list_games(conn) == [] and repo.get_move_analysis(conn, game_id) == []
    assert repo.get_thought(conn, game_id, 1) is None
    repo.save_move_analysis(conn, game_id, [MOVE], depth=12)  # an analysis under way
    assert repo.get_move_analysis(conn, game_id) == []


def test_a_game_with_only_the_day_is_ordered_by_its_import(conn: sqlite3.Connection) -> None:
    def add(name: str, played_at: str, imported_at: str) -> None:
        repo.insert_game(conn, replace(GAME, external_id=name, played_at=played_at))
        conn.execute("UPDATE games SET imported_at = ? WHERE external_id = ?", (imported_at, name))

    add("by hand", "2026-12-30", "2026-12-30T16:33:50+00:00")
    add("before", "2026-12-30T15:45:08+00:00", "2026-12-30T16:17:55+00:00")
    add("after", "2026-12-30T17:10:00+00:00", "2026-12-30T17:20:00+00:00")
    add("old, by hand", "2026-12-29", "2026-12-30T18:00:00+00:00")
    order = [g.game.external_id for g in repo.list_games(conn)]
    assert order == ["after", "by hand", "before", "old, by hand"]


def test_second_best_reply_comes_from_the_next_move(conn: sqlite3.Connection) -> None:
    repo.insert_game(conn, GAME)
    after = replace(START_EVAL, best_move="e7e5", pv=("e7e5",))
    first = replace(MOVE, eval_after=after)
    reply = replace(MOVE, ply=2, san="e5", uci="e7e5", eval_before=replace(after, second_cp=80))
    repo.save_move_analysis(conn, 1, [first, reply], depth=12)
    stored = repo.get_move_analysis(conn, 1)
    assert stored[0].eval_after == reply.eval_before
    assert stored[1].eval_after.second is None  # the last position has no move that answers it


def test_migration_to_v9_learns_which_games_are_casual(tmp_path: Path) -> None:
    db_path = tmp_path / "v8.sqlite"
    repo.connect(db_path).close()
    old = sqlite3.connect(db_path)
    old.execute("ALTER TABLE games DROP COLUMN rated")
    old.executemany(
        "INSERT INTO games (platform, external_id, username, user_color, white, black, "
        "result, pgn, imported_at) VALUES (?, ?, 'alice', 'white', 'alice', 'bob', '1-0', ?, '')",
        [
            ("lichess", "a", '[Event "Casual blitz game"]\n'),
            ("lichess", "b", '[Event "rated blitz game"]\n'),
            ("pgn", "c", '[Event "Club"]\n'),
            ("chesscom", "d", '[Event "Live Chess"]\n'),
        ],
    )
    old.execute("INSERT INTO ui_state VALUES ('history:chesscom:alice', '{}', '')")
    old.execute("INSERT INTO ui_state VALUES ('history:lichess:alice', '{}', '')")
    old.execute("PRAGMA user_version = 8")
    old.commit()
    old.close()
    connection = repo.connect(db_path)
    rated = {g.game.external_id: g.game.rated for g in repo.list_games(connection)}
    assert rated == {"a": False, "b": True, "c": None, "d": None}
    assert repo.get_ui_state(connection, "history:chesscom:alice") is None  # to be read again
    assert repo.get_ui_state(connection, "history:lichess:alice") is not None
    connection.close()


def test_upper_and_lower_case_are_the_same_player(conn: sqlite3.Connection) -> None:
    repo.insert_game(conn, by_hand(external_id="1", username="ALICE", white="Alice"))
    assert repo.list_usernames(conn) == ["Alice"]  # as the game writes it, not as it was typed
    repo.insert_game(conn, by_hand(external_id="2", username="alice", white="alice", black="Eve"))
    assert {g.game.username for g in repo.list_games(conn)} == {"Alice"}


def test_migration_to_v10_joins_the_spellings_of_a_player(tmp_path: Path) -> None:
    db_path = tmp_path / "v9.sqlite"
    repo.connect(db_path).close()
    old = sqlite3.connect(db_path)
    old.executemany(
        "INSERT INTO games (platform, external_id, username, user_color, white, black, "
        "result, pgn, played_at, imported_at) "
        "VALUES ('chesscom', ?, ?, ?, ?, ?, '1-0', '', ?, '')",
        [
            ("a", "alice", "white", "Alice", "bob", "2026-01-01"),
            ("b", "Alice", "black", "bob", "Alice", "2026-01-02"),
            ("c", "club", "white", "Dr. Smith", "bob", "2026-01-03"),  # not the name in the game
        ],
    )
    old.execute("PRAGMA user_version = 9")
    old.commit()
    old.close()
    connection = repo.connect(db_path)
    names = {g.game.external_id: g.game.username for g in repo.list_games(connection)}
    assert names == {"a": "Alice", "b": "Alice", "c": "club"}
    connection.close()
