"""The player's openings: how each one starts on the board and how it goes for them."""

import io
from collections.abc import Iterable
from functools import lru_cache
from typing import Any

import chess.pgn

from teachess.engine.book import in_book, named_opening
from teachess.patterns.diagnosis import EARLY_MOVE, record
from teachess.patterns.facts import GameFacts
from teachess.patterns.stats import game_accuracy

RECENT_GAMES = 5


@lru_cache(maxsize=1024)  # the page asks again on every visit and with every filter
def opening_line(pgn: str, family: str | None) -> list[dict[str, str]]:
    """First moves of a game, up to the position that gives its opening family the name.

    Falls back on the last named position of the book; empty if the game never was in it.
    """
    game = chess.pgn.read_game(io.StringIO(pgn))
    if game is None:
        return []
    wanted = _plain(family or "")
    board = game.board()
    line: list[dict[str, str]] = []
    named = 0  # moves up to the last position with a name
    for move in game.mainline_moves():
        san = board.san(move)
        board.push(move)
        if not in_book(board):
            break
        line.append({"san": san, "uci": move.uci(), "fen": board.fen()})
        opening = named_opening(board)
        if opening is not None:
            named = len(line)
            if wanted and _plain(opening.name).startswith(wanted):
                break
    return line[:named]


def opening_record(facts: Iterable[GameFacts], family: str | None, color: str) -> dict[str, Any]:
    """Results of the finished games with one opening and colour."""
    return record(
        f
        for f in facts
        if f.outcome and f.opening_family == family and f.stored.game.user_color == color
    )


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
                "line": opening_line(games[0].stored.game.pgn, family),
                "recent": [
                    {
                        "game_id": f.game_id,
                        "opponent": f.opponent,
                        "outcome": f.outcome,
                        "played_at": f.stored.game.played_at,
                    }
                    for f in games[:RECENT_GAMES]
                ],
            }
        )
    return sorted(rows, key=lambda row: row["games"], reverse=True)


def _plain(name: str) -> str:
    return name.replace("'", "").replace("’", "").replace("-", " ").lower().strip()
