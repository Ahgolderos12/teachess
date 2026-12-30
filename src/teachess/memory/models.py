from dataclasses import dataclass

MAX_THOUGHT = 500  # characters


@dataclass(frozen=True)
class Thought:
    """What the player says they were thinking when they played a move."""

    game_id: int
    ply: int
    text: str
    updated_at: str
    san: str
    fen_before: str
    opponent: str
    played_at: str | None
