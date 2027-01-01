"""Teachess inside a web page, with no server: this same program, run by Pyodide in a Web Worker.

A page cannot do three things the program does elsewhere: start Stockfish, open connections and
use threads. The page does the first two and answers later, while Python has to go on at once. So
the code that needs an evaluation or a download stops (`Pending`), the page brings it, and the
same code runs again from the start with the answer at hand. Nothing is done twice: evaluations
are kept in the database, and downloads and finished steps in the `Answers` of that run.

`web/src/local/worker.ts` is the page's side.
"""

import asyncio
import json
import sqlite3
import sys
import types
from collections.abc import Callable, Coroutine, Sequence
from concurrent.futures import Executor, Future
from contextlib import closing
from contextvars import ContextVar
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol, Self, TypeVar

import anyio.to_thread
import chess
import httpx

BROWSER_DEPTH = 12  # what a phone does in seconds per game
HISTORY_GAMES = 1000  # everything is kept in memory and in the browser's storage
ANALYSED_GAMES = 200  # about ten minutes in the background; the others, when opened
CHUNK_POSITIONS = 4  # consecutive positions for the same engine: they share its memory
RATE_LIMIT_WAIT_SECONDS = 60.0

_T = TypeVar("_T")


class Host(Protocol):
    """What the page does for Python. Everything travels as JSON."""

    def evaluate(self, request: str) -> Any: ...  # {"positions": [UCI position], "depth": n}

    def download(self, request: str) -> Any: ...  # {"url", "accept"[, "body", ...]}


async def _inline(func: Callable[..., Any], *args: Any, **_: Any) -> Any:
    return func(*args)


def _adapt_libraries() -> None:
    """No threads: request handlers run in place. No Claude: its SDK is not downloaded."""
    anyio.to_thread.run_sync = _inline  # type: ignore[assignment]
    if "anthropic" in sys.modules:
        return

    class Missing(types.ModuleType):
        __path__: list[str] = []

        def __getattr__(self, name: str) -> Any:
            if name.startswith("__"):
                raise AttributeError(name)
            return type(name, (Exception,), {})

    for name in ("anthropic", "anthropic.types", "anthropic.types.beta"):
        sys.modules[name] = Missing(name)


if sys.platform == "emscripten":
    _adapt_libraries()

from teachess.api import services  # noqa: E402 - after adapting the libraries
from teachess.api.app import ApiConfig, create_app  # noqa: E402
from teachess.api.jobs import JobInterrupted, JobManager  # noqa: E402
from teachess.api.sync import SyncService  # noqa: E402
from teachess.db import repository as repo  # noqa: E402
from teachess.db.schema import SCHEMA_VERSION  # noqa: E402
from teachess.engine.analysis import PersistentCacheEngine, analyse_game  # noqa: E402
from teachess.engine.models import ENGINE_LINES, PositionEval  # noqa: E402
from teachess.engine.stockfish import terminal_score  # noqa: E402
from teachess.ingest import http  # noqa: E402


@dataclass
class Answers:
    """What one request or job has already got from the page, and the steps it has finished."""

    downloads: dict[tuple[str, ...], httpx.Response | Exception] = field(default_factory=dict)
    steps: dict[tuple[Any, ...], Any] = field(default_factory=dict)
    engine_error: RuntimeError | None = None


_answers: ContextVar[Answers] = ContextVar("answers")


class Pending(JobInterrupted):
    """Only the page can go on. Not an Exception, so that no `except Exception` keeps it."""


class NeedsPositions(Pending):
    def __init__(self, boards: Sequence[chess.Board], depth: int):
        self.boards = boards
        self.depth = depth


class NeedsDownload(Pending):
    def __init__(self, url: str, accept: str, body: str = "", authorization: str = ""):
        self.key = (url, accept, body)
        self.request = {"url": url, "accept": accept}
        if body:  # a question to the Teacher's AI, or connecting it
            self.request |= {"body": body, "authorization": authorization}


class PageEngine:
    """The Engine of the program: a position that nobody has evaluated yet is left pending."""

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        pass

    def analyse(self, board: chess.Board, depth: int) -> PositionEval:
        if board.is_game_over():
            return PositionEval(*terminal_score(board), best_move=None, pv=(), depth=0)
        if error := _answers.get().engine_error:
            raise error
        raise NeedsPositions([board.copy()], depth)


