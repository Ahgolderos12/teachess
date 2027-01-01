"""Thread-safe access to games and Stockfish for long-lived servers (MCP, web API).

Servers run handlers in worker threads, so every call opens its own SQLite connection and
all engine calls go through a Stockfish process guarded by a lock. A second process gives the
quick answers of the explorer, so they never wait for a deep one. Both are started on first
use and kept open until `close()`.
"""

import sqlite3
import threading
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, ExitStack, closing, contextmanager
from datetime import date
from pathlib import Path
from typing import Any

import chess

from teachess.coach.hints import exercise_hints
from teachess.coach.lesson import game_lesson
from teachess.coach.questions import (
    answer_move,
    answer_often,
    general_answers,
    move_questions,
)
from teachess.coach.tools import (
    LEVELS,
    EngineTools,
    GameTools,
    ToolInputError,
    position_facts,
    show_position,
)
from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.analysis import PersistentCacheEngine
from teachess.engine.models import QUICK_DEPTH, Engine, MoveAnalysis, PositionEval
from teachess.engine.scoring import average_accuracy
from teachess.engine.shared import SharedGameError, pack_game
from teachess.memory.models import MAX_THOUGHT
from teachess.memory.profile import SUPPOSITION_KINDS, player_memory
from teachess.patterns.diagnosis import diagnose
from teachess.patterns.facts import build_game_facts, load_facts
from teachess.patterns.filters import GameFilter, filter_options
from teachess.patterns.insights import game_insights
from teachess.patterns.opening_tree import opening_tree
from teachess.patterns.openings import player_openings
from teachess.patterns.stats import GameBadges, player_stats
from teachess.patterns.story import MIN_GAMES_FOR_AVERAGE, game_story
from teachess.report.builder import load_game_report, move_label, mover
from teachess.training.review import Attempt, next_review
from teachess.training.today import game_exercises, today, with_thoughts

# The published web version, which anyone can open: a local Teachess cannot be reached.
SHARED_PAGE = "https://ahgolderos12.github.io/teachess/partida/#"
TEACHER_BOARD = "teacher_board"  # last position shown by the teacher (ui_state key)


