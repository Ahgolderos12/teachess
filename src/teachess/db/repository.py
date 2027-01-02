"""Data access for games, per-move analysis and the persistent engine cache."""

import json
import sqlite3
from collections.abc import Sequence
from dataclasses import asdict, dataclass, fields, replace
from datetime import UTC, date, datetime
from itertools import zip_longest
from pathlib import Path
from typing import Any

import chess

from teachess.db.schema import migrate
from teachess.engine.models import ANALYSIS_VERSION, ENGINE_LINES, MoveAnalysis, PositionEval
from teachess.engine.scoring import accuracy_loss
from teachess.ingest.models import Color, ImportedGame, Platform
from teachess.ingest.pgn_file import same_game
from teachess.memory.models import Thought
from teachess.training.review import Attempt


@dataclass(frozen=True)
class StoredGame:
    id: int
    game: ImportedGame
    imported_at: str
    analyzed_depth: int | None  # None until the game has been analysed

    @property
    def sort_date(self) -> str:
        """Moment to order games by. A PGN may give only the day: then the end of that day,
        or the import if it came earlier, since the game was already over."""
        played = self.game.played_at or ""
        if len(played) != 10:
            return played
        return min(f"{played}T23:59:59+00:00", self.imported_at)


@dataclass(frozen=True)
class Preferences:
    """What the player chose in Ajustes that changes what is worked out."""

    count_casual: bool = False  # casual games: always listed, but they only count if asked
    daily_exercises: int = 10


