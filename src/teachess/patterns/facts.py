"""Per-game facts derived from the PGN headers and the stored engine analysis.

Everything here is measured, never guessed: results and clocks come from the PGN, and every
judgement about a move comes from the Stockfish analysis already saved in the database.
"""

import gc
import io
import re
import sqlite3
import threading
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from typing import Literal

import chess
import chess.pgn

from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import (
    ACCEPTABLE_WIN,
    MISTAKE_WIN,
    SERIOUS_WIN,
    accuracy,
    game_rating,
    game_rating_losses,
    played_loss,
    win_percent,
)
from teachess.patterns.opening_names import opening_family
from teachess.report.builder import mover, opening_name, pgn_headers

Outcome = Literal["win", "draw", "loss"]
TimeClass = Literal["bullet", "blitz", "rapid", "daily"]
TIME_CLASSES: tuple[TimeClass, ...] = ("bullet", "blitz", "rapid", "daily")
Termination = Literal[
    "checkmate", "resignation", "time", "abandoned", "agreement", "repetition",
    "stalemate", "insufficient", "other",
]  # fmt: skip

SCORE: dict[Outcome, float] = {"win": 1.0, "draw": 0.5, "loss": 0.0}

# A position counts as decided for the player below this win probability (percentage).
LOST_BELOW_WIN = 50.0
# Advantage considered decisive (win probability >= 80 % is about +3.8 pawns).
DECISIVE_WIN = 80.0
TIME_TROUBLE_FRACTION = 0.10  # less than 10 % of the base time left
# An error is hasty when played in `quick_seconds` with at least this share of the time left.
HASTY_MIN_CLOCK_FRACTION = 0.25


@dataclass(frozen=True)
class UserMove:
    """One of the player's moves with the context needed by the detectors."""

    move: MoveAnalysis
    move_number: int
    win_after: float  # player's win probability after the move (0-100)
    seconds_spent: float | None  # thinking time, from consecutive %clk values


@dataclass(frozen=True)
class SideCounts:
    """What one side did in a game, to compare both players area by area (see skills.py)."""

    opening_errors: int  # mistakes or worse in the opening
    blunders: int
    chances: int  # serious errors of the other side that it could answer
    taken: int  # of those, the ones answered well
    winning: bool  # it had a clearly won position...
    converted: bool  # ...and won the game
    clock_errors: int | None  # serious errors rushed or in time trouble, and losing on time


@dataclass(frozen=True)
class GameFacts:
    stored: StoredGame
    outcome: Outcome | None  # None for unfinished games ("*")
    termination: Termination
    base_seconds: int | None  # None for daily or unknown time controls
    increment: int
    opening: str | None
    opening_family: str | None
    user_elo: int | None  # as in the PGN: after the game on Chess.com, before on Lichess
    opponent_elo: int | None
    full_moves: int
    analysed: bool
    user_moves: tuple[UserMove, ...]  # empty if not analysed
    win_curve: tuple[float, ...]  # player's win probability after every ply (if analysed)
    # Ratings before the game (Chess.com ones are estimated, see estimate_pre_game_ratings).
    user_elo_before: int | None = None
    opponent_elo_before: int | None = None
    final_fen: str = chess.STARTING_FEN
    accuracy: float | None = None  # of the player, 0-100
    worth: int | None = None  # rating the player's moves were worth (scoring.game_rating)
    sides: tuple[SideCounts, SideCounts] | None = None  # the player and the rival, if analysed

    @property
    def game_id(self) -> int:
        return self.stored.id

    @property
    def score(self) -> float:
        return SCORE[self.outcome] if self.outcome else 0.0

    @property
    def points_lost(self) -> float:
        return 1.0 - self.score if self.outcome else 0.0

    @property
    def time_class(self) -> TimeClass:
        return time_class(self.base_seconds, self.increment)

    @property
    def opponent(self) -> str:
        game = self.stored.game
        return game.black if game.user_color == "white" else game.white

    def decisive_error(self) -> UserMove | None:
        """The player's first mistake or blunder after which the game never came back.

        Only for games the player did not win: the first move losing at least a mistake's
        worth of win probability after which the player's win probability stays below 50 %
        until the end. None if the game slipped away gradually or ended another way.
        """
        if self.outcome == "win" or not self.user_moves:
            return None
        for user_move in self.user_moves:
            if user_move.move.win_loss < SERIOUS_WIN:
                continue
            start = user_move.move.ply - 1  # index of this ply in win_curve
            if all(w < LOST_BELOW_WIN for w in self.win_curve[start:]):
                return user_move
        return None

    def clock_fraction(self, user_move: UserMove) -> float | None:
        """Share of the base time left after the move (0-1), if the clock is known."""
        if self.base_seconds is None or user_move.move.clock_seconds is None:
            return None
        return user_move.move.clock_seconds / self.base_seconds


