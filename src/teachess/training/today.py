"""Exercises of the day: own mistakes to solve again, the week and the weak phase.

Everything comes from the stored analysis and the stored answers, so building the page never
calls the engine.
"""

import hashlib
from collections.abc import Mapping, Sequence
from datetime import date, timedelta
from typing import Any

import chess

from teachess.engine.explain import explain_analysis
from teachess.engine.level import Level, mistake_level
from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import SERIOUS_WIN, win_percent
from teachess.patterns.diagnosis import phase_error_rates, recent_games, weak_phase
from teachess.patterns.facts import GameFacts, UserMove
from teachess.report.builder import best_line_san, move_label
from teachess.training.review import Attempt, group_attempts, next_review

DAILY_EXERCISES = 10  # counting the ones already answered

_LEVEL_ORDER: dict[Level | None, int] = {"visible": 0, "reach": 1, None: 1, "hard": 2}


def with_thoughts(
    exercises: list[dict[str, Any]], thoughts: Mapping[tuple[int, int], str]
) -> list[dict[str, Any]]:
    """Add what the player already said about each move (None if nothing)."""
    return [{**e, "thought": thoughts.get((e["game_id"], e["ply"]))} for e in exercises]


def today(
    facts: list[GameFacts],
    day: date,
    attempts: Sequence[Attempt] = (),
    limit: int = DAILY_EXERCISES,
) -> dict[str, Any]:
    """`facts` newest first. The same day always proposes the same exercises first."""
    all_analysed = [f for f in facts if f.analysed]
    analysed = recent_games(all_analysed)
    finding = weak_phase(analysed)
    phase = finding.metrics["phase"] if finding else None
    return {
        "exercises": exercises(all_analysed, day, phase, attempts, limit),
        "progress": _progress(day, attempts, {f.game_id for f in facts}),
        "focus": {
            "phase": phase,
            "games": len(analysed),
            "by_phase": phase_error_rates(analysed),
        },
        "week": _week(day, attempts),
        "streak": _streak(day, attempts),
    }


def exercises(
    games: list[GameFacts],
    day: date,
    phase: str | None,
    attempts: Sequence[Attempt] = (),
    limit: int = DAILY_EXERCISES,
) -> list[dict[str, Any]]:
    """What to solve today: failed exercises whose review is due, then new ones.

    New ones are serious errors of the latest games never tried before: first the ones the
    player could have seen, and among them those of the weak phase, shuffled once a day.
    Reviews may come from any analysed game.
    """
    history = group_attempts(attempts)
    due: list[tuple[date, GameFacts, UserMove]] = []
    candidates: list[tuple[GameFacts, UserMove]] = []
    recent = {f.game_id for f in recent_games(games)}
    for f in games:
        for um in f.user_moves:
            if not _is_exercise(um.move):
                continue
            tried = history.get((f.game_id, um.move.ply))
            if tried is None:
                if f.game_id in recent:
                    candidates.append((f, um))
                continue
            review = next_review(tried)
            if review is not None and review <= day:
                due.append((review, f, um))

    def order(item: tuple[GameFacts, UserMove]) -> tuple[int, bool, str]:
        f, um = item
        # A hash per exercise keeps the order stable when new games are imported.
        key = hashlib.sha256(f"{day}:{f.game_id}:{um.move.ply}".encode()).hexdigest()
        level = _LEVEL_ORDER[_level(f, um.move)]
        return (level, phase is not None and um.move.phase != phase, key)

    due.sort(key=lambda item: (item[0], item[1].game_id, item[2].move.ply))
    reviews = [_exercise(f, um, review=True) for _, f, um in due]
    fresh = [_exercise(f, um, review=False) for f, um in sorted(candidates, key=order)]
    done_today = sum(a.day == day for a in attempts)
    return (reviews + fresh)[: max(0, limit - done_today)]


def game_exercises(f: GameFacts, attempts: Sequence[Attempt] = ()) -> list[dict[str, Any]]:
    """Every serious error of one game, in order, also the ones already solved."""
    failed = {a.key for a in attempts if not a.solved}
    return [
        _exercise(f, um, review=(f.game_id, um.move.ply) in failed)
        for um in f.user_moves
        if _is_exercise(um.move)
    ]


def _progress(day: date, attempts: Sequence[Attempt], games: set[int]) -> dict[str, Any]:
    """Of every answer; the reviews to come, only of these `games`, not of the ones left out."""
    done = [a for a in attempts if a.day == day]
    listed = [a for a in attempts if a.game_id in games]
    reviews = [next_review(tried) for tried in group_attempts(listed).values()]
    pending = [review for review in reviews if review is not None and review > day]
    return {
        "done": len(done),
        "solved": sum(a.solved for a in done),
        "scheduled": len(pending),  # failed exercises that will come back later
        "next_review": min(pending).isoformat() if pending else None,
    }


def _week(day: date, attempts: Sequence[Attempt]) -> list[dict[str, Any]]:
    """What was answered on each of the last seven days, today last."""
    days = [day - timedelta(days=back) for back in range(6, -1, -1)]
    return [
        {
            "day": d.isoformat(),
            "done": sum(a.day == d for a in attempts),
            "solved": sum(a.day == d and a.solved for a in attempts),
        }
        for d in days
    ]


def _streak(day: date, attempts: Sequence[Attempt]) -> int:
    """Days in a row with some answer. Today only counts once there is one."""
    trained = {a.day for a in attempts}
    current = day if day in trained else day - timedelta(days=1)
    streak = 0
    while current in trained:
        streak += 1
        current -= timedelta(days=1)
    return streak


def _is_exercise(move: MoveAnalysis) -> bool:
    """A serious error with something better to find."""
    return (
        move.win_loss >= SERIOUS_WIN
        and move.best_move_san is not None
        and move.eval_before.best_move not in (None, move.uci)
    )


def _level(f: GameFacts, move: MoveAnalysis) -> Level | None:
    return mistake_level(move, explain_analysis(move), f.user_elo)


def _exercise(f: GameFacts, um: UserMove, review: bool) -> dict[str, Any]:
    move = um.move
    explanation = explain_analysis(move)
    white = win_percent(move.eval_before)
    is_white = chess.Board(move.fen_before).turn == chess.WHITE
    return {
        "id": f"{f.game_id}-{move.ply}",
        "game_id": f.game_id,
        "ply": move.ply,
        "opponent": f.opponent,
        "played_at": f.stored.game.played_at,
        "color": "white" if is_white else "black",
        "phase": move.phase,
        "fen": move.fen_before,
        "label": move_label(move),
        "played_san": move.san,
        "played_uci": move.uci,
        "best_san": move.best_move_san,
        "best_uci": move.eval_before.best_move,
        "best_line": best_line_san(move),
        "win_before": round(white if is_white else 100 - white, 1),
        "win_after": round(um.win_after, 1),
        "explanation": explanation.to_dict() if explanation else None,
        "level": mistake_level(move, explanation, f.user_elo),
        "review": review,  # failed before
    }