class PageTransport(httpx.BaseTransport):
    """Downloads through the page's `fetch`.

    The program's own headers stay out: with them the browser would first ask the other site for
    permission, and it already revalidates by itself what it has downloaded before.
    """

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        needed = NeedsDownload(
            str(request.url),
            request.headers.get("Accept", "*/*"),
            request.read().decode(),
            request.headers.get("Authorization", ""),
        )
        answer = _answers.get().downloads.get(needed.key)
        if answer is None:
            raise needed
        if isinstance(answer, Exception):
            raise answer
        return httpx.Response(answer.status_code, headers=answer.headers, content=answer.content)


class Runtime:
    def __init__(self, host: Host, db_path: Path, depth: int = BROWSER_DEPTH, guest: bool = False):
        self._host = host
        self._db_path = db_path
        self._tasks: set[asyncio.Task[Any]] = set()
        http.RATE_LIMIT_WAIT_SECONDS = 0  # `_download` waits instead, without blocking the page
        self._app = create_app(
            ApiConfig(
                db_path=db_path,
                engine_depth=depth,
                open_engine=PageEngine,
                http_client=lambda: http.make_client(PageTransport()),
                stockfish_configured=True,
                model="",
                effort="medium",
                allowed_hosts=["*"],
                job_manager=JobManager(_TaskExecutor(self)),
                sync_hours=6,
                history_games=HISTORY_GAMES,
                background_games=ANALYSED_GAMES,
                teacher_ais=("openrouter",),
                in_page=True,
                guest=guest,
                once=self._once,
                analyse_games=self._analyse_games,
                start_sync=self._start_sync,
            )
        )
        self._lifespan = self._app.router.lifespan_context(self._app)

    async def start(self) -> None:
        await self._lifespan.__aenter__()

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        await self._lifespan.__aexit__(None, None, None)

    async def request(self, method: str, path: str, body: str | None = None) -> tuple[int, str]:
        """Answer an API request of the page."""

        async def call() -> tuple[int, str]:
            transport = httpx.ASGITransport(self._app, raise_app_exceptions=False)
            async with httpx.AsyncClient(transport=transport, base_url="http://teachess") as client:
                headers = {"Content-Type": "application/json"}
                response = await client.request(method, path, content=body, headers=headers)
            return response.status_code, response.text

        return await self._complete(call)

    # --- running code that may be left pending ------------------------------------

    async def _complete(self, call: Callable[[], Coroutine[Any, Any, _T]]) -> _T:
        answers = Answers()
        while True:
            token = _answers.set(answers)
            try:
                return await call()
            except Pending as pending:
                needed = pending
            finally:
                _answers.reset(token)
            if isinstance(needed, NeedsPositions):
                await self._evaluate(needed, answers)
            elif isinstance(needed, NeedsDownload):
                await self._download(needed, answers)

    def spawn(self, coroutine: Coroutine[Any, Any, Any]) -> None:
        task = asyncio.get_running_loop().create_task(coroutine)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def run_job(self, fn: Callable[..., Any], *args: Any) -> None:
        self.spawn(self._complete(lambda: _inline(fn, *args)))

    async def _evaluate(self, needed: NeedsPositions, answers: Answers) -> None:
        boards = needed.boards
        chunks = [boards[i : i + CHUNK_POSITIONS] for i in range(0, len(boards), CHUNK_POSITIONS)]

        async def evaluate(chunk: Sequence[chess.Board]) -> None:
            positions = [_uci_position(board) for board in chunk]
            request = json.dumps({"positions": positions, "depth": needed.depth})
            verdicts = json.loads(await self._host.evaluate(request))
            with closing(repo.connect(self._db_path)) as conn:
                for board, lines in zip(chunk, verdicts, strict=True):
                    verdict = _position_eval(board, lines)
                    repo.put_position_eval(conn, board.fen(), needed.depth, verdict)

        results = await asyncio.gather(*map(evaluate, chunks), return_exceptions=True)
        failure = next((r for r in results if isinstance(r, BaseException)), None)
        if failure is not None:
            answers.engine_error = RuntimeError(f"Stockfish ha fallado: {failure}")

    async def _download(self, needed: NeedsDownload, answers: Answers) -> None:
        key = needed.key
        request = json.dumps(needed.request)
        try:
            answer = json.loads(await self._host.download(request))
            if answer["status"] == 429 and "body" not in needed.request:
                await asyncio.sleep(RATE_LIMIT_WAIT_SECONDS)
                answer = json.loads(await self._host.download(request))
        except Exception as exc:  # noqa: BLE001 - whatever the browser says, there is no answer
            answers.downloads[key] = httpx.ConnectError(str(exc).splitlines()[0] or "sin conexión")
            return
        answers.downloads[key] = httpx.Response(
            answer["status"],
            headers={"Content-Type": "text/plain; charset=utf-8"},
            content=answer["body"].encode(),
        )

    # --- the program's long steps ---------------------------------------------------

    @staticmethod
    def _once(key: tuple[str, ...], step: Callable[[], Any]) -> Any:
        """A step of a job that must not be repeated when the job runs again from the start."""
        steps = _answers.get().steps
        if key not in steps:
            steps[key] = step()
        return steps[key]

    def _analyse_games(
        self,
        db_path: Path,
        open_engine: Any,
        game_ids: list[int],
        depth: int,
        progress: services.ProgressCallback,
        workers: int = 1,
        *,
        keep_deeper: bool = False,
        before_position: Callable[[], None] = lambda: None,
    ) -> dict[str, Any]:
        """`services.analyse_games`: asks for all the missing positions of a game together."""
        steps = _answers.get().steps
        total = len(game_ids)
        analysed = 0
        for finished, game_id in enumerate(game_ids):
            key = ("analysis", game_id, depth)
            if key not in steps:
                progress(finished, total, f"Analizadas {finished} de {total} partidas…")
                with closing(repo.connect(db_path)) as conn:
                    steps[key] = _analyse_one(conn, game_id, depth, keep_deeper)
            analysed += steps[key]
        progress(total, total, "Análisis terminado.")
        return {"analyzed": analysed, "depth": depth, "game_ids": game_ids}

    def _start_sync(self, sync: SyncService) -> None:
        async def loop() -> None:
            while True:
                await asyncio.sleep(sync.tick())

        self.spawn(loop())