class CoachBackend:
    def __init__(
        self,
        db_path: Path,
        depth: int,
        open_engine: Callable[[], AbstractContextManager[Engine]],
    ):
        self._db_path = db_path
        self._depth = depth  # default depth when no game is involved (TEACHESS_DEPTH)
        self._deep = _SharedEngine(open_engine)
        self._quick = _SharedEngine(open_engine)

    def close(self) -> None:
        self._deep.close()
        self._quick.close()

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        with closing(repo.connect(self._db_path)) as conn:
            yield conn

    # --- games -------------------------------------------------------------------

    def list_games(self, limit: int) -> dict[str, Any]:
        with self.connection() as conn:
            games = repo.list_games(conn)[: max(1, min(limit, 100))]
            rows = []
            for stored in games:
                game = stored.game
                row: dict[str, Any] = {
                    "game_id": stored.id,
                    "played_at": (game.played_at or "")[:10] or None,
                    "white": game.white,
                    "black": game.black,
                    "user": game.username,
                    "user_color": game.user_color,
                    "result": game.result,
                    "rated": game.rated,  # False: casual; None: unknown
                    "analyzed": stored.analyzed_depth is not None,
                }
                report = load_game_report(conn, stored.id)
                if report is not None:
                    row["user_mistakes"] = {level: report.counts[level] for level in LEVELS}
                rows.append(row)
        return {"games": rows}

    def resolve_user(self, username: str | None) -> str:
        """The given player, or the one with the most recent games."""
        with self.connection() as conn:
            users = repo.list_usernames(conn)
        if not users:
            raise ToolInputError("No hay partidas importadas.")
        if username is None:
            return users[0]
        match = next((u for u in users if u.lower() == username.strip().lower()), None)
        if match is None:
            raise ToolInputError(f"No hay partidas de {username}. Jugadores: {', '.join(users)}.")
        return match

    def diagnosis(self, username: str | None, window: int | None = None) -> dict[str, Any]:
        """Recurring patterns in the player's latest analysed games (no engine calls)."""
        user = self.resolve_user(username)
        with self.connection() as conn:
            facts = load_facts(conn, user)
        return {"user": user, **diagnose(facts, window and max(5, min(window, 100)))}

    def today(self, username: str | None) -> dict[str, Any]:
        """Exercises from the player's own mistakes and a short summary (no engine calls)."""
        user = self.resolve_user(username)
        with self.connection() as conn:
            facts = load_facts(conn, user)
            attempts = repo.list_attempts(conn, user)
            thoughts = repo.list_thoughts(conn, user)
            a_day = repo.get_preferences(conn).daily_exercises
        page = today(facts, date.today(), attempts, a_day)
        said = {(t.game_id, t.ply): t.text for t in thoughts}
        return {"user": user, **page, "exercises": with_thoughts(page["exercises"], said)}

    def game_exercises(self, game_id: int) -> dict[str, Any]:
        """The player's serious errors in one game, to practise them (no engine calls)."""
        with self.connection() as conn:
            stored = repo.get_game(conn, game_id)
            if stored is None:
                raise ToolInputError(f"No existe la partida {game_id}.")
            facts = build_game_facts(stored, repo.get_move_analysis(conn, game_id))
            attempts = repo.list_attempts(conn, stored.game.username)
            thoughts = repo.list_thoughts(conn, stored.game.username)
        said = {(t.game_id, t.ply): t.text for t in thoughts}
        return {
            "game_id": game_id,
            "opponent": facts.opponent,
            "exercises": with_thoughts(game_exercises(facts, attempts), said),
        }

    def game_overview(self, game_id: int) -> dict[str, Any]:
        """What the game page adds to the moves: summary sentence and exercises available."""
        with self.connection() as conn:
            stored = repo.get_game(conn, game_id)
            moves = repo.get_move_analysis(conn, game_id) if stored else []
            if stored is None or stored.analyzed_depth is None or not moves:
                return {"story": None, "exercises": 0, "lesson": None}
            losses = repo.list_user_accuracy_losses(conn, stored.game.username)
            every = load_facts(conn, stored.game.username)
        facts = build_game_facts(stored, moves)
        enough = len(losses) >= MIN_GAMES_FOR_AVERAGE
        # Mean over the games, like the accuracy in the Progress page.
        average = average_accuracy(losses.values()) if enough else None
        return {
            "story": game_story(facts, moves, average),
            "exercises": len(game_exercises(facts)),
            "lesson": game_lesson(facts, moves, every),
        }

    def latest_lesson(self, username: str | None) -> dict[str, Any]:
        """What to learn from the last game that counts, if it is already analysed."""
        user = self.resolve_user(username)
        with self.connection() as conn:
            every = load_facts(conn, user)
            last = every[0] if every and every[0].analysed else None
            moves = repo.get_move_analysis(conn, last.game_id) if last else []
        if last is None:
            return {"game": None, "lesson": None}
        return {
            "game": {
                "id": last.game_id,
                "opponent": last.opponent,
                "outcome": last.outcome,
                "user_color": last.stored.game.user_color,
                "played_at": last.stored.game.played_at,
            },
            "lesson": game_lesson(last, moves, every),
        }

    def share_link(self, game_id: int) -> str:
        """The analysed game as a link to the web version, which opens it on its own."""
        with self.connection() as conn:
            stored = repo.get_game(conn, game_id)
            moves = repo.get_move_analysis(conn, game_id) if stored else []
        if stored is None or not moves:
            raise ToolInputError(f"La partida {game_id} no está analizada.")
        try:
            return SHARED_PAGE + pack_game(stored.game, moves, stored.analyzed_depth or 0)
        except SharedGameError as exc:
            raise ToolInputError(str(exc)) from None

    def game_insights(self, game_id: int) -> dict[str, Any]:
        """Opening, phases, clock and tactics of one analysed game (no engine calls)."""
        with self.connection() as conn:
            stored = repo.get_game(conn, game_id)
            moves = repo.get_move_analysis(conn, game_id) if stored else []
            if stored is None or not moves:
                raise ToolInputError(f"La partida {game_id} no está analizada.")
            every = load_facts(conn, stored.game.username)
        return game_insights(build_game_facts(stored, moves), moves, every)

    def openings(self, username: str | None, games: GameFilter | None = None) -> dict[str, Any]:
        """The player's openings in the chosen games, and the time controls to choose from."""
        user = self.resolve_user(username)
        with self.connection() as conn:
            facts = load_facts(conn, user)
        return {
            "user": user,
            "time_classes": filter_options(facts)["time_classes"],
            "openings": player_openings((games or GameFilter()).apply(facts)),
        }

    def opening_tree(
        self, username: str | None, color: str, games: GameFilter | None = None
    ) -> dict[str, Any]:
        """What is played in each position of the chosen games with one colour."""
        user = self.resolve_user(username)
        with self.connection() as conn:
            facts = load_facts(conn, user)
        return {
            "user": user,
            "time_classes": filter_options(facts)["time_classes"],
            **opening_tree((games or GameFilter()).apply(facts), color),
        }

    def answer_exercise(self, game_id: int, ply: int, move: str | None) -> dict[str, Any]:
        """Judge an answer with Stockfish and remember it. `move` None: asked for the solution.

        Only the first answer of the day counts, so trying again never hides a failure.
        """
        stored, _, target = self._analysed_move(game_id, ply)
        _require_own(stored, target)
        evaluation = None
        if move is not None:
            with self.engine_tools(game_id) as tools:
                evaluation = tools.evaluate_move(target.fen_before, move, marks=True)
        solved = evaluation is not None and evaluation["acceptable"]
        attempt = Attempt(game_id, ply, date.today(), solved)
        with self.connection() as conn:
            counted = repo.record_attempt(conn, attempt, move)
            attempts = repo.list_attempts(conn, stored.game.username)
        review = next_review(a for a in attempts if a.key == attempt.key)
        return {
            "evaluation": evaluation,
            "solved": solved,
            "counted": counted,
            "next_review": review.isoformat() if review else None,
        }

    # --- the player's memory and the Teacher's prepared answers ---------------------

    def _analysed_move(
        self, game_id: int, ply: int
    ) -> tuple[StoredGame, list[MoveAnalysis], MoveAnalysis]:
        with self.connection() as conn:
            stored = repo.get_game(conn, game_id)
            moves = repo.get_move_analysis(conn, game_id) if stored else []
        target = next((m for m in moves if m.ply == ply), None)
        if stored is None or target is None:
            raise ToolInputError(f"No hay una jugada analizada {game_id}-{ply}.")
        return stored, moves, target

    def save_thought(self, game_id: int, ply: int, text: str) -> dict[str, Any]:
        """What the player was thinking at one of their moves, in their own words."""
        stored, _, move = self._analysed_move(game_id, ply)
        _require_own(stored, move)
        text = " ".join(text.split())
        if not text:
            raise ToolInputError("Escribe qué estabas pensando.")
        if len(text) > MAX_THOUGHT:
            raise ToolInputError(f"El texto no puede pasar de {MAX_THOUGHT} caracteres.")
        with self.connection() as conn:
            repo.set_thought(conn, game_id, ply, text)
        return {"game_id": game_id, "ply": ply, "text": text}

    def add_thought(self, game_id: int, move_number: int, color: str, text: str) -> dict[str, Any]:
        """Like `save_thought`, from a conversation: never drops what was already written."""
        ply = 2 * move_number - (color == "white")
        text = " ".join(text.split())
        with self.connection() as conn:
            known = repo.get_thought(conn, game_id, ply)
        if known and text:
            text = known if text in known else f"{known} · {text}"
        return self.save_thought(game_id, ply, text)

    def delete_thought(self, game_id: int, ply: int) -> None:
        with self.connection() as conn:
            repo.delete_thought(conn, game_id, ply)

    def memory(self, username: str | None) -> dict[str, Any]:
        """What is remembered of the player: said, measured and supposed, kept apart."""
        user = self.resolve_user(username)
        with self.connection() as conn:
            facts = load_facts(conn, user)
            thoughts = repo.list_thoughts(conn, user)
            verdicts = repo.list_verdicts(conn, user)
        return {"user": user, **player_memory(facts, thoughts, verdicts)}

    def judge_supposition(self, username: str, kind: str, agrees: bool | None) -> None:
        if kind not in SUPPOSITION_KINDS:
            raise ToolInputError(f"No existe la suposición «{kind}».")
        user = self.resolve_user(username)
        with self.connection() as conn:
            repo.set_verdict(conn, user, kind, agrees)

    def move_questions(self, game_id: int, ply: int) -> dict[str, Any]:
        """What the Teacher can answer about a move without an LLM, and what the player said."""
        stored, _, move = self._analysed_move(game_id, ply)
        by_user = _is_own(stored, move)
        with self.connection() as conn:
            thought = repo.get_thought(conn, game_id, ply)
        return {
            "move": f"{move_label(move)}{move.san}",
            "by_user": by_user,
            "thought": thought,
            "questions": move_questions(move, by_user),
        }

    def exercise_for_teacher(self, game_id: int, ply: int) -> dict[str, Any]:
        """An unsolved exercise without its solution or the move of the game."""
        _, _, move = self._analysed_move(game_id, ply)
        board = chess.Board(move.fen_before)
        return {
            "fen": move.fen_before,
            "side_to_move": chess.COLOR_NAMES[board.turn],
            **position_facts(board),
            "pistas": exercise_hints(move),
        }

    def answer_question(self, game_id: int, ply: int, question: str) -> dict[str, Any]:
        stored, moves, move = self._analysed_move(game_id, ply)
        if question == "often" and _is_own(stored, move) and move.classification != "ok":
            with self.connection() as conn:
                return answer_often(game_id, move, load_facts(conn, stored.game.username))
        answer = answer_move(question, move, build_game_facts(stored, moves))
        if answer is None:
            raise ToolInputError("Esa pregunta no se puede responder en esta jugada.")
        return answer

    def general_questions(self, username: str | None) -> dict[str, Any]:
        user = self.resolve_user(username)
        with self.connection() as conn:
            return {"user": user, "questions": general_answers(load_facts(conn, user))}

    def show_position(
        self, fen: str, orientation: str, arrow: str | None, caption: str | None
    ) -> dict[str, Any]:
        """Diagram for the terminal; also shown in the web's conversation with the Teacher."""
        shown = show_position(fen, orientation, arrow)
        board = {k: shown[k] for k in ("fen", "orientation", "arrow")}
        with self.connection() as conn:
            repo.set_ui_state(conn, TEACHER_BOARD, {**board, "caption": (caption or "")[:200]})
        return shown

    def teacher_board(self) -> dict[str, Any] | None:
        with self.connection() as conn:
            return repo.get_ui_state(conn, TEACHER_BOARD)

    def stats(
        self,
        username: str | None,
        games: GameFilter | None = None,
        badges: GameBadges | None = None,
    ) -> dict[str, Any]:
        """Every statistic of the player's games (optionally filtered), for the Statistics page."""
        user = self.resolve_user(username)
        game_filter = games or GameFilter()
        with self.connection() as conn:
            facts = load_facts(conn, user)
        return {
            "user": user,
            "filter": game_filter.to_dict(),
            "options": filter_options(facts),
            **player_stats(game_filter.apply(facts), badges),
        }

    def game(self, game_id: int) -> GameTools:
        with self.connection() as conn:
            report = load_game_report(conn, game_id)
            if report is None:
                raise ToolInputError(f"La partida {game_id} no existe o no está analizada.")
            return GameTools(report, repo.get_move_analysis(conn, game_id))

    def depth_for(self, game_id: int | None) -> int:
        """Depth of the game's stored analysis, so new evaluations never contradict it."""
        if game_id is None:
            return self._depth
        with self.connection() as conn:
            stored = repo.get_game(conn, game_id)
        if stored is None or stored.analyzed_depth is None:
            raise ToolInputError(f"La partida {game_id} no existe o no está analizada.")
        return stored.analyzed_depth

    # --- engine ------------------------------------------------------------------

    @contextmanager
    def engine_tools(
        self, game_id: int | None = None, *, quick: bool = False
    ) -> Iterator[EngineTools]:
        """`quick`: a shallow first answer, as in the quick pass of the analysis."""
        depth = self.depth_for(game_id)
        if quick:
            yield EngineTools(BackendEngine(self, self._quick), min(QUICK_DEPTH, depth))
        else:
            yield EngineTools(BackendEngine(self, self._deep), depth)


