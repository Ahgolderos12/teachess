"""PGN parsing/validation shared by all sources, plus import from a local file."""

import hashlib
import io
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path

import chess.pgn

from teachess.ingest.models import Color, ImportedGame, rated_from_event


@dataclass
class FetchResult:
    games: list[ImportedGame] = field(default_factory=list)
    skipped: int = 0  # unparseable, illegal, empty, variant or not involving the user


def parse_games(text: str) -> Iterator[chess.pgn.Game | None]:
    """Yield each game in a PGN text; None for games that are not usable standard chess."""
    stream = io.StringIO(text)
    while True:
        game = chess.pgn.read_game(stream)
        if game is None:
            return
        yield game if _is_usable(game) else None


def _is_usable(game: chess.pgn.Game) -> bool:
    variant = game.headers.get("Variant", "Standard").lower()
    return (
        not game.errors
        and variant in ("standard", "chess", "from position")
        and game.next() is not None
    )


def user_color(game: chess.pgn.Game, username: str) -> Color | None:
    name = username.casefold()
    if game.headers.get("White", "").casefold() == name:
        return "white"
    if game.headers.get("Black", "").casefold() == name:
        return "black"
    return None


def _find_player(game: chess.pgn.Game, names: Sequence[str]) -> tuple[str, Color] | None:
    """The first of `names` that played the game, and its side."""
    for name in names:
        if side := user_color(game, name):
            return name, side
    return None


def pgn_date(game: chess.pgn.Game) -> str | None:
    """PGN Date header as ISO date, or None if unknown/partial."""
    date = game.headers.get("UTCDate") or game.headers.get("Date", "")
    if len(date) != 10 or "?" in date:
        return None
    return date.replace(".", "-")


def pgn_played_at(game: chess.pgn.Game) -> str | None:
    """When the game was played: with its time if the PGN gives it in UTC, else only the day.

    The end is preferred to the start, like the date Chess.com gives for downloaded games.
    """
    headers = game.headers
    end_time = headers.get("EndTime", "").removesuffix(" GMT+0000")
    for day, time in (
        (headers.get("EndDate") or headers.get("UTCDate") or headers.get("Date", ""), end_time),
        (headers.get("UTCDate", ""), headers.get("UTCTime", "")),
    ):
        try:
            moment = datetime.strptime(f"{day} {time}", "%Y.%m.%d %H:%M:%S")
        except ValueError:  # missing, partial or in another time zone
            continue
        return moment.replace(tzinfo=UTC).isoformat(timespec="seconds")
    return pgn_date(game)


def same_game(a: ImportedGame, b: ImportedGame) -> bool:
    """Whether two imports are the same game: players, moves and (if both known) date."""
    names = [(g.white.casefold(), g.black.casefold()) for g in (a, b)]
    return names[0] == names[1] and _dates_agree(a, b) and _moves(a) == _moves(b)


def _dates_agree(a: ImportedGame, b: ImportedGame) -> bool:
    if not a.played_at or not b.played_at:
        return True
    days = [date.fromisoformat(g.played_at[:10]) for g in (a, b) if g.played_at]
    return abs((days[0] - days[1]).days) <= 1  # local date in one, UTC in the other


def _moves(game: ImportedGame) -> list[str]:
    parsed = chess.pgn.read_game(io.StringIO(game.pgn))
    return [move.uci() for move in parsed.mainline_moves()] if parsed else []


def load_pgn_file(
    path: Path, username: str, color: Color | None = None, own_names: Sequence[str] = ()
) -> FetchResult:
    """Read OTB/other-platform games (see `load_pgn_text`)."""
    return load_pgn_text(path.read_text(encoding="utf-8-sig"), username, color, own_names)


def load_pgn_text(
    text: str, username: str, color: Color | None = None, own_names: Sequence[str] = ()
) -> FetchResult:
    """Parse PGN text (one or more games) for `username`.

    `own_names`: the player's configured accounts. A game one of them played is theirs, even if
    the rival's name was typed. `color` only decides when no name matches.
    """
    result = FetchResult()
    for game in parse_games(text.lstrip("\ufeff")):
        found = _find_player(game, [*own_names, username]) if game else None
        player, side = found or (username, color)
        if game is None or side is None:
            result.skipped += 1
            continue
        pgn = str(game)
        result.games.append(
            ImportedGame(
                platform="pgn",
                external_id=hashlib.sha256(pgn.encode()).hexdigest()[:16],
                username=player,
                user_color=side,
                white=game.headers.get("White", "?"),
                black=game.headers.get("Black", "?"),
                result=game.headers.get("Result", "*"),
                time_control=game.headers.get("TimeControl"),
                played_at=pgn_played_at(game),
                url=None,
                pgn=pgn,
                rated=rated_from_event(game.headers.get("Event", "")),
            )
        )
    return result