def build_game_facts(stored: StoredGame, moves: list[MoveAnalysis] | None) -> GameFacts:
    game = stored.game
    headers = pgn_headers(game.pgn)
    final_board = _final_board(game.pgn, headers)
    base, increment = parse_time_control(game.time_control)
    user_color = chess.WHITE if game.user_color == "white" else chess.BLACK
    opening = opening_name(game.pgn)
    analysed = stored.analyzed_depth is not None and bool(moves)
    user_moves = _user_moves(moves or [], user_color, base, increment) if analysed else ()
    curve = tuple(_user_win(m, user_color) for m in moves or []) if analysed else ()
    elo_keys = ("WhiteElo", "BlackElo") if user_color == chess.WHITE else ("BlackElo", "WhiteElo")
    user_elo = _int_or_none(headers.get(elo_keys[0]))
    opponent_elo = _int_or_none(headers.get(elo_keys[1]))
    pre_game_in_pgn = game.platform != "chesscom"  # Lichess PGNs carry pre-game ratings
    outcome = outcome_for(game.result, game.user_color)
    termination = parse_termination(headers.get("Termination", ""), final_board)
    sides = None
    if analysed:
        rival_moves = _user_moves(moves or [], not user_color, base, increment)
        lost_on_time = termination == "time"
        sides = (
            _side_counts(
                user_moves, rival_moves, base, outcome == "win", lost_on_time and outcome == "loss"
            ),
            _side_counts(
                rival_moves, user_moves, base, outcome == "loss", lost_on_time and outcome == "win"
            ),
        )
    return GameFacts(
        stored=stored,
        outcome=outcome,
        termination=termination,
        base_seconds=base,
        increment=increment,
        opening=opening,
        opening_family=opening_family(opening),
        user_elo=user_elo,
        opponent_elo=opponent_elo,
        full_moves=final_board.fullmove_number - (1 if final_board.turn == chess.WHITE else 0),
        analysed=analysed,
        user_moves=user_moves,
        win_curve=curve,
        user_elo_before=user_elo if pre_game_in_pgn else None,
        opponent_elo_before=opponent_elo if pre_game_in_pgn else None,
        final_fen=final_board.fen(),
        accuracy=accuracy(played_loss(um.move) for um in user_moves),
        worth=game_rating(
            accuracy(game_rating_losses(um.move for um in user_moves)),
            user_elo,
            len(user_moves),
            SCORE[outcome] if outcome else None,
        ),
        sides=sides,
    )


def _side_counts(
    moves: tuple[UserMove, ...],
    rival_moves: tuple[UserMove, ...],
    base_seconds: int | None,
    won: bool,
    lost_on_time: bool,
) -> SideCounts:
    serious = [um for um in moves if um.move.win_loss >= SERIOUS_WIN]
    answers = {um.move.ply: um.move.win_loss for um in moves}
    chances = [
        answers[um.move.ply + 1]
        for um in rival_moves
        if um.move.win_loss >= SERIOUS_WIN and um.move.ply + 1 in answers
    ]
    winning = sustained_advantage(moves) is not None
    timed = base_seconds is not None and any(um.move.clock_seconds is not None for um in moves)
    return SideCounts(
        opening_errors=sum(
            um.move.phase == "opening" and um.move.win_loss >= MISTAKE_WIN for um in moves
        ),
        blunders=len(serious),
        chances=len(chances),
        taken=sum(loss < ACCEPTABLE_WIN for loss in chances),
        winning=winning,
        converted=winning and won,
        clock_errors=sum(_blames_clock(um, base_seconds) for um in serious) + lost_on_time
        if timed and base_seconds
        else None,
    )


def _blames_clock(um: UserMove, base_seconds: int | None) -> bool:
    """A move played in time trouble, or in a moment with plenty of time left."""
    if not base_seconds or um.move.clock_seconds is None:
        return False
    left = um.move.clock_seconds / base_seconds
    if left < TIME_TROUBLE_FRACTION:
        return True
    spent = um.seconds_spent
    return (
        spent is not None
        and spent <= quick_seconds(base_seconds)
        and left >= HASTY_MIN_CLOCK_FRACTION
    )


