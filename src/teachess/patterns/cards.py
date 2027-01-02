"""What the list of games shows of each one: how it ended, why it was decided and badges."""

from collections import Counter
from collections.abc import Sequence
from typing import Any

import chess

from teachess.engine.badges import Badge, analysis_badge
from teachess.engine.explain import explain_analysis
from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import win_percent
from teachess.patterns.diagnosis import sustained_advantage
from teachess.patterns.facts import GameFacts
from teachess.patterns.story import key_moment
from teachess.report.builder import move_label

# The badges worth a look in a list, from best to worst; the rest say little on their own.
NOTABLE_BADGES: tuple[Badge, ...] = ("brilliant", "great", "mistake", "miss", "blunder")


def game_card(facts: GameFacts, moves: Sequence[MoveAnalysis]) -> dict[str, Any]:
    """Read off the stored analysis. `moves` empty: the game is not analysed."""
    moment = key_moment(facts, moves) if moves else None
    counts = _own_badges(facts, moves)
    return {
        "termination": facts.termination,
        "full_moves": facts.full_moves,
        "final_fen": facts.final_fen,
        "last_move": _last_move(moves),
        "moment": _moment(facts, moves, moment) if moment else None,
        "badges": {badge: counts[badge] for badge in NOTABLE_BADGES if counts[badge]},
        "slipped": facts.outcome in ("draw", "loss")
        and sustained_advantage(facts.user_moves) is not None,
    }


def _last_move(moves: Sequence[MoveAnalysis]) -> dict[str, Any] | None:
    """The mate or whatever was played last. Read off the analysis: playing the PGN is slow."""
    if not moves:
        return None
    return {"uci": moves[-1].uci, "badge": analysis_badge(moves[-1], _previous(moves, moves[-1]))}


def _moment(
    facts: GameFacts, moves: Sequence[MoveAnalysis], moment: MoveAnalysis
) -> dict[str, Any]:
    board = chess.Board(moment.fen_before)
    white = facts.stored.game.user_color == "white"
    by_user = (board.turn == chess.WHITE) == white
    explanation = explain_analysis(moment)
    before, after = (
        round(win if white else 100 - win)
        for win in (win_percent(moment.eval_before), win_percent(moment.eval_after))
    )
    board.push_uci(moment.uci)
    return {
        "ply": moment.ply,
        "move": f"{move_label(moment)}{moment.san}",
        "uci": moment.uci,
        "fen": board.fen(),
        "by_user": by_user,
        "badge": analysis_badge(moment, _previous(moves, moment)),
        "why": explanation.text if explanation else None,
        "names_best": explanation is not None and explanation.reveals_best,
        "win_before": before,
        "win_after": after,
    }


def _own_badges(facts: GameFacts, moves: Sequence[MoveAnalysis]) -> Counter[Badge]:
    return Counter(analysis_badge(um.move, _previous(moves, um.move)) for um in facts.user_moves)


def _previous(moves: Sequence[MoveAnalysis], move: MoveAnalysis) -> MoveAnalysis | None:
    index = move.ply - 2
    return moves[index] if index >= 0 else None
