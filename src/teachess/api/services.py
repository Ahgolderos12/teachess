"""Import and analysis work run by background jobs. Each run opens its own resources."""

import io
import sqlite3
import threading
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import AbstractContextManager, closing
from dataclasses import dataclass
from pathlib import Path
from queue import Empty, SimpleQueue
from typing import Any

import chess.pgn
import httpx

from teachess.api.jobs import JobError
from teachess.db import repository as repo
from teachess.engine.analysis import PersistentCacheEngine, analyse_game
from teachess.engine.models import ENGINE_LINES, Engine
from teachess.engine.stockfish import StockfishNotConfiguredError
from teachess.ingest import chesscom, http, lichess
from teachess.ingest.models import Color, Platform
from teachess.ingest.pgn_file import FetchResult, load_pgn_text

HttpClientFactory = Callable[[], httpx.Client]
EngineFactory = Callable[[], AbstractContextManager[Engine]]
ProgressCallback = Callable[[int, int, str], None]  # current, total, message

# Consecutive positions one worker takes at a time: they share the engine's memory, and small
# chunks keep every worker busy until the end of the game.
CHUNK_POSITIONS = 4


def import_games(
    db_path: Path,
    http_client: HttpClientFactory,
    platform: Platform,
    username: str,
    max_games: int,
    pgn: str | None,
    color: Color | None,
    progress: ProgressCallback,
    own_names: Sequence[str] = (),  # the player's accounts, to recognise them in a PGN
) -> dict[str, Any]:
    progress(0, 0, "Descargando partidas…" if platform != "pgn" else "Leyendo el PGN…")
    fetched = _fetch(http_client, platform, username, max_games, pgn, color, own_names)
    with closing(repo.connect(db_path)) as conn:
        new = 0
        last = None
        for index, game in enumerate(fetched.games, start=1):
            stored_now = repo.insert_game(conn, game)
            new += stored_now
            progress(index, len(fetched.games), "Guardando partidas…")
            if stored_now or (platform == "pgn" and len(fetched.games) == 1):
                last = game
        single = last if new == 1 or len(fetched.games) == 1 else None
        stored = repo.find_same_game(conn, single) if single else None
    return {
        "game_id": stored.id if stored else None,  # when it is a single game: to open it
        "username": fetched.games[0].username if fetched.games else username,
        "new": new,
        "existing": len(fetched.games) - new,
        "skipped": fetched.skipped,
    }


def _fetch(
    http_client: HttpClientFactory,
    platform: Platform,
    username: str,
    max_games: int,
    pgn: str | None,
    color: Color | None,
    own_names: Sequence[str],
) -> FetchResult:
    try:
        if platform == "pgn":
            if not pgn or not pgn.strip():
                raise JobError("El PGN está vacío.")
            return load_pgn_text(pgn, username, color, own_names)
        fetch = chesscom.fetch_games if platform == "chesscom" else lichess.fetch_games
        with http_client() as client:
            return fetch(client, username, max_games)
    except http.IngestError as exc:
        raise JobError(str(exc)) from None


@dataclass
class GameWork:
    """A game whose positions are shared out among the workers."""

    game_id: int
    pgn: str
    parsed: chess.pgn.Game
    depth: int
    positions: list[chess.Board]
    chunks_left: int = 0


def analyse_games(
    db_path: Path,
    open_engine: EngineFactory,
    game_ids: list[int],
    depth: int,
    progress: ProgressCallback,
    workers: int = 1,
    *,
    keep_deeper: bool = False,
    before_position: Callable[[], None] = lambda: None,
) -> dict[str, Any]:
    """Analyse games in order, sharing the positions of each one among `workers` engines.

    Each game is saved as soon as its last position is ready.

    `keep_deeper`: a game already analysed deeper than `depth` keeps its own depth.
    `before_position`: called by every worker before each position; it may block or raise.
    """
    total = len(game_ids)
    progress(0, total, "Arrancando Stockfish…")
    with closing(repo.connect(db_path)) as conn:
        games = [
            plan for i in game_ids if (plan := plan_game(conn, i, depth, keep_deeper)) is not None
        ]
    finished = total - len(games)  # unreadable games have nothing to analyse
    pending: SimpleQueue[tuple[GameWork, list[chess.Board]]] = SimpleQueue()
    chunk_count = 0
    for game in games:
        chunks = [
            game.positions[i : i + CHUNK_POSITIONS]
            for i in range(0, len(game.positions), CHUNK_POSITIONS)
        ]
        game.chunks_left = len(chunks)
        chunk_count += len(chunks)
        for chunk in chunks:
            pending.put((game, chunk))
    lock = threading.Lock()
    failed = threading.Event()

    def work() -> None:
        """One worker: its own SQLite connection and its own Stockfish process."""
        nonlocal finished
        try:
            with closing(repo.connect(db_path)) as conn, open_engine() as stockfish:
                engine = PersistentCacheEngine(stockfish, conn, min_lines=ENGINE_LINES)
                while not failed.is_set():
                    try:
                        game, chunk = pending.get_nowait()
                    except Empty:
                        return
                    for board in chunk:
                        before_position()
                        engine.analyse(board, game.depth)
                    with lock:
                        game.chunks_left -= 1
                        last = game.chunks_left == 0
                    if not last:
                        continue
                    # Every position is in the cache by now: this only scores the moves.
                    moves = analyse_game(game.parsed, engine, game.depth)
                    repo.save_move_analysis(conn, game.game_id, moves, game.depth, game.pgn)
                    with lock:
                        finished += 1
                        progress(finished, total, f"Analizadas {finished} de {total} partidas…")
        except BaseException:
            failed.set()  # the other workers stop after their current positions
            raise

    size = max(1, min(workers, chunk_count))
    with ThreadPoolExecutor(size, thread_name_prefix="analysis") as pool:
        futures = [pool.submit(work) for _ in range(size)]
    try:
        for future in futures:
            future.result()
    except StockfishNotConfiguredError as exc:
        raise JobError(str(exc)) from None
    progress(total, total, "Análisis terminado.")
    return {"analyzed": len(games), "depth": depth, "game_ids": game_ids}


def plan_game(
    conn: sqlite3.Connection, game_id: int, depth: int, keep_deeper: bool
) -> GameWork | None:
    stored = repo.get_game(conn, game_id)
    parsed = chess.pgn.read_game(io.StringIO(stored.game.pgn)) if stored else None
    if stored is None or parsed is None:
        return None
    if keep_deeper:
        depth = max(depth, stored.analyzed_depth or 0)
    board = parsed.board()
    positions = [board.copy()]
    for move in parsed.mainline_moves():
        board.push(move)
        positions.append(board.copy())
    return GameWork(game_id, stored.game.pgn, parsed, depth, positions)