def connect(path: Path | str) -> sqlite3.Connection:
    """Open (creating if needed) the database and apply pending migrations."""
    if str(path) != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    # Parallel analysis workers write at the same time: wait for the lock instead of failing.
    conn = sqlite3.connect(path, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    migrate(conn)
    return conn


# --- games -----------------------------------------------------------------

_PREFERENCES = "preferences"  # in ui_state
_FAVORITES_KEY = "favorite_games"  # in ui_state too
_GOAL_FIELDS = ("time_class", "rating", "start", "set_at")

_GAME_FIELDS = (
    "platform, external_id, username, user_color, white, black, result, "
    "time_control, played_at, url, pgn, rated"
)


def insert_game(conn: sqlite3.Connection, game: ImportedGame) -> bool:
    """Store a game unless it was already imported. Returns True if it is new.

    A game imported by hand and then downloaded from its platform is one game: the stored row
    becomes the platform's, keeping its analysis.
    """
    game = replace(game, username=_spelling(conn, game.username, _own_side(game)))
    twin = _find_twin(conn, game)
    if twin is not None:
        if game.platform != "pgn":
            _adopt(conn, twin, game)
        return False
    with conn:
        cursor = conn.execute(
            f"INSERT INTO games ({_GAME_FIELDS}, imported_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT (platform, external_id) DO NOTHING",
            (
                game.platform,
                game.external_id,
                game.username,
                game.user_color,
                game.white,
                game.black,
                game.result,
                game.time_control,
                game.played_at,
                game.url,
                game.pgn,
                game.rated,
                datetime.now(UTC).isoformat(timespec="seconds"),
            ),
        )
        new = cursor.rowcount == 1
        if not new and game.rated is not None:  # stored before this was known
            conn.execute(
                "UPDATE games SET rated = ? "
                "WHERE platform = ? AND external_id = ? AND rated IS NULL",
                (game.rated, game.platform, game.external_id),
            )
    return new


def _own_side(game: ImportedGame) -> str:
    return game.white if game.user_color == "white" else game.black


def _spelling(conn: sqlite3.Connection, username: str, written: str) -> str:
    """How to write a player's name, so that upper and lower case never make two players:
    as in their stored games or, in the first one, as the platform writes it."""
    row = conn.execute("SELECT username FROM games WHERE username = ? LIMIT 1", (username,))
    if stored := row.fetchone():
        return str(stored["username"])
    return written if written.casefold() == username.casefold() else username


def _find_twin(conn: sqlite3.Connection, game: ImportedGame) -> StoredGame | None:
    """The same game imported another way: one by hand, the other downloaded."""
    rows = conn.execute(
        "SELECT * FROM games WHERE white = ? COLLATE NOCASE AND black = ? COLLATE NOCASE "
        "AND (platform = 'pgn') <> (? = 'pgn')",
        (game.white, game.black, game.platform),
    ).fetchall()
    return next((g for g in map(_row_to_game, rows) if same_game(g.game, game)), None)


def find_same_game(conn: sqlite3.Connection, game: ImportedGame) -> StoredGame | None:
    """This game as already stored, whichever way it came."""
    rows = conn.execute(
        "SELECT * FROM games WHERE white = ? COLLATE NOCASE AND black = ? COLLATE NOCASE",
        (game.white, game.black),
    ).fetchall()
    return next((g for g in map(_row_to_game, rows) if same_game(g.game, game)), None)


def find_chesscom_game(conn: sqlite3.Connection, number: str) -> StoredGame | None:
    """The stored game that has this number on Chess.com, also if its PGN was pasted."""
    urls = [f"https://www.chess.com/game/{kind}/{number}" for kind in ("live", "daily")]
    row = conn.execute("SELECT * FROM games WHERE url IN (?, ?) LIMIT 1", urls).fetchone()
    return _row_to_game(row) if row else None


def _adopt(conn: sqlite3.Connection, twin: StoredGame, game: ImportedGame) -> None:
    known = conn.execute(
        "SELECT 1 FROM games WHERE platform = ? AND external_id = ?",
        (game.platform, game.external_id),
    ).fetchone()
    if known:  # both were stored before duplicates were detected: the player may delete one
        return
    if twin.game.user_color != game.user_color:
        set_player(conn, twin.id, game.username, game.user_color)
    with conn:
        # Version 0: scored again from the engine cache, now with the platform's clock times.
        conn.execute(
            "UPDATE games SET platform = ?, external_id = ?, username = ?, result = ?, "
            "time_control = ?, played_at = ?, url = ?, pgn = ?, rated = ?, analysis_version = 0 "
            "WHERE id = ?",
            (
                game.platform,
                game.external_id,
                game.username,
                game.result,
                game.time_control,
                game.played_at,
                game.url,
                game.pgn,
                game.rated,
                twin.id,
            ),
        )


def set_player(conn: sqlite3.Connection, game_id: int, username: str, color: Color) -> None:
    """Say which side the player had. Their exercises were the rival's moves: forget them."""
    username = _spelling(conn, username, username)
    with conn:
        conn.execute(
            "UPDATE games SET username = ?, user_color = ? WHERE id = ?",
            (username, color, game_id),
        )
        conn.execute("DELETE FROM exercise_attempts WHERE game_id = ?", (game_id,))


def delete_game(conn: sqlite3.Connection, game_id: int) -> None:
    """Delete a game with its analysis, exercise answers and thoughts."""
    with conn:
        conn.execute("DELETE FROM games WHERE id = ?", (game_id,))
    if game_id in get_favorites(conn):  # the next game imported may get this id
        set_favorite(conn, game_id, False)


def get_game(conn: sqlite3.Connection, game_id: int) -> StoredGame | None:
    row = conn.execute("SELECT * FROM games WHERE id = ?", (game_id,)).fetchone()
    return _row_to_game(row) if row else None


def list_games(
    conn: sqlite3.Connection, *, username: str | None = None, pending_only: bool = False
) -> list[StoredGame]:
    """Games newest first, optionally for one user and/or not yet analysed."""
    clauses: list[str] = []
    params: list[Any] = []
    if username is not None:
        clauses.append("username = ?")
        params.append(username)
    if pending_only:
        clauses.append("analyzed_depth IS NULL")
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(f"SELECT * FROM games {where}", params).fetchall()
    return sorted(map(_row_to_game, rows), key=lambda g: (g.sort_date, g.id), reverse=True)


def get_preferences(conn: sqlite3.Connection) -> Preferences:
    stored = get_ui_state(conn, _PREFERENCES) or {}
    return Preferences(**{f.name: stored[f.name] for f in fields(Preferences) if f.name in stored})


def set_preferences(conn: sqlite3.Connection, preferences: Preferences) -> None:
    set_ui_state(conn, _PREFERENCES, asdict(preferences))


def get_favorites(conn: sqlite3.Connection) -> set[int]:
    """Ids of the games the player marked."""
    return set((get_ui_state(conn, _FAVORITES_KEY) or {}).get("games", []))


def set_favorite(conn: sqlite3.Connection, game_id: int, favorite: bool) -> None:
    games = get_favorites(conn)
    (games.add if favorite else games.discard)(game_id)
    set_ui_state(conn, _FAVORITES_KEY, {"games": sorted(games)})


def get_avatar(conn: sqlite3.Connection, username: str) -> dict[str, Any] | None:
    """The stored answer about the player's picture: its `url` (or None) and when it was asked."""
    return get_ui_state(conn, f"avatar:{username.lower()}")


def set_avatar(conn: sqlite3.Connection, username: str, url: str | None, asked: str) -> None:
    set_ui_state(conn, f"avatar:{username.lower()}", {"url": url, "asked": asked})


def get_goal(conn: sqlite3.Connection, username: str) -> dict[str, Any] | None:
    """The rating the player wants to reach, and where they were when they chose it."""
    stored = get_ui_state(conn, _goal_key(username))
    return {name: stored[name] for name in _GOAL_FIELDS} if stored else None


def set_goal(
    conn: sqlite3.Connection, username: str, time_class: str, rating: int, start: int
) -> None:
    now = datetime.now(UTC).isoformat(timespec="seconds")
    goal = dict(zip(_GOAL_FIELDS, (time_class, rating, start, now), strict=True))
    set_ui_state(conn, _goal_key(username), goal)


def delete_goal(conn: sqlite3.Connection, username: str) -> None:
    with conn:
        conn.execute("DELETE FROM ui_state WHERE key = ?", (_goal_key(username),))


def _goal_key(username: str) -> str:
    return f"goal:{username.casefold()}"


def list_counted_games(
    conn: sqlite3.Connection, *, username: str | None = None
) -> list[StoredGame]:
    """`list_games` without the casual ones, if the player does not want them counted."""
    games = list_games(conn, username=username)
    if get_preferences(conn).count_casual:
        return games
    return [g for g in games if g.game.rated is not False]


def list_outdated_games(conn: sqlite3.Connection, depth: int) -> list[int]:
    """Analysed games, newest first, whose analysis is shallower or older than today's."""
    rows = conn.execute(
        "SELECT id FROM games WHERE analyzed_depth IS NOT NULL "
        "AND (analyzed_depth < ? OR analysis_version < ?) ORDER BY played_at DESC, id DESC",
        (depth, ANALYSIS_VERSION),
    ).fetchall()
    return [row["id"] for row in rows]


def list_pending_games(
    conn: sqlite3.Connection, usernames: Sequence[str], newest: int | None = None
) -> list[int]:
    """Games without analysis, newest first; `newest`: only among that many games."""
    marks = ", ".join("?" * len(usernames))
    rows = conn.execute(
        f"SELECT id, analyzed_depth FROM games WHERE username IN ({marks}) "
        "ORDER BY played_at DESC, id DESC LIMIT ?",
        (*usernames, -1 if newest is None else newest),
    ).fetchall()
    return [row["id"] for row in rows if row["analyzed_depth"] is None]


def list_newest_games(conn: sqlite3.Connection, limit: int) -> list[int]:
    rows = conn.execute("SELECT id FROM games ORDER BY played_at DESC, id DESC LIMIT ?", (limit,))
    return [row["id"] for row in rows]


def list_external_ids(conn: sqlite3.Connection, platform: Platform, username: str) -> set[str]:
    """The games of a player already downloaded from a platform, with all that is kept of them.

    Without `rated`, which Chess.com only gives in its lists, a game is worth reading again.
    """
    rows = conn.execute(
        "SELECT external_id FROM games WHERE platform = ? AND username = ? COLLATE NOCASE "
        "AND (platform <> 'chesscom' OR rated IS NOT NULL)",
        (platform, username),
    )
    return {row["external_id"] for row in rows}


def list_usernames(conn: sqlite3.Connection) -> list[str]:
    """Players with imported games, most recently played first."""
    rows = conn.execute(
        "SELECT username, MAX(COALESCE(played_at, '')) AS last FROM games "
        "GROUP BY username ORDER BY last DESC, username"
    ).fetchall()
    return [row["username"] for row in rows]


def _row_to_game(row: sqlite3.Row) -> StoredGame:
    game = ImportedGame(
        platform=row["platform"],
        external_id=row["external_id"],
        username=row["username"],
        user_color=row["user_color"],
        white=row["white"],
        black=row["black"],
        result=row["result"],
        time_control=row["time_control"],
        played_at=row["played_at"],
        url=row["url"],
        pgn=row["pgn"],
        rated=None if row["rated"] is None else bool(row["rated"]),
    )
    return StoredGame(
        id=row["id"],
        game=game,
        imported_at=row["imported_at"],
        analyzed_depth=row["analyzed_depth"],
    )


# --- rows of the games list, already worked out ---------------------------------


def get_game_cards(conn: sqlite3.Connection) -> dict[int, tuple[str, dict[str, Any]]]:
    """Stamp and row by game id."""
    rows = conn.execute("SELECT game_id, stamp, row FROM game_cards")
    return {row["game_id"]: (row["stamp"], json.loads(row["row"])) for row in rows}


def put_game_cards(
    conn: sqlite3.Connection, cards: Sequence[tuple[int, str, dict[str, Any]]]
) -> None:
    """Cards of games deleted meanwhile are left out."""
    with conn:
        conn.executemany(
            "INSERT OR REPLACE INTO game_cards SELECT id, ?, ? FROM games WHERE id = ?",
            [(stamp, json.dumps(row), game_id) for game_id, stamp, row in cards],
        )


# --- move analysis -----------------------------------------------------------


def save_move_analysis(
    conn: sqlite3.Connection,
    game_id: int,
    moves: list[MoveAnalysis],
    depth: int,
    pgn: str | None = None,
) -> None:
    """Replace any previous analysis of the game and mark it as analysed.

    `pgn`: the text that was analysed. If the game was deleted or changed meanwhile, nothing is
    saved: SQLite gives the id of a deleted game to the next one imported.
    """
    with conn:
        row = conn.execute("SELECT pgn FROM games WHERE id = ?", (game_id,)).fetchone()
        if row is None or (pgn is not None and row["pgn"] != pgn):
            return
        conn.execute("DELETE FROM move_analysis WHERE game_id = ?", (game_id,))
        conn.executemany(
            f"INSERT INTO move_analysis ({_MOVE_COLUMNS}) VALUES "
            f"({', '.join('?' * len(_MOVE_COLUMNS.split(',')))})",
            [_move_to_row(game_id, m) for m in moves],
        )
        conn.execute(
            "UPDATE games SET analyzed_depth = ?, analysis_version = ? WHERE id = ?",
            (depth, ANALYSIS_VERSION, game_id),
        )


def get_move_analysis(conn: sqlite3.Connection, game_id: int) -> list[MoveAnalysis]:
    rows = conn.execute(
        f"SELECT {_MOVE_COLUMNS} FROM move_analysis WHERE game_id = ? ORDER BY ply", (game_id,)
    ).fetchall()
    return [_row_to_move(row, after) for row, after in zip_longest(rows, rows[1:])]


def list_analysis_versions(conn: sqlite3.Connection) -> dict[int, int]:
    return dict(conn.execute("SELECT id, analysis_version FROM games").fetchall())


def list_user_accuracy_losses(conn: sqlite3.Connection, username: str) -> dict[int, list[float]]:
    """`accuracy_loss` of each of the player's own moves, per analysed game that counts."""
    rows = conn.execute(
        "SELECT m.game_id, m.win_loss, m.before_cp, m.before_mate, g.user_color "
        "FROM move_analysis m JOIN games g ON g.id = m.game_id "
        "WHERE g.username = ? AND g.analyzed_depth IS NOT NULL "
        "AND (instr(m.fen_before, ' w ') > 0) = (g.user_color = 'white') "
        "AND (g.rated IS NOT 0 OR ?)",
        (username, get_preferences(conn).count_casual),
    ).fetchall()
    losses: dict[int, list[float]] = {}
    for game_id, loss, cp, mate, color in rows:
        before = PositionEval(cp=cp, mate=mate, best_move=None, pv=(), depth=0)
        mover = chess.WHITE if color == "white" else chess.BLACK
        losses.setdefault(game_id, []).append(accuracy_loss(before, loss, mover))
    return losses


# Explicit column list: columns added by later migrations are appended at the end of the table.
_MOVE_COLUMNS = (
    "game_id, ply, san, uci, fen_before, "
    "before_cp, before_mate, before_best, before_pv, before_depth, "
    "after_cp, after_mate, after_best, after_pv, after_depth, "
    "best_move_san, cp_loss, win_loss, classification, phase, clock_seconds, "
    "before_second_cp, before_second_mate"
)


def _move_to_row(game_id: int, m: MoveAnalysis) -> tuple[Any, ...]:
    return (
        game_id,
        m.ply,
        m.san,
        m.uci,
        m.fen_before,
        *_eval_to_columns(m.eval_before),
        *_eval_to_columns(m.eval_after),
        m.best_move_san,
        m.cp_loss,
        m.win_loss,
        m.classification,
        m.phase,
        m.clock_seconds,
        m.eval_before.second_cp,
        m.eval_before.second_mate,
    )


def _row_to_move(row: sqlite3.Row, following: sqlite3.Row | None) -> MoveAnalysis:
    """`following`: the next move of the game, if any.

    Positional and without intermediate copies: the home page reads every move of every game.
    """
    (_, ply, san, uci, fen, cp, mate, best, pv, depth,
     after_cp, after_mate, after_best, after_pv, after_depth,
     best_san, cp_loss, win_loss, classification, phase, clock,
     second_cp, second_mate) = row  # fmt: skip
    # The second-best reply is stored once, with the move that answers it.
    reply = (None, None)
    if following and following["ply"] == ply + 1 and following["before_depth"] == after_depth:
        reply = (following["before_second_cp"], following["before_second_mate"])
    return MoveAnalysis(
        ply,
        san,
        uci,
        fen,
        PositionEval(cp, mate, best, tuple(pv.split()), depth, second_cp, second_mate),
        PositionEval(
            after_cp, after_mate, after_best, tuple(after_pv.split()), after_depth, *reply
        ),
        best_san,
        cp_loss,
        win_loss,
        classification,
        phase,
        clock,
    )


def _eval_to_columns(e: PositionEval) -> tuple[Any, ...]:
    return (e.cp, e.mate, e.best_move, " ".join(e.pv), e.depth)


# --- UI state shared between processes ---------------------------------------------


def set_ui_state(conn: sqlite3.Connection, key: str, value: dict[str, Any]) -> None:
    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO ui_state VALUES (?, ?, ?)",
            (key, json.dumps(value), datetime.now(UTC).isoformat(timespec="milliseconds")),
        )


