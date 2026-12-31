"""Rows of the games list, kept in memory: a game only changes when it is analysed again."""

import sqlite3
from typing import Any

from teachess.api import serializers
from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.scoring import accuracy
from teachess.patterns.cards import game_card
from teachess.patterns.facts import build_game_facts
from teachess.patterns.ratings import rating_changes
from teachess.patterns.story import MIN_GAMES_FOR_AVERAGE
from teachess.report.builder import build_game_report

_Key = tuple[StoredGame, int]  # the game as stored and the version of its analysis


class GamesList:
    def __init__(self) -> None:
        self._rows: dict[int, tuple[_Key, dict[str, Any]]] = {}

    def load(self, conn: sqlite3.Connection, user: str | None, limit: int) -> dict[str, Any]:
        """Newest first. The average only makes sense for one player with enough games."""
        stored = repo.list_games(conn, username=user)
        versions = repo.list_analysis_versions(conn)
        changes = rating_changes(stored)
        rows = [
            self._row(conn, (g, versions.get(g.id, 0))) | {"rating_change": changes.get(g.id)}
            for g in stored[:limit]
        ]
        return {"games": rows, "average_accuracy": _average(conn, stored)}

    def _row(self, conn: sqlite3.Connection, key: _Key) -> dict[str, Any]:
        game = key[0]
        known = self._rows.get(game.id)
        if known is not None and known[0] == key:
            return known[1]
        moves = repo.get_move_analysis(conn, game.id) if game.analyzed_depth is not None else []
        report = build_game_report(game, moves) if game.analyzed_depth is not None else None
        row = serializers.game_row(game, report) | game_card(build_game_facts(game, moves), moves)
        self._rows[game.id] = (key, row)
        return row


def _average(conn: sqlite3.Connection, games: list[StoredGame]) -> float | None:
    """Mean over every move, like the accuracy in the Progress page."""
    users = {g.game.username for g in games}
    if len(users) != 1:
        return None
    losses = repo.list_user_win_losses(conn, users.pop())
    if len(losses) < MIN_GAMES_FOR_AVERAGE:
        return None
    average = accuracy(loss for game in losses.values() for loss in game)
    return None if average is None else round(average, 1)