class _TaskExecutor(Executor):
    """Background jobs as tasks of the page's event loop."""

    def __init__(self, runtime: Runtime):
        self._runtime = runtime

    def submit(self, fn: Callable[..., Any], /, *args: Any, **_: Any) -> Future[Any]:
        self._runtime.run_job(fn, *args)
        return Future()


def _analyse_one(conn: sqlite3.Connection, game_id: int, depth: int, keep_deeper: bool) -> bool:
    work = services.plan_game(conn, game_id, depth, keep_deeper)
    if work is None:  # unreadable: nothing to analyse
        return False
    if not _answers.get().engine_error:
        missing = [
            board
            for board in work.positions
            if not board.is_game_over()
            and repo.get_position_eval(conn, board.fen(), work.depth, ENGINE_LINES) is None
        ]
        if missing:
            raise NeedsPositions(missing, work.depth)
    engine = PersistentCacheEngine(PageEngine(), conn, min_lines=ENGINE_LINES)
    moves = analyse_game(work.parsed, engine, work.depth)
    repo.save_move_analysis(conn, game_id, moves, work.depth, work.pgn)
    return True


def _uci_position(board: chess.Board) -> str:
    """With the moves that led here, so that Stockfish sees the repetitions."""
    moves = " ".join(move.uci() for move in board.move_stack)
    return f"position fen {board.root().fen()}" + (f" moves {moves}" if moves else "")


def _position_eval(board: chess.Board, lines: list[dict[str, Any]]) -> PositionEval:
    """Stockfish's lines (scores for the side to move) as the program keeps them (for White)."""
    if not lines:
        raise RuntimeError("no ha dado ninguna jugada")
    best, second = lines[0], lines[1] if len(lines) > 1 else {}
    sign = 1 if board.turn == chess.WHITE else -1

    def white(score: int | None) -> int | None:
        return None if score is None else sign * score

    pv = tuple(best["pv"])
    return PositionEval(
        cp=white(best["cp"]),
        mate=white(best["mate"]),
        best_move=pv[0] if pv else None,
        pv=pv,
        depth=best["depth"],
        second_cp=white(second.get("cp")),
        second_mate=white(second.get("mate")),
    )


def check_copy(data: bytes, workspace: Path) -> None:
    """Refuse to restore a file that is not a Teachess database of this version or older."""
    workspace.write_bytes(data)
    try:
        with closing(sqlite3.connect(workspace)) as conn:
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            sound = conn.execute("PRAGMA quick_check").fetchone()[0] == "ok"
            conn.execute("SELECT COUNT(*) FROM games").fetchone()
    except sqlite3.DatabaseError:
        raise ValueError("Ese archivo no es una copia de Teachess.") from None
    finally:
        workspace.unlink()
    if not sound:
        raise ValueError("La copia está dañada.")
    if version > SCHEMA_VERSION:
        raise ValueError("La copia es de una versión más nueva de Teachess.")