def get_ui_state(conn: sqlite3.Connection, key: str) -> dict[str, Any] | None:
    """The stored value plus its `updated_at`, or None."""
    row = conn.execute("SELECT value, updated_at FROM ui_state WHERE key = ?", (key,)).fetchone()
    if row is None:
        return None
    value: dict[str, Any] = json.loads(row["value"])
    return {**value, "updated_at": row["updated_at"]}


# --- answers to the exercises ----------------------------------------------------


def record_attempt(conn: sqlite3.Connection, attempt: Attempt, move: str | None) -> bool:
    """Store the answer; False if that exercise already had one that day (it is kept)."""
    with conn:
        cursor = conn.execute(
            "INSERT OR IGNORE INTO exercise_attempts VALUES (?, ?, ?, ?, ?, ?)",
            (
                attempt.game_id,
                attempt.ply,
                attempt.day.isoformat(),
                attempt.solved,
                move,
                datetime.now(UTC).isoformat(timespec="seconds"),
            ),
        )
    return cursor.rowcount > 0


def list_attempts(conn: sqlite3.Connection, username: str) -> list[Attempt]:
    rows = conn.execute(
        "SELECT a.game_id, a.ply, a.day, a.solved FROM exercise_attempts a "
        "JOIN games g ON g.id = a.game_id WHERE g.username = ? ORDER BY a.day",
        (username,),
    ).fetchall()
    return [
        Attempt(r["game_id"], r["ply"], date.fromisoformat(r["day"]), bool(r["solved"]))
        for r in rows
    ]


