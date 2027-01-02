"""FastAPI application: JSON API under /api and the compiled web app at /."""

import sqlite3
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager, contextmanager
from dataclasses import asdict, dataclass, field, replace
from datetime import date, timedelta
from functools import partial
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

import anthropic
import chess
from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from teachess import __version__
from teachess.accounts.store import AccountError, player_name
from teachess.api import serializers
from teachess.api.coach_sessions import (
    CoachSessions,
    CoachUnavailableError,
    SessionBusyError,
    SessionNotFoundError,
)
from teachess.api.games_list import load_badges, load_games_list
from teachess.api.history import History
from teachess.api.jobs import JobError, JobInterrupted, JobManager, Progress
from teachess.api.live import moves_so_far
from teachess.api.refine import Processor, Refiner, Work
from teachess.api.services import EngineFactory, HttpClientFactory, analyse_games, import_games
from teachess.api.sync import SyncBusyError, SyncService
from teachess.api.teacher_chat import Screen, TeacherAI, TeacherChat
from teachess.coach.backend import CoachBackend
from teachess.coach.claude_code import ClaudeCode, TeacherError
from teachess.coach.openrouter import OpenRouter
from teachess.coach.toolbox import coach_tools
from teachess.coach.tools import ToolInputError
from teachess.config import Effort
from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.models import QUICK_DEPTH
from teachess.engine.position import position_problems
from teachess.engine.shared import MAX_LENGTH, SharedGameError, unpack_game
from teachess.ingest import chesscom
from teachess.ingest.http import IngestError
from teachess.ingest.models import Color, ImportedGame, Platform
from teachess.ingest.pasted import PasteError, chesscom_game_id, has_moves, read_pasted_game
from teachess.memory.models import MAX_THOUGHT
from teachess.patterns.filters import DAY_BLOCKS, GameFilter
from teachess.patterns.ratings import FULL_IMPORT, rating_changes
from teachess.report.builder import load_game_report, load_user_report
from teachess.update import UpdateError, Updater

MCP_COACH_COMMAND = "/mcp__teachess__coach"
TEACHER_AI_KEY = "teacher_ai"  # ui_state: who answers in the Teacher's chat
TeacherAIName = Literal["claude", "openrouter"]
REFINED_GAMES = 100  # the latest ones get the full depth without being opened
URGENT_GAMES = 20  # and these before the older games get their first analysis
PLAYERS_KEY = "players"  # ui_state: the usernames typed in the web
AVATAR_LASTS = timedelta(days=7)


@dataclass(frozen=True)
class ApiConfig:
    db_path: Path
    engine_depth: int
    open_engine: EngineFactory
    http_client: HttpClientFactory
    stockfish_configured: bool
    model: str
    effort: Effort
    default_users: dict[str, str | None] = field(default_factory=dict)
    anthropic_client: Callable[[], anthropic.Anthropic] | None = None  # None: web coach off
    static_dir: Path | None = None
    allowed_hosts: list[str] = field(default_factory=lambda: ["127.0.0.1", "localhost"])
    job_manager: JobManager | None = None  # tests inject a synchronous one
    sync_hours: float = 0  # automatic import + analysis every N hours (0: manual only)
    analysis_workers: int = 1  # games analysed at the same time, one Stockfish each
    sync_max_games: int = FULL_IMPORT  # newest games fetched per platform on each sync
    history_games: int = 0  # older ones downloaded afterwards, per platform (0: none)
    background_games: int | None = None  # newest games analysed without being opened (None: all)
    teacher_command: list[str] | None = None  # tests replace Claude Code with a fake
    teacher_model: str | None = None  # Claude model of the Teacher (None: Opus)
    teacher_enabled: bool = True  # False when published: it runs on the owner's subscription
    # Who can answer: the player's own Claude Code, or free models with their OpenRouter
    # account. The player chooses in the web; until then, the first one.
    teacher_ais: tuple[TeacherAIName, ...] = ("claude", "openrouter")
    editable_players: bool = True  # False with accounts: each account has its own (hosted.py)
    processor: Processor | None = None  # shared between the accounts of a published Teachess
    updater: Updater | None = None  # only the installed program updates itself from the web
    # A web page has no threads, sockets nor processes: browser.py does these its own way.
    in_page: bool = False
    guest: bool = False  # only to look at the game of a link: nothing of it is kept
    once: Callable[[tuple[str, ...], Callable[[], Any]], Any] = lambda _, step: step()
    analyse_games: Callable[..., dict[str, Any]] = analyse_games
    start_sync: Callable[[SyncService], None] = SyncService.start


# --- request bodies -----------------------------------------------------------------


class ImportRequest(BaseModel):
    platform: Literal["chesscom", "lichess", "pgn"]
    user: str | None = Field(default=None, max_length=100)
    max_games: int | None = Field(default=None, ge=1, le=500)  # None: every game
    pgn: str | None = Field(default=None, max_length=5_000_000)
    color: Literal["white", "black"] | None = None
    analyze: bool = False


class PasteRequest(BaseModel):
    text: str = Field(min_length=1, max_length=200_000)