def quick_seconds(base_seconds: int) -> float:
    """Longest thinking time that counts as playing without thinking."""
    return max(2.0, base_seconds / 100)


def sustained_advantage(moves: tuple[UserMove, ...]) -> UserMove | None:
    """First of two consecutive own moves leaving a decisive advantage."""
    for current, following in zip(moves, moves[1:], strict=False):
        if current.win_after >= DECISIVE_WIN and following.win_after >= DECISIVE_WIN:
            return current
    return None


def moves_of(
    facts: GameFacts, moves: Sequence[MoveAnalysis], *, by_user: bool
) -> tuple[UserMove, ...]:
    """One side's moves, with the win probability and the clock seen from that side."""
    if by_user:
        return facts.user_moves
    rival = chess.BLACK if facts.stored.game.user_color == "white" else chess.WHITE
    return _user_moves(moves, rival, facts.base_seconds, facts.increment)


_MOVE_NUMBER = re.compile(r"(?<![\d.:])(\d+)\.+\s?[KQRBNOa-h]")


def _final_board(pgn: str, headers: chess.pgn.Headers) -> chess.Board:
    """Chess.com writes the last position in the headers: far quicker than playing the moves."""
    try:
        board = chess.Board(headers["CurrentPosition"])
        # In most of the older games that position says it is move 1, 2 or 3.
        numbers = _MOVE_NUMBER.findall(pgn[pgn.rfind("]\n") + 1 :][-400:])
        if numbers:
            board.fullmove_number = int(numbers[-1]) + (board.turn == chess.WHITE)
        return board
    except (KeyError, ValueError):
        pgn_game = chess.pgn.read_game(io.StringIO(pgn))
        return pgn_game.end().board() if pgn_game is not None else chess.Board()


# Facts of each game, by database and id, with what they were read from. Every page needs those
# of all the games, and a game only changes when it is analysed again.
_known: dict[tuple[str, int], tuple[tuple[StoredGame, int], GameFacts]] = {}
_known_lock = threading.Lock()


@contextmanager
def _no_collection() -> Iterator[None]:
    """Python's garbage collector goes over everything again and again while hundreds of
    thousands of moves are read, and none of them is garbage."""
    enabled = gc.isenabled()
    gc.disable()
    try:
        yield
    finally:
        gc.freeze()  # they stay for as long as Teachess is open: no need to look at them again
        if enabled:
            gc.enable()


def load_facts(conn: sqlite3.Connection, username: str) -> list[GameFacts]:
    """Facts for the player's games, newest first; without the casual ones if they
    do not want them counted.

    Everything worked out from several games must start here, so that it respects that choice.
    """
    database = conn.execute("PRAGMA database_list").fetchone()[2]
    versions = repo.list_analysis_versions(conn)
    facts = []
    with _known_lock, _no_collection():  # several pages ask at once: the first one does the work
        for stored in repo.list_games(conn, username=username):
            source = (stored, versions.get(stored.id, 0))
            known = _known.get((database, stored.id)) if database else None
            if known is None or known[0] != source:
                moves = repo.get_move_analysis(conn, stored.id) if stored.analyzed_depth else None
                known = (source, build_game_facts(stored, moves))
                if database:
                    _known[database, stored.id] = known
            facts.append(known[1])
    facts = estimate_pre_game_ratings(facts)
    if not repo.get_preferences(conn).count_casual:
        facts = [f for f in facts if f.stored.game.rated is not False]
    return facts


def estimate_pre_game_ratings(facts: list[GameFacts]) -> list[GameFacts]:
    """Fill the pre-game ratings of Chess.com games, whose PGN has post-game ratings.

    The player's rating before a game is the one they finished their previous game of the
    same time class with (imported games are consecutive, so this is nearly exact). The
    rival's is their post-game rating corrected by what the player won or lost, since
    rating changes are roughly zero-sum. The first game of each class has no previous game:
    its change is estimated with the Elo formula. Order of `facts` is preserved.
    """
    estimated: dict[int, GameFacts] = {}
    chesscom = [f for f in facts if f.stored.game.platform == "chesscom" and f.user_elo]
    for time_class in {f.time_class for f in chesscom}:
        games = sorted(
            (f for f in chesscom if f.time_class == time_class),
            key=lambda f: (f.stored.sort_date, f.game_id),
        )
        k = _k_factor([f for f in games if f.stored.game.rated is not False])
        previous: int | None = None
        for f in games:
            after = f.user_elo or 0
            if f.stored.game.rated is False:  # it moved no rating
                estimated[f.game_id] = replace(
                    f, user_elo_before=after, opponent_elo_before=f.opponent_elo
                )
                previous = after  # the rating the player had then
                continue
            if previous is not None:
                change = after - previous
            elif f.opponent_elo and f.outcome:
                change = _elo_change(after, f.opponent_elo, f.score, k)
            else:
                change = 0
            estimated[f.game_id] = replace(
                f,
                user_elo_before=after - change,
                opponent_elo_before=f.opponent_elo + change if f.opponent_elo else None,
            )
            previous = after
    return [estimated.get(f.game_id, f) for f in facts]


