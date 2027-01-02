"""The player's openings: how each one starts on the board and how it goes for them."""

import re
from collections import Counter
from collections.abc import Iterable, Iterator
from functools import lru_cache
from typing import Any, NamedTuple

import chess

from teachess.engine.book import in_book, named_opening
from teachess.patterns.diagnosis import EARLY_MOVE, record
from teachess.patterns.facts import GameFacts
from teachess.patterns.opening_names import opening_family
from teachess.patterns.stats import game_accuracy

RECENT_GAMES = 5
_HEADERS = re.compile(r"(?:\s*\[[^\n]*(?:\n|$))*")
_TOKEN = re.compile(r"\{[^}]*\}|;[^\n]*|[()]|[^\s{}();]+")
_MOVE = re.compile(r"(?:\d+\.+)?([KQRBNa-hO0][^\s.]*)$")


class Step(NamedTuple):
    """A move of an opening and the position it reaches."""

    san: str
    uci: str
    fen: str
    known: bool  # the position is in the book
    family: str | None  # the opening the position gives its name to, if any


def first_moves(pgn: str) -> Iterator[str]:
    """Main-line moves as written, one by one: reading only the opening of a PGN is much
    faster than parsing it all, and Aperturas needs that of every game."""
    depth = 0
    for token in _TOKEN.finditer(pgn, headers.end() if (headers := _HEADERS.match(pgn)) else 0):
        text = token[0]
        if text in "()":
            depth += 1 if text == "(" else -1
        elif depth == 0 and text[0] not in "{;" and (move := _MOVE.match(text)):
            yield move[1]


@lru_cache(maxsize=32768)  # games share their first moves: each position is worked out once
def step(fen: str, san: str) -> Step | None:
    """Plays a move; None if it is not legal there."""
    board = chess.Board(fen)
    try:
        move = board.parse_san(san)
    except ValueError:
        return None
    clean = board.san(move)
    board.push(move)
    opening = named_opening(board)
    family = opening_family(opening.name) if opening else None
    return Step(clean, move.uci(), board.fen(), in_book(board), family)


def opening_line(pgn: str, family: str | None) -> tuple[Step, ...]:
    """First moves of a game, up to the position that gives its opening family the name.

    Falls back on the last named position of the book; empty if the game never was in it.
    """
    if "[FEN " in pgn:  # it did not start from the usual position
        return ()
    wanted = opening_family(family)
    fen = chess.STARTING_FEN
    line: list[Step] = []
    named = 0  # moves up to the last position with a name
    for san in first_moves(pgn):
        move = step(fen, san)
        if move is None or not move.known:
            break
        line.append(move)
        fen = move.fen
        if move.family is not None:
            named = len(line)
            if wanted and move.family == wanted:
                break
    return tuple(line[:named])


def line_json(line: Iterable[Step]) -> list[dict[str, str]]:
    return [{"san": m.san, "uci": m.uci, "fen": m.fen} for m in line]


def _usual_line(games: list[GameFacts], family: str) -> tuple[Step, ...]:
    """The way the opening is reached most often; the latest one on a tie."""
    lines = Counter(opening_line(f.stored.game.pgn, family) for f in games)
    return lines.most_common(1)[0][0]


def opening_record(facts: Iterable[GameFacts], family: str | None, color: str) -> dict[str, Any]:
    """Results of the finished games with one opening and colour."""
    return record(
        f
        for f in facts
        if f.outcome and f.opening_family == family and f.stored.game.user_color == color
    )


def game_links(games: Iterable[GameFacts]) -> list[dict[str, Any]]:
    return [
        {
            "game_id": f.game_id,
            "opponent": f.opponent,
            "outcome": f.outcome,
            "played_at": f.stored.game.played_at,
        }
        for f in games
    ]


def player_openings(facts: list[GameFacts]) -> list[dict[str, Any]]:
    """Every opening and colour the player has finished a game with, most played first."""
    groups: dict[tuple[str, str], list[GameFacts]] = {}
    for f in facts:
        if f.outcome and f.opening_family:
            groups.setdefault((f.opening_family, f.stored.game.user_color), []).append(f)
    rows = []
    for (family, color), games in groups.items():
        accuracies = [a for f in games if (a := game_accuracy(f)) is not None]
        rows.append(
            {
                "opening": family,
                "color": color,
                **record(games),
                "accuracy": round(sum(accuracies) / len(accuracies), 1) if accuracies else None,
                "decided_early": sum(
                    (error := f.decisive_error()) is not None and error.move_number <= EARLY_MOVE
                    for f in games
                    if f.analysed
                ),
                "line": line_json(_usual_line(games, family)),
                "recent": game_links(games[:RECENT_GAMES]),
            }
        )
    return sorted(rows, key=lambda row: row["games"], reverse=True)