class AnalysisRequest(BaseModel):
    game_id: int | None = None
    user: str | None = Field(default=None, max_length=100)
    depth: int | None = Field(default=None, ge=1, le=30)
    reanalyze: bool = False

    @model_validator(mode="after")
    def exactly_one_target(self) -> "AnalysisRequest":
        if (self.game_id is None) == (self.user is None):
            raise ValueError("Indica game_id o user (solo uno).")
        return self


class PositionRequest(BaseModel):
    fen: str = Field(max_length=200)


class EvaluateRequest(PositionRequest):
    game_id: int | None = None
    quick: bool = False  # a first answer at once; the full depth is asked for afterwards


class MoveRequest(EvaluateRequest):
    move: str = Field(max_length=10)


class SignInRequest(BaseModel):
    callback_url: str = Field(max_length=500)


class SignInCode(BaseModel):
    code: str = Field(min_length=1, max_length=2000)
    verifier: str = Field(min_length=1, max_length=200)


class TeacherAIRequest(BaseModel):
    ai: TeacherAIName


class ExerciseAnswer(BaseModel):
    game_id: int
    ply: int = Field(ge=1)
    move: str | None = Field(default=None, max_length=10)  # None: show me the solution


class PlayerRequest(BaseModel):
    color: Literal["white", "black"]


class FavoriteRequest(BaseModel):
    favorite: bool


class SharedRequest(BaseModel):
    data: str = Field(max_length=MAX_LENGTH)


class PlayersRequest(BaseModel):
    chesscom: str | None = Field(default=None, max_length=100)
    lichess: str | None = Field(default=None, max_length=100)


class PreferencesRequest(BaseModel):
    """Only what changes."""

    count_casual: bool | None = None
    daily_exercises: Literal[5, 10, 15, 20] | None = None


class GoalRequest(BaseModel):
    time_class: Literal["bullet", "blitz", "rapid", "daily"]
    rating: int = Field(ge=100, le=4000)
    start: int = Field(ge=0, le=4000)  # the player's rating now


class ThoughtRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_THOUGHT)


class VerdictRequest(BaseModel):
    agrees: bool | None  # None: forget the answer


class StatsFilter(BaseModel):
    """Query parameters of the Statistics page (see patterns.filters.GameFilter)."""

    time_class: Literal["bullet", "blitz", "rapid", "daily"] | None = None
    time_control: str | None = Field(default=None, max_length=20)
    color: Literal["white", "black"] | None = None
    outcome: Literal["win", "draw", "loss"] | None = None
    termination: str | None = Field(default=None, max_length=20)
    opening: str | None = Field(default=None, max_length=100)
    since: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    until: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    min_gap: int | None = Field(default=None, ge=-3000, le=3000)
    max_gap: int | None = Field(default=None, ge=-3000, le=3000)
    weekday: int | None = Field(default=None, ge=0, le=6)
    day_block: int | None = None  # 0, 6, 12 or 18 (query strings never match int Literals)
    last: int | None = Field(default=None, ge=1, le=10_000)
    offset: int = Field(default=0, ge=0, le=10_000)

    @field_validator("day_block")
    @classmethod
    def known_block(cls, value: int | None) -> int | None:
        if value is not None and value not in DAY_BLOCKS:
            raise ValueError(f"day_block debe ser uno de: {', '.join(map(str, DAY_BLOCKS))}.")
        return value


class CoachSessionRequest(BaseModel):
    game_id: int


