"""Engine-independent types, so analysis logic can be tested without Stockfish."""

from dataclasses import dataclass
from typing import Literal, Protocol

import chess

# Score used for a position where checkmate is already on the board (no "mate in N" remains).
CHECKMATE_CP = 100_000

# Depth of the first pass, which makes a game readable in seconds. The full-depth analysis
# (TEACHESS_DEPTH) replaces it afterwards in the background.
QUICK_DEPTH = 12

ENGINE_LINES = 2  # moves scored per position: the best one and its closest alternative

# What a stored game analysis contains. Raise it when analyses made before are worth redoing:
# the sync upgrades older ones in the background. 2: second-best move, depth 18 by default.
ANALYSIS_VERSION = 2


@dataclass(frozen=True)
class PositionEval:
    """Engine verdict for one position. Scores are from White's point of view."""

    cp: int | None  # centipawns; None when the position is a forced mate
    mate: int | None  # moves to mate (positive: White mates); None otherwise
    best_move: str | None  # UCI; None when the game is over
    pv: tuple[str, ...]  # principal variation in UCI
    depth: int
    # Score of the second-best move, to know whether the best one was the only good move.
    # Both None when it was not measured or there is a single legal move.
    second_cp: int | None = None
    second_mate: int | None = None

    @property
    def second(self) -> "PositionEval | None":
        if self.second_cp is None and self.second_mate is None:
            return None
        return PositionEval(self.second_cp, self.second_mate, None, (), self.depth)


class Engine(Protocol):
    def analyse(self, board: chess.Board, depth: int) -> PositionEval: ...


Classification = Literal["ok", "inaccuracy", "mistake", "blunder"]
Phase = Literal["opening", "middlegame", "endgame"]


@dataclass(frozen=True)
class MoveAnalysis:
    """Engine verdict on one move actually played in a game."""

    ply: int  # 1-based half-move index
    san: str
    uci: str
    fen_before: str
    eval_before: PositionEval  # holds the engine's best move for the position
    eval_after: PositionEval
    best_move_san: str | None
    cp_loss: int  # from the mover's point of view, never negative
    win_loss: float  # drop in the mover's win probability (percentage points), never negative
    classification: Classification  # based on win_loss
    phase: Phase
    clock_seconds: float | None  # mover's remaining time after the move, from %clk