# --- memory of the player ---------------------------------------------------------


def set_thought(conn: sqlite3.Connection, game_id: int, ply: int, text: str) -> None:
    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO player_thoughts VALUES (?, ?, ?, ?)",
            (game_id, ply, text, datetime.now(UTC).isoformat(timespec="seconds")),
        )


def delete_thought(conn: sqlite3.Connection, game_id: int, ply: int) -> None:
    with conn:
        conn.execute("DELETE FROM player_thoughts WHERE game_id = ? AND ply = ?", (game_id, ply))


def get_thought(conn: sqlite3.Connection, game_id: int, ply: int) -> str | None:
    row = conn.execute(
        "SELECT text FROM player_thoughts WHERE game_id = ? AND ply = ?", (game_id, ply)
    ).fetchone()
    return row["text"] if row else None


def list_thoughts(conn: sqlite3.Connection, username: str) -> list[Thought]:
    """What the player said about their moves, newest first."""
    rows = conn.execute(
        "SELECT t.*, m.san, m.fen_before, g.white, g.black, g.user_color, g.played_at "
        "FROM player_thoughts t JOIN games g ON g.id = t.game_id "
        "JOIN move_analysis m ON m.game_id = t.game_id AND m.ply = t.ply "
        "WHERE g.username = ? ORDER BY t.updated_at DESC, t.game_id DESC, t.ply DESC",
        (username,),
    ).fetchall()
    return [
        Thought(
            game_id=r["game_id"],
            ply=r["ply"],
            text=r["text"],
            updated_at=r["updated_at"],
            san=r["san"],
            fen_before=r["fen_before"],
            opponent=r["black"] if r["user_color"] == "white" else r["white"],
            played_at=r["played_at"],
        )
        for r in rows
    ]


