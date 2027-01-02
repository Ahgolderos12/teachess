"""SQLite schema, versioned with PRAGMA user_version."""

import sqlite3
from typing import Any

import chess

from teachess.engine.models import PositionEval
from teachess.engine.scoring import classify, win_loss

SCHEMA_VERSION = 10

_SCHEMA_V1 = """
CREATE TABLE games (
    id INTEGER PRIMARY KEY,
    platform TEXT NOT NULL,
    external_id TEXT NOT NULL,
    username TEXT NOT NULL COLLATE NOCASE,
    user_color TEXT NOT NULL CHECK (user_color IN ('white', 'black')),
    white TEXT NOT NULL,
    black TEXT NOT NULL,
    result TEXT NOT NULL,
    time_control TEXT,
    played_at TEXT,
    url TEXT,
    pgn TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    analyzed_depth INTEGER,
    UNIQUE (platform, external_id)
);
CREATE INDEX games_username ON games (username);

CREATE TABLE move_analysis (
    game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    ply INTEGER NOT NULL,
    san TEXT NOT NULL,
    uci TEXT NOT NULL,
    fen_before TEXT NOT NULL,
    before_cp INTEGER,
    before_mate INTEGER,
    before_best TEXT,
    before_pv TEXT NOT NULL,
    before_depth INTEGER NOT NULL,
    after_cp INTEGER,
    after_mate INTEGER,
    after_best TEXT,
    after_pv TEXT NOT NULL,
    after_depth INTEGER NOT NULL,
    best_move_san TEXT,
    cp_loss INTEGER NOT NULL,
    classification TEXT NOT NULL,
    phase TEXT NOT NULL,
    clock_seconds REAL,
    PRIMARY KEY (game_id, ply)
);

CREATE TABLE position_evals (
    fen TEXT NOT NULL,
    depth INTEGER NOT NULL,  -- requested depth (cache key)
    cp INTEGER,
    mate INTEGER,
    best_move TEXT,
    pv TEXT NOT NULL,
    reached_depth INTEGER NOT NULL,
    PRIMARY KEY (fen, depth)
);
"""


class SchemaVersionError(RuntimeError):
    pass


def migrate(conn: sqlite3.Connection) -> None:
    """Bring the database up to SCHEMA_VERSION: everything or nothing, one connection at a time.

    Two connections often open a new database at once (the page and the sync). Without the lock,
    one could repeat a step that the other had done and leave an older version number behind,
    and then the database would never open again.
    """
    if _stored_version(conn) == SCHEMA_VERSION:
        return
    conn.execute("BEGIN IMMEDIATE")
    with conn:
        version = _stored_version(conn)  # again: another connection may have done it meanwhile
        for number, step in enumerate(_STEPS, start=1):
            if version < number:
                step(conn)
                conn.execute(f"PRAGMA user_version = {number}")


def _stored_version(conn: sqlite3.Connection) -> int:
    version: int = conn.execute("PRAGMA user_version").fetchone()[0]
    if version > SCHEMA_VERSION:
        raise SchemaVersionError(
            f"La base de datos tiene la versión {version}, más nueva que la soportada "
            f"({SCHEMA_VERSION})."
        )
    return version


# The steps run inside the transaction of `migrate`: none may commit (nor use `executescript`).


def _migrate_to_v1(conn: sqlite3.Connection) -> None:
    for statement in _SCHEMA_V1.split(";"):
        conn.execute(statement)


def _migrate_to_v2(conn: sqlite3.Connection) -> None:
    """Add win_loss and reclassify stored moves by win probability instead of centipawns."""
    conn.execute("ALTER TABLE move_analysis ADD COLUMN win_loss REAL NOT NULL DEFAULT 0")
    rows = conn.execute(
        "SELECT game_id, ply, uci, fen_before, before_cp, before_mate, before_best, "
        "after_cp, after_mate FROM move_analysis"
    ).fetchall()
    conn.executemany(
        "UPDATE move_analysis SET win_loss = ?, classification = ? WHERE game_id = ? AND ply = ?",
        [_rescore(row) for row in rows],
    )


def _migrate_to_v3(conn: sqlite3.Connection) -> None:
    """Small key-value store shared by the MCP server and the web (e.g. the Teacher's board)."""
    conn.execute(
        "CREATE TABLE ui_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, "
        "updated_at TEXT NOT NULL)"
    )


def _migrate_to_v4(conn: sqlite3.Connection) -> None:
    """Score of the second-best move, and which version of the analysis each game has."""
    for statement in (
        "ALTER TABLE move_analysis ADD COLUMN before_second_cp INTEGER",
        "ALTER TABLE move_analysis ADD COLUMN before_second_mate INTEGER",
        "ALTER TABLE position_evals ADD COLUMN second_cp INTEGER",
        "ALTER TABLE position_evals ADD COLUMN second_mate INTEGER",
        "ALTER TABLE position_evals ADD COLUMN lines INTEGER NOT NULL DEFAULT 1",
        "ALTER TABLE games ADD COLUMN analysis_version INTEGER NOT NULL DEFAULT 1",
    ):
        conn.execute(statement)