def _k_factor(games: list[GameFacts]) -> float:
    """Typical rating change per game, from consecutive games (about K/2 for even games)."""
    changes = sorted(
        abs((b.user_elo or 0) - (a.user_elo or 0)) for a, b in zip(games, games[1:], strict=False)
    )
    if len(changes) < 3:
        return 16.0
    return max(4.0, min(40.0, 2.0 * changes[len(changes) // 2]))


def _elo_change(user_after: int, opponent_after: int, score: float, k: float) -> int:
    """Player's rating change, solved from post-game ratings with the Elo formula."""
    change = 0.0
    for _ in range(5):  # converges in a couple of iterations
        gap = (opponent_after + change) - (user_after - change)
        expected = 1 / (1 + 10 ** (gap / 400))
        change = k * (score - expected)
    return round(change)


def outcome_for(result: str, user_color: str) -> Outcome | None:
    if result == "1/2-1/2":
        return "draw"
    if result not in ("1-0", "0-1"):
        return None
    white_won = result == "1-0"
    return "win" if white_won == (user_color == "white") else "loss"


def time_class(base_seconds: int | None, increment: int) -> TimeClass:
    """Chess.com-style class from the estimated duration (base + 40 × increment)."""
    if base_seconds is None:
        return "daily"
    estimate = base_seconds + 40 * increment
    return "bullet" if estimate < 180 else "blitz" if estimate < 600 else "rapid"


def parse_time_control(time_control: str | None) -> tuple[int | None, int]:
    """'600+5' -> (600, 5); '300' -> (300, 0); daily ('1/86400') or unknown -> (None, 0)."""
    if not time_control:
        return None, 0
    match = re.fullmatch(r"(\d+)(?:\+(\d+))?", time_control.strip())
    if match is None:
        return None, 0
    return int(match.group(1)), int(match.group(2) or 0)


def parse_termination(text: str, final_board: chess.Board) -> Termination:
    """Classify the PGN `Termination` header (Chess.com wording or Lichess codes)."""
    lowered = text.lower()
    if final_board.is_checkmate() or "checkmate" in lowered:
        return "checkmate"
    rules: list[tuple[str, Termination]] = [
        ("resign", "resignation"),
        ("abandon", "abandoned"),
        ("insufficient", "insufficient"),
        ("time", "time"),  # "won on time", "Time forfeit"
        ("agreement", "agreement"),
        ("repetition", "repetition"),
        ("stalemate", "stalemate"),
    ]
    for needle, kind in rules:
        if needle in lowered:
            return kind
    if final_board.is_stalemate():
        return "stalemate"
    return "other"


def _user_moves(
    moves: Sequence[MoveAnalysis], user_color: chess.Color, base: int | None, increment: int
) -> tuple[UserMove, ...]:
    result = []
    previous_clock: float | None = float(base) if base is not None else None
    for m in moves:
        if mover(m) != user_color:
            continue
        spent = None
        if previous_clock is not None and m.clock_seconds is not None:
            spent = max(0.0, previous_clock - m.clock_seconds + increment)
        previous_clock = m.clock_seconds
        result.append(
            UserMove(
                move=m,
                move_number=int(m.fen_before.rsplit(" ", 1)[1]),
                win_after=_user_win(m, user_color),
                seconds_spent=spent,
            )
        )
    return tuple(result)


def _user_win(move: MoveAnalysis, user_color: chess.Color) -> float:
    white = win_percent(move.eval_after)
    return white if user_color == chess.WHITE else 100.0 - white


def _int_or_none(text: str | None) -> int | None:
    try:
        return int(text) if text else None
    except ValueError:
        return None
