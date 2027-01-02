"""Report data built from stored analysis; formatting lives in render.py."""

import io
import sqlite3
from collections import Counter
from dataclasses import dataclass, field
from functools import lru_cache

import chess
import chess.pgn

from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.models import CHECKMATE_CP, Classification, MoveAnalysis, Phase, PositionEval
from teachess.engine.scoring import accuracy, played_loss, win_percent

ERROR_CLASSES: tuple[Classification, ...] = ("inaccuracy", "mistake", "blunder")
PHASES: tuple[Phase, ...] = ("opening", "middlegame", "endgame")


@dataclass(frozen=True)
class GameReport:
    stored: StoredGame
    user_moves: list[MoveAnalysis]
    opponent_moves: list[MoveAnalysis]
    mistakes: list[MoveAnalysis]  # user's moves classified as an inaccuracy or worse

    @property
    def acpl(self) -> float | None:
        """User's average centipawn loss in this game."""
        if not self.user_moves:
            return None
        return sum(m.cp_loss for m in self.user_moves) / len(self.user_moves)

    @property
    def accuracy(self) -> float | None:
        return accuracy(played_loss(m) for m in self.user_moves)

    @property
    def opponent_accuracy(self) -> float | None:
        return accuracy(played_loss(m) for m in self.opponent_moves)

    @property
    def counts(self) -> Counter[Classification]:
        return Counter(m.classification for m in self.mistakes)

    @property
    def win_curve(self) -> list[int]:
        """Player's win probability (0-100) before and after each of their moves."""
        white = self.stored.game.user_color == "white"
        curve = []
        for m in self.user_moves:
            for evaluation in (m.eval_before, m.eval_after):
                win = win_percent(evaluation)
                curve.append(round(win if white else 100 - win))
        return curve


@dataclass(frozen=True)
class UserReport:
    username: str
    games: list[GameReport]
    pending: int  # imported but not analysed yet
    by_phase: dict[Phase, Counter[Classification]] = field(default_factory=dict)

    @property
    def acpl(self) -> float | None:
        moves = [m for g in self.games for m in g.user_moves]
        return sum(m.cp_loss for m in moves) / len(moves) if moves else None

    @property
    def counts(self) -> Counter[Classification]:
        total: Counter[Classification] = Counter()
        for game in self.games:
            total.update(game.counts)
        return total

    def worst_games(self, limit: int = 5) -> list[GameReport]:
        ranked = sorted(
            self.games,
            key=lambda g: (g.counts["blunder"], g.counts["mistake"], g.acpl or 0),
            reverse=True,
        )
        return [g for g in ranked if g.mistakes][:limit]


def build_game_report(stored: StoredGame, moves: list[MoveAnalysis]) -> GameReport:
    user_turn = chess.WHITE if stored.game.user_color == "white" else chess.BLACK
    user_moves = [m for m in moves if mover(m) == user_turn]
    return GameReport(
        stored=stored,
        user_moves=user_moves,
        opponent_moves=[m for m in moves if mover(m) != user_turn],
        mistakes=[m for m in user_moves if m.classification != "ok"],
    )


def build_user_report(username: str, games: list[GameReport], pending: int) -> UserReport:
    by_phase: dict[Phase, Counter[Classification]] = {phase: Counter() for phase in PHASES}
    for game in games:
        for m in game.mistakes:
            by_phase[m.phase][m.classification] += 1
    return UserReport(username=username, games=games, pending=pending, by_phase=by_phase)


def load_game_report(conn: sqlite3.Connection, game_id: int) -> GameReport | None:
    """None if the game does not exist or has not been analysed."""
    stored = repo.get_game(conn, game_id)
    if stored is None or stored.analyzed_depth is None:
        return None
    return build_game_report(stored, repo.get_move_analysis(conn, game_id))


def load_user_report(conn: sqlite3.Connection, username: str) -> UserReport:
    games = repo.list_counted_games(conn, username=username)
    analysed = [g for g in games if g.analyzed_depth is not None]
    reports = [build_game_report(g, repo.get_move_analysis(conn, g.id)) for g in analysed]
    return build_user_report(username, reports, pending=len(games) - len(analysed))


def mover(move: MoveAnalysis) -> chess.Color:
    # Read off the text: every page asks this of every move, and building boards is slow.
    return move.fen_before.split(" ", 2)[1] == "w"


def move_label(move: MoveAnalysis) -> str:
    """'12.' for a White move, '12...' for a Black move."""
    board = chess.Board(move.fen_before)
    return f"{board.fullmove_number}{'.' if board.turn == chess.WHITE else '...'}"


def best_line_san(move: MoveAnalysis, max_plies: int = 5) -> str:
    """Engine's principal variation for the position before the move, in SAN."""
    return line_san(move.fen_before, move.eval_before.pv, max_plies)


def line_san(fen: str, pv: tuple[str, ...], max_plies: int = 5) -> str:
    """A UCI line in SAN from the given position, cut at the first illegal move."""
    board = chess.Board(fen)
    line: list[chess.Move] = []
    for uci in pv[:max_plies]:
        try:
            candidate = chess.Move.from_uci(uci)
        except ValueError:
            break
        if not board.is_legal(candidate):
            break
        line.append(candidate)
        board.push(candidate)
    return chess.Board(fen).variation_san(line) if line else ""


def format_eval(evaluation: PositionEval) -> str:
    """White's point of view: '+0.35', '-1.20', '#3', '#-2'."""
    if evaluation.mate is not None:
        return f"#{evaluation.mate}"
    cp = evaluation.cp or 0
    if abs(cp) >= CHECKMATE_CP:  # checkmate already on the board
        return "1-0" if cp > 0 else "0-1"
    return f"{cp / 100:+.2f}"


@lru_cache(maxsize=8192)
def pgn_headers(pgn: str) -> chess.pgn.Headers:
    """The headers of a PGN, without reading its moves. Shared: do not change them."""
    return chess.pgn.read_headers(io.StringIO(pgn)) or chess.pgn.Headers({})


def ratings(pgn: str) -> tuple[int | None, int | None]:
    """White's and Black's rating in the PGN headers (post-game on Chess.com)."""
    headers = pgn_headers(pgn)
    white, black = (headers.get(key, "") for key in ("WhiteElo", "BlackElo"))
    return (int(white) if white.isdigit() else None, int(black) if black.isdigit() else None)


def opening_name(pgn: str) -> str | None:
    """Opening name from the PGN headers (Lichess `Opening`, Chess.com `ECOUrl`, or ECO)."""
    headers = pgn_headers(pgn)
    name = headers.get("Opening")
    if name:
        return name
    eco_url = headers.get("ECOUrl", "")  # Chess.com: .../openings/Sicilian-Defense-...
    if "/openings/" in eco_url:
        return eco_url.rsplit("/openings/", 1)[1].replace("-", " ")
    return headers.get("ECO")