def _migrate_to_v5(conn: sqlite3.Connection) -> None:
    """Answers to the exercises, for spaced repetition: the first one of each day counts."""
    conn.execute(
        "CREATE TABLE exercise_attempts ("
        "game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE, "
        "ply INTEGER NOT NULL, "
        "day TEXT NOT NULL, "  # local date
        "solved INTEGER NOT NULL, "
        "move TEXT, "  # UCI; NULL if the player asked for the solution
        "attempted_at TEXT NOT NULL, "
        "PRIMARY KEY (game_id, ply, day))"
    )


def _migrate_to_v6(conn: sqlite3.Connection) -> None:
    """The player's memory: what they were thinking, and what they say about our guesses."""
    conn.execute(
        "CREATE TABLE player_thoughts ("
        "game_id INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE, "
        "ply INTEGER NOT NULL, "
        "text TEXT NOT NULL, "
        "updated_at TEXT NOT NULL, "
        "PRIMARY KEY (game_id, ply))"
    )
    conn.execute(
        "CREATE TABLE supposition_verdicts ("
        "username TEXT NOT NULL COLLATE NOCASE, "
        "kind TEXT NOT NULL, "
        "agrees INTEGER NOT NULL, "
        "updated_at TEXT NOT NULL, "
        "PRIMARY KEY (username, kind))"
    )


def _migrate_to_v7(conn: sqlite3.Connection) -> None:
    """Rows of the games list, already worked out: with a long history they take a while."""
    conn.execute(
        "CREATE TABLE game_cards ("
        "game_id INTEGER PRIMARY KEY REFERENCES games (id) ON DELETE CASCADE, "
        "stamp TEXT NOT NULL, "  # what it was made from; another one: out of date
        "row TEXT NOT NULL)"
    )


def _migrate_to_v8(conn: sqlite3.Connection) -> None:
    """Relabel the stored moves with the limits of Chess.com; the losses do not change."""
    rows = conn.execute("SELECT game_id, ply, win_loss FROM move_analysis").fetchall()
    conn.executemany(
        "UPDATE move_analysis SET classification = ? WHERE game_id = ? AND ply = ?",
        [(classify(loss), game_id, ply) for game_id, ply, loss in rows],
    )


def _migrate_to_v9(conn: sqlite3.Connection) -> None:
    """Which games count for the rating. Lichess writes it in the PGN (always the first header);
    Chess.com only in its lists, so the history is read again to learn it."""
    conn.execute("ALTER TABLE games ADD COLUMN rated INTEGER")  # NULL: unknown
    for rated, kind in ((1, "rated"), (0, "casual")):
        conn.execute(
            "UPDATE games SET rated = ? WHERE platform <> 'chesscom' AND pgn LIKE ?",
            (rated, f'[Event "{kind}%'),
        )
    conn.execute("DELETE FROM ui_state WHERE key LIKE 'history:chesscom:%'")


def _migrate_to_v10(conn: sqlite3.Connection) -> None:
    """One spelling per player, the one the platform writes: 'bob' and 'Bob' are the same."""
    rows = conn.execute(
        "SELECT username, CASE user_color WHEN 'white' THEN white ELSE black END "
        "FROM games ORDER BY COALESCE(played_at, ''), id"
    ).fetchall()
    spelling: dict[str, str] = {}
    for username, written in rows:  # oldest first: the latest game decides
        same = written.casefold() == username.casefold()
        spelling[username.casefold()] = written if same else username
    conn.executemany(
        "UPDATE games SET username = ? WHERE username = ?",  # the column ignores case
        [(name, name) for name in spelling.values()],
    )


_STEPS = (
    _migrate_to_v1,
    _migrate_to_v2,
    _migrate_to_v3,
    _migrate_to_v4,
    _migrate_to_v5,
    _migrate_to_v6,
    _migrate_to_v7,
    _migrate_to_v8,
    _migrate_to_v9,
    _migrate_to_v10,
)


def _rescore(row: tuple[Any, ...]) -> tuple[Any, ...]:
    game_id, ply, uci, fen_before, b_cp, b_mate, b_best, a_cp, a_mate = row
    before = PositionEval(cp=b_cp, mate=b_mate, best_move=b_best, pv=(), depth=0)
    after = PositionEval(cp=a_cp, mate=a_mate, best_move=None, pv=(), depth=0)
    mover = chess.Board(fen_before).turn
    loss = 0.0 if uci == b_best else win_loss(before, after, mover)
    return (loss, classify(loss), game_id, ply)
