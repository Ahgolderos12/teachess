"""What the player copies on Chess.com when a game ends: its PGN or just its link.

Only the PGN has the moves. Chess.com's documented API has no address for a single game and its
robots.txt keeps programs out of the page of a game, so a link can only say which one to wait for.
"""

import re
from collections.abc import Sequence
from dataclasses import replace

from teachess.ingest.models import ImportedGame
from teachess.ingest.pgn_file import load_pgn_text, parse_games

# /game/123, /game/live/123, /live/game/123 and /analysis/game/live/123, also with a language.
_LINK = re.compile(
    r"\bchess\.com/(?:[a-z]{2}(?:-[a-z]{2})?/)?(?:analysis/)?"
    r"(?:game/(?:(?:live|daily)/)?|(?:live|daily)/game/)(\d{1,20})\b",
    re.IGNORECASE,
)
_PGN = re.compile(r"^\s*\[\w+ \"|(?<![\w/.])1\.\s*[a-hKQRBNO]", re.MULTILINE)


class PasteError(ValueError):
    """Nothing to import; the message is for the player."""


def chesscom_game_id(text: str) -> str | None:
    """The number of the game in the first Chess.com link of a text."""
    found = _LINK.search(text)
    return found.group(1) if found else None


def has_moves(text: str) -> bool:
    """Whether it is a PGN. Not left to the parser, which finds a null move in a link with 0000."""
    return _PGN.search(text) is not None


def read_pasted_game(text: str, names: Sequence[str]) -> ImportedGame:
    """The finished game of a PGN, for whichever of `names` played it."""
    if not names:
        raise PasteError("Escribe antes tu usuario de Chess.com en Ajustes.")
    parsed = list(parse_games(text.lstrip("\ufeff")))
    if len(parsed) > 1:
        raise PasteError("Hay varias partidas. Para traerlas juntas, usa Importar.")
    if not parsed or parsed[0] is None:
        raise PasteError("La partida no se puede leer, o no es de ajedrez normal.")
    headers = parsed[0].headers
    if headers.get("Result", "*") == "*":  # never help with a game still being played
        raise PasteError("La partida no ha terminado. Cópiala cuando acabe.")
    games = load_pgn_text(text, names[0], own_names=names).games
    if not games:
        white, black = headers.get("White", "?"), headers.get("Black", "?")
        raise PasteError(
            f"En esa partida juegan {white} y {black}, y ninguno es tu usuario. "
            "Para guardarla igualmente, usa Importar."
        )
    if link := _LINK.search(headers.get("Link", "")):
        kind = "daily" if "daily" in link.group(0).lower() else "live"
        return replace(games[0], url=f"https://www.chess.com/game/{kind}/{link.group(1)}")
    return games[0]