class CoachMessage(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class ScreenRequest(BaseModel):
    game_id: int
    ply: int = Field(ge=1)
    unsolved: bool = False


class TeacherMessage(CoachMessage):
    screen: ScreenRequest | None = None


# --- application ---------------------------------------------------------------------


def create_app(config: ApiConfig) -> FastAPI:
    backend = CoachBackend(config.db_path, config.engine_depth, config.open_engine)
    jobs = config.job_manager or JobManager()
    coach = CoachSessions(backend, config.anthropic_client, config.model, config.effort)

    def default_users() -> dict[str, str | None]:
        """Whose games these are: what the player said in the web or, before that, `.env`."""
        if config.editable_players:
            with backend.connection() as conn:
                saved = repo.get_ui_state(conn, PLAYERS_KEY)
            if saved is not None:
                return {"chesscom": saved["chesscom"], "lichess": saved["lichess"]}
        return config.default_users

    def sync_users() -> list[tuple[Platform, str]]:
        users = default_users()
        platforms: tuple[Platform, ...] = ("chesscom", "lichess")
        return [(platform, user) for platform in platforms if (user := users.get(platform))]

    def own_names() -> list[str]:
        return [user for _, user in sync_users()]

    quick_depth = min(QUICK_DEPTH, config.engine_depth)

    in_hand: set[int] = set()  # games being analysed on their own, for a player who is waiting

    def background_work() -> list[Work]:
        """The latest games at full depth, then the older ones quickly, then the rest.

        Refining years of games would take the computer days: beyond the latest ones, only the
        game the player opens is refined.
        """
        with backend.connection() as conn:
            latest = repo.list_newest_games(conn, REFINED_GAMES)
            outdated = repo.list_outdated_games(conn, config.engine_depth)
            old_version = repo.list_outdated_games(conn, 0)
            unseen: list[int] = []
            pending: list[int] = []
            if config.history_games:
                unseen = repo.list_pending_games(conn, own_names())
                pending = repo.list_pending_games(conn, own_names(), config.background_games)
        opened = refiner.preferred
        full = config.engine_depth
        work = [(i, full) for i in outdated if i in latest[:URGENT_GAMES] or i == opened]
        work += [(i, quick_depth) for i in unseen if i == opened and i not in pending]
        work += [(i, quick_depth) for i in pending]
        work += [(i, full) for i in outdated if i in latest[URGENT_GAMES:]]
        work += [(i, quick_depth) for i in old_version if i not in latest]
        return [w for w in dict.fromkeys(work) if w[0] not in in_hand]

    refiner = Refiner(
        jobs,
        background_work,
        lambda game_id, depth, checkpoint: config.analyse_games(
            config.db_path,
            config.open_engine,
            [game_id],
            depth,
            lambda *_: None,
            config.analysis_workers,
            keep_deeper=True,
            before_position=checkpoint,
        ),
        config.processor,
    )

    def start_refining() -> None:
        if config.stockfish_configured:
            refiner.start()

    def quick_analysis(
        game_ids: list[int], progress: Progress, depth: int | None = None
    ) -> dict[str, Any]:
        """The analysis the player waits for: shallow unless they asked for a `depth`."""
        with refiner.paused():
            return config.analyse_games(
                config.db_path,
                config.open_engine,
                game_ids,
                depth or quick_depth,
                progress,
                config.analysis_workers,
            )

    @contextmanager
    def held(game_id: int | None) -> Iterator[None]:
        """This job analyses the game: opening it meanwhile must not start another one."""
        if game_id is None:
            yield
            return
        in_hand.add(game_id)
        try:
            yield
        except JobInterrupted:  # it will go on: still in hand
            raise
        except BaseException:
            in_hand.discard(game_id)
            raise
        in_hand.discard(game_id)

    def analyse_soon(game_id: int) -> dict[str, Any]:
        """A game the player is waiting for: it goes before the one being refined."""

        def run(progress: Progress) -> dict[str, Any]:
            with held(game_id):
                result = quick_analysis([game_id], progress)
            start_refining()
            return result

        in_hand.add(game_id)
        return jobs.submit("analysis", run)

    history = History(
        jobs, config.db_path, config.http_client, sync_users, config.history_games, start_refining
    )

    def import_step(platform: Platform, user: str, *args: Any) -> dict[str, Any]:
        imported: dict[str, Any] = config.once(
            ("import", platform, user),
            lambda: import_games(config.db_path, config.http_client, platform, user, *args),
        )
        return dict(imported)

    def run_sync(progress: Progress) -> dict[str, Any]:
        """Import the newest games of every configured player and analyse what is new, quickly.

        The refiner then redoes the quick, older or shallower analyses in the background.
        """
        report: dict[str, Any] = {"platforms": [], "new": 0, "analyzed": 0}
        players = sync_users()
        for platform, user in players:
            entry: dict[str, Any] = {"platform": platform, "user": user}
            try:
                imported = import_step(platform, user, config.sync_max_games, None, None, progress)
                entry["new"] = imported["new"]
                report["new"] += imported["new"]
                if imported["new"]:
                    sync.announce()
                if config.history_games and imported["new"] >= config.sync_max_games:
                    config.once(("reopen", platform, user), partial(history.reopen, platform, user))
                # The older ones wait for their turn in the background.
                pending = _pending_games(user, config.sync_max_games)
                if pending:
                    with held(imported["game_id"]):
                        if imported["game_id"]:
                            progress.found(imported["game_id"])
                        analysed = quick_analysis(pending, progress)
                    entry["analyzed"] = analysed["analyzed"]
                    report["analyzed"] += analysed["analyzed"]
            except JobError as exc:
                entry["error"] = str(exc)
            report["platforms"].append(entry)
        errors = [e["error"] for e in report["platforms"] if "error" in e]
        if errors and len(errors) == len(players):
            raise JobError(" · ".join(errors))
        if report["new"] or report["analyzed"] or not sync.quiet:
            start_refining()
        history.start()
        progress(1, 1, "Sincronización terminada.")
        return report

    sync = SyncService(
        jobs, run_sync, config.sync_hours * 3600, has_players=lambda: bool(sync_users())
    )
    openrouter = None
    if config.teacher_enabled and "openrouter" in config.teacher_ais:
        openrouter = OpenRouter(
            config.db_path.parent, coach_tools(backend), config.http_client, config.once
        )
    ais: dict[str, TeacherAI] = {}
    if config.teacher_enabled and "claude" in config.teacher_ais:
        ais["claude"] = ClaudeCode(
            config.db_path, config.engine_depth, config.teacher_model, config.teacher_command
        )
    if openrouter is not None:
        ais["openrouter"] = openrouter
    teacher = TeacherChat(backend, ais, not config.in_page, config.once) if ais else None

    def teacher_ai() -> str:
        """Who answers now: what the player chose, if it can still be chosen."""
        with backend.connection() as conn:
            saved = repo.get_ui_state(conn, TEACHER_AI_KEY) or {}
        return saved["ai"] if saved.get("ai") in ais else config.teacher_ais[0]

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        start_refining()  # whatever was left when the server last closed
        config.start_sync(sync)
        yield
        history.stop()
        refiner.stop()
        sync.stop()
        if teacher is not None:
            teacher.close()
        jobs.shutdown()
        backend.close()

    app = FastAPI(title="Teachess", version=__version__, lifespan=lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=config.allowed_hosts)

    @app.get("/api/status")
    def status() -> dict[str, Any]:
        with backend.connection() as conn:
            games = repo.list_games(conn)
            users = repo.list_usernames(conn)
            preferences = repo.get_preferences(conn)
        return {
            "version": __version__,
            "published": not config.teacher_enabled,
            "updates": config.updater is not None,
            "stockfish": config.stockfish_configured,
            "engine_depth": config.engine_depth,
            "default_users": default_users(),
            "users": users,
            "games": len(games),
            "games_analyzed": sum(g.analyzed_depth is not None for g in games),
            "games_casual": sum(g.game.rated is False for g in games),
            "preferences": asdict(preferences),
            "coach": {
                "web_enabled": coach.enabled,
                "model": config.model,
                "mcp_command": MCP_COACH_COMMAND,
            },
        }

    @app.put("/api/preferences")
    def set_preferences(body: PreferencesRequest) -> dict[str, Any]:
        with backend.connection() as conn:
            changed = replace(repo.get_preferences(conn), **body.model_dump(exclude_none=True))
            repo.set_preferences(conn, changed)
        return asdict(changed)

    if config.editable_players:

        @app.put("/api/players")
        def set_players(body: PlayersRequest) -> dict[str, Any]:
            """Say whose games to download, and start with them."""
            try:
                players = {
                    "chesscom": player_name(body.chesscom, "Chess.com"),
                    "lichess": player_name(body.lichess, "Lichess"),
                }
            except AccountError as exc:
                raise HTTPException(400, str(exc)) from None
            if not any(players.values()):
                raise HTTPException(400, "Escribe tu usuario de Chess.com o de Lichess.")
            with backend.connection() as conn:
                repo.set_ui_state(conn, PLAYERS_KEY, players)
            try:
                sync.trigger()
            except SyncBusyError:
                pass  # the next one brings them
            return {"default_users": players}

    @app.get("/api/auth/me")
    def me() -> dict[str, Any]:
        """The local app has no accounts; a published one answers this itself (hosted.py)."""
        return {"accounts": False, "user": None}

    # --- games and reports -------------------------------------------------------

    @app.get("/api/games")
    def games(
        user: Annotated[str | None, Query(max_length=100)] = None,
        limit: Annotated[int, Query(ge=1, le=20_000)] = 20_000,
    ) -> dict[str, Any]:
        with backend.connection() as conn:
            return load_games_list(conn, user, limit, history.complete())

    @app.get("/api/games/{game_id}")
    def game(game_id: int) -> dict[str, Any]:
        with backend.connection() as conn:
            stored = repo.get_game(conn, game_id)
            if stored is None:
                raise HTTPException(404, f"No existe la partida {game_id}.")
            report = load_game_report(conn, game_id)
            analysis = repo.get_move_analysis(conn, game_id) if report else []
            favorite = game_id in repo.get_favorites(conn)
            own_games = repo.list_games(conn, username=stored.game.username)
            change = rating_changes(own_games, history.complete()).get(game_id)
        try:
            detail = serializers.game_detail(stored, report, analysis)
        except ValueError:
            raise HTTPException(422, f"El PGN de la partida {game_id} no se puede leer.") from None
        waiting = False
        if config.stockfish_configured and not config.guest:
            refiner.prefer(game_id)
            waiting = to_analyse(game_id)
        if waiting:
            if stored.analyzed_depth is None and game_id not in in_hand:
                analyse_soon(game_id)
            start_refining()
        return {
            **detail,
            **backend.game_overview(game_id),
            "refining": waiting,
            "favorite": favorite,
            "rating_change": change,
        }

    def to_analyse(game_id: int) -> bool:
        return game_id in in_hand or any(
            work[0] == game_id and not refiner.failed(work) for work in background_work()
        )

    @app.get("/api/games/{game_id}/live")
    def live_analysis(game_id: int, after: Annotated[int, Query(ge=0)] = 0) -> dict[str, Any]:
        """What Stockfish has said so far of a game being analysed, beyond the move `after`."""
        with backend.connection() as conn:
            stored = repo.get_game(conn, game_id)
            if stored is None:
                raise HTTPException(404, f"No existe la partida {game_id}.")
            analysed = stored.analyzed_depth is not None
            # Once it is saved the whole game is there to be asked for.
            moves = [] if analysed else moves_so_far(conn, stored, quick_depth)
        return {
            **serializers.live_analysis(stored, moves, after),
            "analyzed": analysed,
            "working": not analysed and to_analyse(game_id),
        }

    @app.put("/api/games/{game_id}/favorite")
    def set_favorite(game_id: int, body: FavoriteRequest) -> dict[str, Any]:
        with backend.connection() as conn:
            if repo.get_game(conn, game_id) is None:
                raise HTTPException(404, f"No existe la partida {game_id}.")
            repo.set_favorite(conn, game_id, body.favorite)
        return {"favorite": body.favorite}

    @app.get("/api/games/{game_id}/link")
    def link_of_game(game_id: int) -> dict[str, str]:
        """An address anyone can open to see the analysis; the game travels inside it."""
        try:
            return {"url": backend.share_link(game_id)}
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    if config.guest:

        @app.post("/api/shared")
        def open_shared(body: SharedRequest) -> dict[str, int]:
            """Keep the game of a link, to see it like any other."""
            try:
                shared, moves, depth = unpack_game(body.data)
            except SharedGameError as exc:
                raise HTTPException(400, str(exc)) from None
            # Not counted, so that one game does not pass for the player's statistics.
            shared = replace(shared, rated=False)
            with backend.connection() as conn:
                repo.insert_game(conn, shared)
                game_id = repo.list_games(conn)[0].id
                # New moves are tried at the depth of the game: no more than this device can do.
                repo.save_move_analysis(conn, game_id, moves, min(depth, config.engine_depth))
            return {"game_id": game_id}

    def imported_by_hand(conn: sqlite3.Connection, game_id: int) -> StoredGame:
        stored = repo.get_game(conn, game_id)
        if stored is None:
            raise HTTPException(404, f"No existe la partida {game_id}.")
        if stored.game.platform != "pgn":  # the next sync would undo the change
            raise HTTPException(409, "Solo se pueden cambiar las partidas importadas a mano.")
        return stored

    @app.put("/api/games/{game_id}/player")
    def set_player(game_id: int, player: PlayerRequest) -> dict[str, Any]:
        """Which side the player had, for a PGN imported with the wrong one."""
        with backend.connection() as conn:
            game = imported_by_hand(conn, game_id).game
            username = _player_name(game, player.color, own_names())
            if player.color != game.user_color:
                repo.set_player(conn, game_id, username, player.color)
        return {"username": username, "user_color": player.color}

    @app.delete("/api/games/{game_id}")
    def delete_game(game_id: int) -> dict[str, Any]:
        with backend.connection() as conn:
            imported_by_hand(conn, game_id)
            repo.delete_game(conn, game_id)
        return {"deleted": True}

    @app.get("/api/games/{game_id}/exercises")
    def exercises_of_game(game_id: int) -> dict[str, Any]:
        try:
            return backend.game_exercises(game_id)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/games/{game_id}/insights")
    def insights_of_game(game_id: int) -> dict[str, Any]:
        try:
            return backend.game_insights(game_id)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/users/{username}/openings")
    def user_openings(username: str, games: Annotated[StatsFilter, Query()]) -> dict[str, Any]:
        try:
            return backend.openings(username, GameFilter(**games.model_dump()))
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/users/{username}/openings/tree/{color}")
    def user_opening_tree(
        username: str, color: Literal["white", "black"], games: Annotated[StatsFilter, Query()]
    ) -> dict[str, Any]:
        try:
            return backend.opening_tree(username, color, GameFilter(**games.model_dump()))
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/users/{username}/report")
    def user_report(username: str) -> dict[str, Any]:
        with backend.connection() as conn:
            report = load_user_report(conn, username)
            usernames = repo.list_usernames(conn)
        return serializers.user_report(report, usernames)

    @app.get("/api/users/{username}/stats")
    def user_stats(username: str, games: Annotated[StatsFilter, Query()]) -> dict[str, Any]:
        try:
            user = backend.resolve_user(username)
            with backend.connection() as conn:
                badges = load_badges(conn, user)
            return backend.stats(user, GameFilter(**games.model_dump()), badges)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/users/{username}/diagnosis")
    def user_diagnosis(
        username: str, window: Annotated[int | None, Query(ge=5, le=100)] = None
    ) -> dict[str, Any]:
        try:
            return backend.diagnosis(username, window)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/users/{username}/lesson")
    def user_lesson(username: str) -> dict[str, Any]:
        try:
            return backend.latest_lesson(username)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/users/{username}/today")
    def user_today(username: str) -> dict[str, Any]:
        try:
            return backend.today(username)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/users/{username}/avatar")
    def avatar(username: str) -> dict[str, Any]:
        """The player's picture on Chess.com, asked again once a week."""
        with backend.connection() as conn:
            stored = repo.get_avatar(conn, username)
        today = date.today()
        if stored and today - date.fromisoformat(stored["asked"]) < AVATAR_LASTS:
            return {"url": stored["url"]}
        if not _plays_on_chesscom(username):
            return {"url": None}
        try:
            with config.http_client() as client:
                url = chesscom.avatar(client, username)
        except IngestError:
            return {"url": stored["url"] if stored else None}  # ask again next time
        with backend.connection() as conn:
            repo.set_avatar(conn, username, url, today.isoformat())
        return {"url": url}

    def _plays_on_chesscom(username: str) -> bool:
        own = default_users().get("chesscom")
        return own is not None and own.lower() == username.lower()

    @app.get("/api/users/{username}/goal")
    def goal(username: str) -> dict[str, Any]:
        with backend.connection() as conn:
            return {"goal": repo.get_goal(conn, username)}

    @app.put("/api/users/{username}/goal")
    def set_goal(username: str, body: GoalRequest) -> dict[str, Any]:
        if body.rating <= body.start:
            raise HTTPException(400, "La meta tiene que ser mayor que tu ELO de ahora.")
        with backend.connection() as conn:
            repo.set_goal(conn, username, body.time_class, body.rating, body.start)
            return {"goal": repo.get_goal(conn, username)}

    @app.delete("/api/users/{username}/goal")
    def delete_goal(username: str) -> dict[str, Any]:
        with backend.connection() as conn:
            repo.delete_goal(conn, username)
        return {"goal": None}

    @app.post("/api/exercises/answers")
    def answer_exercise(answer: ExerciseAnswer) -> dict[str, Any]:
        return _engine_call(
            lambda: backend.answer_exercise(answer.game_id, answer.ply, answer.move)
        )

    # --- the player's memory and the Teacher's prepared answers ---------------------

    @app.put("/api/games/{game_id}/thoughts/{ply}")
    def save_thought(game_id: int, ply: int, thought: ThoughtRequest) -> dict[str, Any]:
        return _engine_call(lambda: backend.save_thought(game_id, ply, thought.text))

    @app.delete("/api/games/{game_id}/thoughts/{ply}")
    def delete_thought(game_id: int, ply: int) -> dict[str, Any]:
        backend.delete_thought(game_id, ply)
        return {"deleted": True}

    @app.get("/api/users/{username}/memory")
    def user_memory(username: str) -> dict[str, Any]:
        try:
            return backend.memory(username)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.put("/api/users/{username}/suppositions/{kind}")
    def judge_supposition(username: str, kind: str, verdict: VerdictRequest) -> dict[str, Any]:
        try:
            backend.judge_supposition(username, kind, verdict.agrees)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None
        return {"kind": kind, "agrees": verdict.agrees}

    @app.get("/api/users/{username}/questions")
    def general_questions(username: str) -> dict[str, Any]:
        try:
            return backend.general_questions(username)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/games/{game_id}/moves/{ply}/questions")
    def move_questions(game_id: int, ply: int) -> dict[str, Any]:
        try:
            return backend.move_questions(game_id, ply)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.get("/api/games/{game_id}/moves/{ply}/questions/{question}")
    def answer_question(game_id: int, ply: int, question: str) -> dict[str, Any]:
        try:
            return backend.answer_question(game_id, ply, question)
        except ToolInputError as exc:
            raise HTTPException(404, str(exc)) from None

    # --- background jobs -----------------------------------------------------------

    @app.post("/api/imports", status_code=202)
    def start_import(request: ImportRequest) -> dict[str, Any]:
        username = (request.user or "").strip() or default_users().get(request.platform)
        names = own_names()
        if not username and request.platform == "pgn" and names:
            username = names[0]
        if not username:
            raise HTTPException(400, "Indica el usuario.")
        if request.platform == "pgn" and not (request.pgn or "").strip():
            raise HTTPException(400, "Pega o sube un PGN.")

        # The player's own games: the latest now and the older ones in the background. Another
        # name has no background download, so everything is fetched at once.
        mine = (default_users().get(request.platform) or "").casefold() == username.casefold()
        at_once = config.sync_max_games if mine else config.history_games or config.sync_max_games
        limit = request.max_games or at_once

        def run(progress: Progress) -> dict[str, Any]:
            result = import_step(
                request.platform,
                username,
                limit,
                request.pgn,
                request.color,
                progress,
                names,
            )
            if mine:
                if config.history_games and result["new"] >= limit:
                    again = partial(history.reopen, request.platform, username)
                    config.once(("reopen", request.platform, username), again)
                history.start()
            single = result["game_id"]
            if request.analyze:
                pending = _pending_games(result["username"])
                # The game the player will be watching goes first.
                pending = sorted(pending, key=lambda i: i != single)
                if pending:
                    try:
                        with held(single if single in pending else None):
                            if single:
                                progress.found(single)
                            result["analysis"] = quick_analysis(pending, progress)
                        start_refining()
                    except JobError as exc:  # the import itself did succeed
                        result["analysis_error"] = str(exc)
            return result

        return jobs.submit("import", run)

    @app.post("/api/games/paste")
    def paste_game(request: PasteRequest) -> dict[str, Any]:
        """One game just played. With its moves it is stored and analysed now; a link only says
        which game to wait for, until Chess.com lists it (see `ingest/pasted.py`)."""
        number = chesscom_game_id(request.text)
        with backend.connection() as conn:
            if has_moves(request.text):
                try:
                    game = read_pasted_game(request.text, own_names() or repo.list_usernames(conn))
                except PasteError as exc:
                    raise HTTPException(400, str(exc)) from None
                stored = repo.find_same_game(conn, game)
                if stored is None:
                    repo.insert_game(conn, game)
                    stored = repo.find_same_game(conn, game)
            elif number:
                stored = repo.find_chesscom_game(conn, number)
            else:
                raise HTTPException(400, "Ahí no hay ninguna partida de Chess.com.")
        if stored is None:
            return {"waiting_for": number, "game_id": None, "job": None}
        job = None
        if stored.analyzed_depth is None and config.stockfish_configured:
            job = analyse_soon(stored.id)
        return {"waiting_for": None, "game_id": stored.id, "job": job}

    @app.post("/api/analyses", status_code=202)
    def start_analysis(request: AnalysisRequest) -> dict[str, Any]:
        # Redoing an analysis the player already has is worth the full depth from the start.
        depth = request.depth or (config.engine_depth if request.reanalyze else None)
        with backend.connection() as conn:
            if request.game_id is not None:
                stored = repo.get_game(conn, request.game_id)
                if stored is None:
                    raise HTTPException(404, f"No existe la partida {request.game_id}.")
                targets = [stored]
            else:
                targets = repo.list_games(
                    conn, username=request.user, pending_only=not request.reanalyze
                )
        if not request.reanalyze:
            targets = [g for g in targets if g.analyzed_depth is None]
        if not targets:
            raise HTTPException(409, "No hay partidas pendientes de analizar.")
        ids = [g.id for g in targets]

        def run(progress: Progress) -> dict[str, Any]:
            result = quick_analysis(ids, progress, depth)
            start_refining()
            return result

        return jobs.submit("analysis", run)

    def _pending_games(username: str, newest: int | None = None) -> list[int]:
        def find() -> list[int]:
            with backend.connection() as conn:
                return repo.list_pending_games(conn, [username], newest)

        pending: list[int] = config.once(("pending", username), find)
        return pending

    @app.get("/api/sync")
    def sync_status() -> dict[str, Any]:
        sync.watched()
        return {
            **sync.status(),
            "users": dict(sync_users()),
            "refining": refiner.remaining(),  # games being analysed or redone in the background
            "history": history.downloading(),  # older games found so far
        }

    @app.post("/api/sync", status_code=202)
    def sync_now() -> dict[str, Any]:
        if not sync.configured:
            raise HTTPException(
                400, "Di primero cuál es tu usuario de Chess.com o Lichess, en Importar partidas."
            )
        try:
            return sync.trigger()
        except SyncBusyError as exc:
            raise HTTPException(409, str(exc)) from None

    # --- the Teacher's AI (the player's own Claude Code and subscription) -------------

    @app.get("/api/teacher")
    def teacher_info() -> dict[str, Any]:
        ai = teacher_ai()
        return {
            "enabled": teacher is not None,
            "available": ai in ais and ais[ai].available,
            "ai": ai,
            "choices": list(ais),
        }

    def own_page(origin: Annotated[str | None, Header()] = None) -> None:
        """Another web page must not spend the player's AI nor update the program."""
        if origin and "*" not in config.allowed_hosts:
            if urlsplit(origin).hostname not in config.allowed_hosts:
                raise HTTPException(403, "Origen no permitido.")

    if (updater := config.updater) is not None:

        @app.get("/api/update")
        def update_status() -> dict[str, Any]:
            return updater.status()

        @app.post("/api/update", status_code=202, dependencies=[Depends(own_page)])
        def update() -> dict[str, Any]:
            """Download the new version and install it; Teachess closes and opens again."""
            try:
                updater.start()
            except UpdateError as exc:
                raise HTTPException(409, str(exc)) from None
            return updater.status()

    @app.post("/api/teacher/chats", status_code=201, dependencies=[Depends(own_page)])
    def create_teacher_chat() -> dict[str, Any]:
        ai = teacher_ai()
        if teacher is None or not ais[ai].available:
            missing = "Claude Code en este equipo" if ai == "claude" else "que conectes la IA"
            raise HTTPException(503, f"El Teacher con IA necesita {missing}.")
        return {"chat_id": teacher.create(ai)}

    @app.put("/api/teacher", dependencies=[Depends(own_page)])
    def choose_teacher_ai(body: TeacherAIRequest) -> dict[str, Any]:
        if body.ai not in ais:
            raise HTTPException(400, "Esa IA no se puede usar en este Teachess.")
        with backend.connection() as conn:
            repo.set_ui_state(conn, TEACHER_AI_KEY, {"ai": body.ai})
        return teacher_info()

    if openrouter is not None and config.in_page:

        @app.post("/api/teacher/connection")
        def start_connection_in_page(body: SignInRequest) -> dict[str, str]:
            url, verifier = openrouter.authorize_url(body.callback_url)
            return {"url": url, "verifier": verifier}

        @app.post("/api/teacher/connection/code")
        def finish_connection_in_page(body: SignInCode) -> dict[str, Any]:
            try:
                openrouter.connect(body.code, body.verifier)
            except TeacherError as exc:
                raise HTTPException(502, str(exc)) from None
            return teacher_info()

    if openrouter is not None and not config.in_page:

        @app.post("/api/teacher/connection", dependencies=[Depends(own_page)])
        def start_connection(request: Request) -> dict[str, str]:
            """Where to sign in to OpenRouter, which only comes back to «localhost»."""
            port = f":{request.url.port}" if request.url.port else ""
            url, _ = openrouter.authorize_url(
                f"http://localhost{port}/api/teacher/connection/callback"
            )
            return {"url": url}

        @app.get("/api/teacher/connection/callback")
        def finish_connection(request: Request, code: str = "") -> RedirectResponse:
            try:
                openrouter.connect(code)
                result = "conectada"
            except TeacherError:
                result = "error"
            # Back to the address the web is always opened at: «localhost» would be another
            # site for the browser, without what it remembers.
            port = f":{request.url.port}" if request.url.port else ""
            home = f"http://127.0.0.1{port}" if request.url.hostname == "localhost" else ""
            return RedirectResponse(f"{home}/teacher?ia={result}", status_code=303)

    if openrouter is not None:

        @app.delete("/api/teacher/connection", dependencies=[Depends(own_page)])
        def end_connection() -> dict[str, bool]:
            openrouter.disconnect()
            return {"available": False}

    @app.post("/api/teacher/chats/{chat_id}/messages", dependencies=[Depends(own_page)])
    def teacher_message(
        chat_id: str, message: Annotated[TeacherMessage, Body()]
    ) -> StreamingResponse:
        seen = message.screen
        screen = Screen(seen.game_id, seen.ply, seen.unsolved) if seen else None
        try:
            if teacher is None:
                raise SessionNotFoundError
            stream = teacher.ask(chat_id, message.text.strip(), screen)
        except SessionNotFoundError:
            raise HTTPException(404, "La conversación ha caducado; empieza otra.") from None
        except SessionBusyError:
            raise HTTPException(409, "El Teacher todavía está respondiendo.") from None
        return StreamingResponse(
            stream,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @app.get("/api/jobs/{job_id}")
    def job(job_id: str) -> dict[str, Any]:
        snapshot = jobs.get(job_id)
        if snapshot is None:
            raise HTTPException(404, "Tarea no encontrada.")
        return snapshot

    # --- engine --------------------------------------------------------------------

    @app.post("/api/engine/evaluate")
    def evaluate(request: EvaluateRequest) -> dict[str, Any]:
        return _engine_call(
            lambda: _with_engine(
                request.game_id,
                lambda t: t.evaluate_position(request.fen),
                quick=request.quick,
            )
        )

    @app.post("/api/positions/check")
    def check_position(request: PositionRequest) -> dict[str, Any]:
        """What stops a position set up in the editor from being analysed, if anything."""
        try:
            board = chess.Board(request.fen.strip())
        except ValueError:
            return {"problems": ["Eso no es una posición en formato FEN."]}
        return {"problems": position_problems(board)}

    @app.post("/api/engine/move")
    def evaluate_move(request: MoveRequest) -> dict[str, Any]:
        return _engine_call(
            lambda: _with_engine(
                request.game_id,
                lambda t: t.evaluate_move(request.fen, request.move, marks=True),
                quick=request.quick,
            )
        )

    def _with_engine(
        game_id: int | None, fn: Callable[[Any], dict[str, Any]], *, quick: bool = False
    ) -> dict[str, Any]:
        with backend.engine_tools(game_id, quick=quick) as tools:
            return fn(tools)

    # --- coach (paid API, opt-in) -------------------------------------------------

    @app.post("/api/coach/sessions", status_code=201)
    def create_coach_session(request: CoachSessionRequest) -> dict[str, Any]:
        try:
            return {"session_id": coach.create(request.game_id)}
        except CoachUnavailableError:
            raise HTTPException(
                403,
                "El coach web usa la API de pago de Anthropic y no está activado "
                "(falta ANTHROPIC_API_KEY). Úsalo gratis desde Claude Code con "
                f"{MCP_COACH_COMMAND} {request.game_id}.",
            ) from None
        except LookupError as exc:
            raise HTTPException(404, str(exc)) from None

    @app.post("/api/coach/sessions/{session_id}/messages")
    def coach_message(
        session_id: str, message: Annotated[CoachMessage, Body()]
    ) -> StreamingResponse:
        try:
            stream = coach.ask(session_id, message.text.strip())
        except SessionNotFoundError:
            raise HTTPException(404, "La sesión del coach ha caducado; abre una nueva.") from None
        except SessionBusyError:
            raise HTTPException(409, "El coach todavía está respondiendo.") from None
        return StreamingResponse(
            stream,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def api_not_found(path: str) -> JSONResponse:
        return JSONResponse({"detail": f"Ruta de la API desconocida: /api/{path}"}, 404)

    mount_web(app, config.static_dir)
    return app


def _player_name(game: ImportedGame, color: Color, own_names: list[str]) -> str:
    """Whose game it is when the player had `color`: an account of theirs if it is there."""
    names = {"white": game.white, "black": game.black}
    for own in own_names:
        if own.casefold() == names[color].casefold():
            return own
    # The game was filed under the name on the other side: use the one on this side.
    if color != game.user_color and game.username.casefold() == names[game.user_color].casefold():
        return names[color]
    return game.username


def _engine_call(fn: Callable[[], dict[str, Any]]) -> dict[str, Any]:
    try:
        return fn()
    except ToolInputError as exc:
        raise HTTPException(400, str(exc)) from None
    except RuntimeError as exc:  # Stockfish missing or crashed
        raise HTTPException(503, str(exc)) from None


def mount_web(app: FastAPI, static_dir: Path | None) -> None:
    """Serve the compiled single-page app; unknown paths fall back to index.html."""
    index = static_dir / "index.html" if static_dir else None

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str) -> FileResponse:
        if static_dir is None or index is None or not index.is_file():
            raise HTTPException(
                404,
                "La web no está compilada. Ejecuta: cd web && npm install && npm run build",
            )
        root = static_dir.resolve()
        candidate = (root / path).resolve()
        if path and candidate.is_file() and candidate.is_relative_to(root):
            return FileResponse(candidate)
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
