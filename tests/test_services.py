"""Parallel analysis: every worker has its own engine and every game is saved as it finishes."""

import threading
from contextlib import AbstractContextManager, closing, nullcontext
from pathlib import Path

import chess
import pytest

from teachess.api.jobs import JobError
from teachess.api.services import analyse_games
from teachess.db import repository as repo
from teachess.engine.analysis import analyse_game
from teachess.engine.models import Engine, PositionEval
from teachess.engine.stockfish import StockfishNotConfiguredError
from teachess.ingest.pgn_file import load_pgn_text
from tests.fakes import SCHOLAR_PGN, ScriptedEngine, read

GAMES = 6


@pytest.fixture
def db(tmp_path: Path) -> Path:
    path = tmp_path / "games.sqlite"
    pgn = "\n\n".join(
        f'[White "Bob"]\n[Black "alice"]\n[Round "{i}"]\n[Result "1-0"]\n\n{SCHOLAR_PGN}'
        for i in range(GAMES)
    )
    with closing(repo.connect(path)) as conn:
        for game in load_pgn_text(pgn, "alice", None).games:
            assert repo.insert_game(conn, game)
    return path


def pending(path: Path) -> list[int]:
    with closing(repo.connect(path)) as conn:
        return [g.id for g in repo.list_games(conn, pending_only=True)]


def test_workers_run_at_the_same_time(db: Path) -> None:
    ids = pending(db)
    all_open = threading.Barrier(3, timeout=10)  # breaks unless three engines are open at once
    steps: list[tuple[int, int]] = []

    def open_engine() -> AbstractContextManager[Engine]:
        all_open.wait()
        return nullcontext(ScriptedEngine())

    result = analyse_games(
        db, open_engine, ids, 10, lambda current, total, _: steps.append((current, total)), 3
    )

    assert result == {"analyzed": GAMES, "depth": 10, "game_ids": ids}
    assert steps == [(n, GAMES) for n in range(GAMES + 1)] + [(GAMES, GAMES)]
    assert pending(db) == []
    with closing(repo.connect(db)) as conn:
        assert all(len(repo.get_move_analysis(conn, game_id)) == 7 for game_id in ids)


def test_one_game_is_shared_among_the_workers(db: Path) -> None:
    opened: list[ScriptedEngine] = []

    def open_engine() -> AbstractContextManager[Engine]:
        opened.append(ScriptedEngine())
        return nullcontext(opened[-1])

    game_id = pending(db)[0]
    analyse_games(db, open_engine, [game_id], 10, lambda *_: None, 8)
    assert len(opened) == 2  # its 8 positions make two chunks: no engine is left idle
    assert game_id not in pending(db) and len(pending(db)) == GAMES - 1
    with closing(repo.connect(db)) as conn:
        moves = repo.get_move_analysis(conn, game_id)
    assert moves == analyse_game(read(SCHOLAR_PGN), ScriptedEngine(), 10)


def test_games_are_saved_one_by_one_and_survive_a_crash(db: Path) -> None:
    saved_when_reported: list[int] = []

    class CrashingEngine:
        def analyse(self, board: chess.Board, depth: int) -> PositionEval:
            if len(saved_when_reported) == 3:  # initial report plus two finished games
                raise RuntimeError("engine died")
            return ScriptedEngine().analyse(board, depth)

    def progress(current: int, total: int, message: str) -> None:
        saved_when_reported.append(GAMES - len(pending(db)))
        with closing(repo.connect(db)) as conn, conn:
            conn.execute("DELETE FROM position_evals")  # force the next game to use the engine

    with pytest.raises(RuntimeError, match="engine died"):
        analyse_games(db, lambda: nullcontext(CrashingEngine()), pending(db), 10, progress)
    assert saved_when_reported == [0, 1, 2]
    assert len(pending(db)) == GAMES - 2


def test_missing_stockfish_is_a_job_error(db: Path) -> None:
    def no_stockfish() -> AbstractContextManager[Engine]:
        raise StockfishNotConfiguredError("STOCKFISH_PATH no está configurado.")

    with pytest.raises(JobError, match="STOCKFISH_PATH"):
        analyse_games(db, no_stockfish, pending(db), 10, lambda *_: None, 4)


def test_upgrading_keeps_a_deeper_analysis(db: Path) -> None:
    ids = pending(db)[:2]
    analyse_games(db, lambda: nullcontext(ScriptedEngine()), ids[:1], 20, lambda *_: None)
    analyse_games(
        db, lambda: nullcontext(ScriptedEngine()), ids, 10, lambda *_: None, keep_deeper=True
    )
    with closing(repo.connect(db)) as conn:
        depths = [game.analyzed_depth for i in ids if (game := repo.get_game(conn, i))]
    assert depths == [20, 10]


def test_a_game_replaced_during_its_analysis_does_not_get_the_old_one(db: Path) -> None:
    last = max(pending(db))
    other = load_pgn_text('[White "Zoe"]\n[Black "Ana"]\n\n1. d4 d5 2. c4 *', "Zoe").games[0]
    swapped = threading.Event()

    def swap() -> None:
        if not swapped.is_set():
            swapped.set()
            with closing(repo.connect(db)) as conn:
                repo.delete_game(conn, last)
                repo.insert_game(conn, other)
                assert repo.get_game(conn, last)  # SQLite reuses the id

    engine = lambda: nullcontext(ScriptedEngine())  # noqa: E731
    analyse_games(db, engine, [last], 10, lambda *_: None, before_position=swap)
    with closing(repo.connect(db)) as conn:
        assert swapped.is_set() and repo.get_move_analysis(conn, last) == []
