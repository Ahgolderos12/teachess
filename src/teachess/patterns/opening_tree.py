"""The player's openings as a tree: what is played in every position they reach and how it goes."""

from collections import Counter
from itertools import islice
from typing import Any

import chess

from teachess.patterns.facts import GameFacts
from teachess.patterns.openings import first_moves, game_links, step

PLIES = 20  # moves 1 to 10: beyond that nearly every game goes its own way
MIN_GAMES = 2  # a position met once shows no habit
# Working out a position is the slow part, so a line only one game follows is left early. Up to
# here it is followed, in case the same position comes up with the moves in another order.
LONE_PLIES = 6
RECENT = 5


class _Spot:
    """A position, or a move from it, with the games that went through it."""

    def __init__(self) -> None:
        self.games: list[GameFacts] = []  # newest first, as they arrive

    def record(self) -> dict[str, int]:
        outcomes = Counter(f.outcome for f in self.games)
        return {
            "games": len(self.games),
            "wins": outcomes["win"],
            "draws": outcomes["draw"],
            "losses": outcomes["loss"],
        }


class _Position(_Spot):
    def __init__(self, fen: str, family: str | None) -> None:
        super().__init__()
        self.fen = fen
        self.family = family
        self.moves: dict[str, tuple[_Spot, str, str]] = {}  # by SAN: games, UCI, where it leads


def opening_tree(facts: list[GameFacts], color: str) -> dict[str, Any]:
    """Every position met at least twice with one colour; the first one is the start.

    The same position reached with the moves in another order is one. `once` counts the games that
    left a position with a move played a single time.
    """
    positions = _positions([f for f in facts if f.outcome and f.stored.game.user_color == color])
    start = _key(chess.STARTING_FEN)
    kept = [
        key for key, p in positions.items() if len(p.games) >= (1 if key == start else MIN_GAMES)
    ]
    index = {key: i for i, key in enumerate(kept)}
    rows: list[dict[str, Any]] = []
    for key in kept:
        position = positions[key]
        moves: list[dict[str, Any]] = [
            {"san": san, "uci": uci, "to": index[to], **spot.record()}
            for san, (spot, uci, to) in position.moves.items()
            if len(spot.games) >= MIN_GAMES
        ]
        rows.append(
            {
                "fen": position.fen,
                "opening": position.family,
                **position.record(),
                "moves": sorted(moves, key=lambda move: move["games"], reverse=True),
                "once": sum(len(s.games) < MIN_GAMES for s, _, _ in position.moves.values()),
                "recent": [f.game_id for f in position.games[:RECENT]],
            }
        )
    shown = {game_id for row in rows for game_id in row["recent"]}
    games = {row["game_id"]: row for row in game_links(f for f in facts if f.game_id in shown)}
    return {"positions": rows, "games": games}


def _positions(games: list[GameFacts]) -> dict[str, _Position]:
    lines = [
        tuple(islice(first_moves(f.stored.game.pgn), PLIES))
        for f in games
        if "[FEN " not in f.stored.game.pgn
    ]
    shared = Counter(line[:n] for line in lines for n in range(1, len(line) + 1))
    positions = {_key(chess.STARTING_FEN): _Position(chess.STARTING_FEN, None)}
    started = (f for f in games if "[FEN " not in f.stored.game.pgn)
    for game, line in zip(started, lines, strict=True):
        position = positions[_key(chess.STARTING_FEN)]
        position.games.append(game)
        been = {_key(position.fen)}
        for n, written in enumerate(line, start=1):
            if n > LONE_PLIES and shared[line[:n]] < MIN_GAMES:
                break
            move = step(position.fen, written)
            if move is None:
                break
            key = _key(move.fen)
            if key in been:  # going round in circles counts once
                break
            been.add(key)
            spot, _, _ = position.moves.setdefault(move.san, (_Spot(), move.uci, key))
            spot.games.append(game)
            position = positions.setdefault(key, _Position(move.fen, move.family))
            position.games.append(game)
    return positions


def _key(fen: str) -> str:
    return fen.rsplit(" ", 2)[0]  # without the move counters
