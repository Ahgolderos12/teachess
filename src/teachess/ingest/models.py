"""Platform-independent representation of an imported game."""

from dataclasses import dataclass, field
from typing import Literal

Platform = Literal["chesscom", "lichess", "pgn"]
Color = Literal["white", "black"]


@dataclass(frozen=True)
class ImportedGame:
    platform: Platform
    external_id: str  # unique within the platform
    username: str  # the player whose games these are
    user_color: Color
    white: str
    black: str
    result: str  # PGN result: "1-0", "0-1", "1/2-1/2" or "*"
    time_control: str | None
    played_at: str | None  # ISO 8601, UTC when the source says so
    url: str | None
    pgn: str
    # False: a casual game, which does not count for the rating. None: unknown.
    # Not in the repr: the stored rows of the games list do not depend on it.
    rated: bool | None = field(default=None, repr=False)


def rated_from_event(event: str) -> bool | None:
    """Lichess writes it in the PGN's Event: "Rated blitz game", "casual rapid game"."""
    kind = event.casefold()
    return True if kind.startswith("rated") else False if kind.startswith("casual") else None
