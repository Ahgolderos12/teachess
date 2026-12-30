"""The memory page: what the player said, what Stockfish measures and what the coach supposes.

The three levels of certainty are kept apart on purpose. Suppositions follow fixed rules over
the measured mistakes and the player's own words; the player confirms or rejects them, and a
rejected one is never used again.
"""

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import chess

from teachess.memory.mistakes import ALLOWED_KINDS, Mistake, player_mistakes
from teachess.memory.models import Thought
from teachess.patterns.diagnosis import DEFAULT_WINDOW, diagnose
from teachess.patterns.facts import GameFacts

MAX_MEASURED = 4
MAX_EXAMPLES = 3

# How much evidence a supposition needs.
_MIN_ERRORS = 3
_MIN_GAMES = 2
_REPLY_SHARE = 0.5
_MISSED_SHARE = 0.3
_MIN_HURRY = 2

SUPPOSITION_KINDS = ("misses_reply", "misses_chances", "hurries")


@dataclass(frozen=True)
class Supposition:
    kind: str
    text: str
    evidence: str
    examples: tuple[dict[str, Any], ...]


def player_memory(
    facts: list[GameFacts], thoughts: Sequence[Thought], verdicts: Mapping[str, bool]
) -> dict[str, Any]:
    """`facts` and `thoughts` newest first."""
    diagnosis = diagnose(facts)
    return {
        "games": diagnosis["window"]["games"],
        "said": [thought_dict(t) for t in thoughts],
        "measured": [
            {"kind": f["kind"], "title": f["title"], "text": f["summary"]}
            for f in diagnosis["findings"][:MAX_MEASURED]
        ],
        "supposed": [
            {
                "kind": s.kind,
                "text": s.text,
                "evidence": s.evidence,
                "examples": list(s.examples),
                "agrees": verdicts.get(s.kind),  # None: the player has not answered
            }
            for s in suppositions(facts, thoughts)
        ],
    }


def thought_dict(thought: Thought) -> dict[str, Any]:
    board = chess.Board(thought.fen_before)
    dots = "." if board.turn == chess.WHITE else "..."
    return {
        "game_id": thought.game_id,
        "ply": thought.ply,
        "move": f"{board.fullmove_number}{dots}{thought.san}",
        "opponent": thought.opponent,
        "played_at": thought.played_at,
        "text": thought.text,
        "updated_at": thought.updated_at,
    }


def suppositions(facts: list[GameFacts], thoughts: Sequence[Thought]) -> list[Supposition]:
    recent = [f for f in facts if f.analysed][:DEFAULT_WINDOW]
    serious = [m for m in player_mistakes(recent) if m.serious]
    found = [
        _by_kind(
            serious,
            ALLOWED_KINDS,
            _REPLY_SHARE,
            "misses_reply",
            "Te centras en tu idea y te falta mirar qué puede responder el rival.",
            "el rival tenía una respuesta fuerte",
        ),
        _by_kind(
            serious,
            ("missed",),
            _MISSED_SHARE,
            "misses_chances",
            "Juegas la jugada que tenías pensada sin buscar antes si hay algo que gane.",
            "había una jugada que ganaba",
        ),
        _hurry(thoughts),
    ]
    return [s for s in found if s]


def _by_kind(
    serious: Sequence[Mistake],
    kinds: Iterable[str],
    share: float,
    kind: str,
    text: str,
    reason: str,
) -> Supposition | None:
    hits = [m for m in serious if m.kind in tuple(kinds)]
    games = {m.facts.game_id for m in hits}
    if len(hits) < _MIN_ERRORS or len(games) < _MIN_GAMES or len(hits) < share * len(serious):
        return None
    return Supposition(
        kind,
        text,
        f"En {len(hits)} de tus {len(serious)} últimos errores serios {reason}.",
        tuple(m.to_dict() for m in hits[:MAX_EXAMPLES]),
    )


def _hurry(thoughts: Sequence[Thought]) -> Supposition | None:
    hits = [t for t in thoughts if "prisa" in t.text.lower()]
    if len(hits) < _MIN_HURRY:
        return None
    return Supposition(
        "hurries",
        "La prisa te hace fallar jugadas que verías con calma.",
        f"Me has hablado de prisa en {len(hits)} de las {len(thoughts)} jugadas que me has "
        "contado.",
        tuple(
            {k: d[k] for k in ("game_id", "ply", "move", "opponent")}
            for d in map(thought_dict, hits[:MAX_EXAMPLES])
        ),
    )
