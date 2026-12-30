"""Import and analysis work run by background jobs. Each run opens its own resources."""

import io
import sqlite3
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import AbstractContextManager, closing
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


def import_games(
    db_path: Path,
    http_client: HttpClientFactory,
    platform: Platform,
    username: str,
    max_games: int,
    pgn: str | None,
    color: Color | None,
    progress: ProgressCallback,
) -> dict[str, Any]:
    progress(0, 0, "Descargando partidas…" if platform != "pgn" else "Leyendo el PGN…")
    fetched = _fetch(http_client, platform, username, max_games, pgn, color)
    with closing(repo.connect(db_path)) as conn:
        new = 0
        for index, game in enumerate(fetched.games, start=1):
            new += repo.insert_game(conn, game)
            progress(index, len(fetched.games), "Guardando partidas…")
    return {
        "username": username,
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
) -> FetchResult:
    try:
        if platform == "pgn":
            if not pgn or not pgn.strip():
                raise JobError("El PGN está vacío.")
            return load_pgn_text(pgn, username, color)
        fetch = chesscom.fetch_games if platform == "chesscom" else lichess.fetch_games
        with http_client() as client:
            return fetch(client, username, max_games)
    except http.IngestError as exc:
        raise JobError(str(exc)) from None


def analyse_games(
    db_path: Path,
    open_engine: EngineFactory,
    game_ids: list[int],
    depth: int,
    progress: ProgressCallback,
    workers: int = 1,
    *,
    keep_deeper: bool = False,
) -> dict[str, Any]:
    """Analyse games in order, up to `workers` at a time. Each game is saved as it finishes.

    `keep_deeper`: a game already analysed deeper than `depth` keeps its own depth.
    """
    total = len(game_ids)
    progress(0, total, "Arrancando Stockfish…")
    pending: SimpleQueue[int] = SimpleQueue()
    for game_id in game_ids:
        pending.put(game_id)
    lock = threading.Lock()
    failed = threading.Event()
    finished = analysed = 0

    def work() -> None:
        """One worker: its own SQLite connection and its own Stockfish process."""
        nonlocal finished, analysed
        try:
            with closing(repo.connect(db_path)) as conn, open_engine() as stockfish:
                engine = PersistentCacheEngine(stockfish, conn, min_lines=ENGINE_LINES)
                while not failed.is_set():
                    try:
                        game_id = pending.get_nowait()
                    except Empty:
                        return
                    saved = _analyse_and_save(conn, engine, game_id, depth, keep_deeper)
                    with lock:
                        finished += 1
                        analysed += saved
                        progress(finished, total, f"Analizadas {finished} de {total} partidas…")
        except BaseException:
            failed.set()  # the other workers stop after their current game
            raise

    with ThreadPoolExecutor(max(1, min(workers, total)), thread_name_prefix="analysis") as pool:
        futures = [pool.submit(work) for _ in range(max(1, min(workers, total)))]
    try:
        for future in futures:
            future.result()
    except StockfishNotConfiguredError as exc:
        raise JobError(str(exc)) from None
    progress(total, total, "Análisis terminado.")
    return {"analyzed": analysed, "depth": depth, "game_ids": game_ids}


def _analyse_and_save(
    conn: sqlite3.Connection, engine: Engine, game_id: int, depth: int, keep_deeper: bool
) -> bool:
    stored = repo.get_game(conn, game_id)
    parsed = chess.pgn.read_game(io.StringIO(stored.game.pgn)) if stored else None
    if stored is None or parsed is None:
        return False
    if keep_deeper:
        depth = max(depth, stored.analyzed_depth or 0)
    repo.save_move_analysis(conn, game_id, analyse_game(parsed, engine, depth), depth)
    return True