def set_verdict(conn: sqlite3.Connection, username: str, kind: str, agrees: bool | None) -> None:
    """The player's answer to one of the coach's guesses; None forgets it."""
    with conn:
        if agrees is None:
            conn.execute(
                "DELETE FROM supposition_verdicts WHERE username = ? AND kind = ?",
                (username, kind),
            )
        else:
            conn.execute(
                "INSERT OR REPLACE INTO supposition_verdicts VALUES (?, ?, ?, ?)",
                (username, kind, agrees, datetime.now(UTC).isoformat(timespec="seconds")),
            )


def list_verdicts(conn: sqlite3.Connection, username: str) -> dict[str, bool]:
    rows = conn.execute(
        "SELECT kind, agrees FROM supposition_verdicts WHERE username = ?", (username,)
    ).fetchall()
    return {r["kind"]: bool(r["agrees"]) for r in rows}


# --- persistent engine cache ---------------------------------------------------


def get_position_eval(
    conn: sqlite3.Connection, fen: str, depth: int, min_lines: int = 1
) -> PositionEval | None:
    row = conn.execute(
        "SELECT * FROM position_evals WHERE fen = ? AND depth = ? AND lines >= ?",
        (fen, depth, min_lines),
    ).fetchone()
    if row is None:
        return None
    return PositionEval(
        cp=row["cp"],
        mate=row["mate"],
        best_move=row["best_move"],
        pv=tuple(row["pv"].split()),
        depth=row["reached_depth"],
        second_cp=row["second_cp"],
        second_mate=row["second_mate"],
    )


def put_position_eval(
    conn: sqlite3.Connection, fen: str, depth: int, evaluation: PositionEval
) -> None:
    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO position_evals (fen, depth, cp, mate, best_move, pv, "
            "reached_depth, second_cp, second_mate, lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                fen,
                depth,
                evaluation.cp,
                evaluation.mate,
                evaluation.best_move,
                " ".join(evaluation.pv),
                evaluation.depth,
                evaluation.second_cp,
                evaluation.second_mate,
                ENGINE_LINES,
            ),
        )