def _is_own(stored: StoredGame, move: MoveAnalysis) -> bool:
    return chess.COLOR_NAMES[mover(move)] == stored.game.user_color


def _require_own(stored: StoredGame, move: MoveAnalysis) -> None:
    if not _is_own(stored, move):
        raise ToolInputError("Esa jugada es del rival, no tuya.")


class _SharedEngine:
    """One Stockfish process, started when first needed and used by one thread at a time."""

    def __init__(self, open_engine: Callable[[], AbstractContextManager[Engine]]):
        self._open_engine = open_engine
        self._lock = threading.Lock()
        self._stack = ExitStack()
        self._engine: Engine | None = None

    def analyse(self, board: chess.Board, depth: int) -> PositionEval:
        with self._lock:
            if self._engine is None:
                self._engine = self._stack.enter_context(self._open_engine())
            return self._engine.analyse(board, depth)

    def close(self) -> None:
        with self._lock:
            self._stack.close()
            self._engine = None


class BackendEngine:
    """A shared Stockfish behind the persistent (FEN, depth) cache: safe from any thread."""

    def __init__(self, backend: CoachBackend, engine: _SharedEngine | None = None):
        self._backend = backend
        self._engine = engine or backend._deep

    def analyse(self, board: chess.Board, depth: int) -> PositionEval:
        with self._backend.connection() as conn:
            return PersistentCacheEngine(self._engine, conn).analyse(board, depth)
