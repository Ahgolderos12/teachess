"""Rating points won or lost in each game: only figures that can be known, never estimates."""

from collections.abc import Collection, Sequence

from teachess.db.repository import StoredGame
from teachess.patterns.facts import GameFacts, outcome_for, parse_time_control, time_class
from teachess.report.builder import pgn_headers, ratings

# Newest games downloaded per import by default. An import that brings this many new games
# may have left older ones out.
FULL_IMPORT = 50


def rating_changes(games: Sequence[StoredGame], complete: Collection[str] = ()) -> dict[int, int]:
    """Change by game id; games whose change is unknown are left out.

    Lichess writes the change in the PGN. Chess.com only gives the rating after the game, so
    the change is the difference with the player's previous game of the same time class.
    `complete`: players (casefold) whose whole history has been downloaded, so without gaps.
    """
    changes: dict[int, int] = {}
    previous: dict[tuple[str, str], int] = {}  # rating after the last game, by player and class
    chesscom = [g for g in games if g.game.platform == "chesscom"]
    chesscom.sort(key=lambda g: (g.sort_date, g.id))
    gaps = _possible_gaps(chesscom)
    for stored in chesscom:
        player = stored.game.username.casefold()
        if stored.id in gaps and player not in complete:
            previous = {key: elo for key, elo in previous.items() if key[0] != player}
        white, black = ratings(stored.game.pgn)
        after = white if stored.game.user_color == "white" else black
        if after is None or not stored.game.time_control:
            continue
        key = (player, time_class(*parse_time_control(stored.game.time_control)))
        # A casual game changes nothing, but it does say the rating the player had then.
        if key in previous and stored.game.rated is not False:
            change = after - previous[key]
            if _fits_result(change, stored):
                changes[stored.id] = change
        previous[key] = after
    for stored in games:
        if stored.game.platform != "chesscom":
            stated = _stated_change(stored)
            if stated is not None:
                changes[stored.id] = stated
    return changes


def rating_after(f: GameFacts) -> int | None:
    """The player's rating once the game was over: Lichess writes the one before it."""
    if f.user_elo is None or f.stored.game.platform == "chesscom":
        return f.user_elo
    return f.user_elo + (_stated_change(f.stored) or 0)


def _possible_gaps(chronological: list[StoredGame]) -> set[int]:
    """Games that may have missing games right before them.

    Each import stores its games newest first, so ids go down with time inside an import and
    jump up where a later one begins. If that later import was full, it may not have reached
    the games already stored.
    """
    gaps: set[int] = set()
    by_player: dict[str, list[StoredGame]] = {}
    for stored in chronological:
        by_player.setdefault(stored.game.username.casefold(), []).append(stored)
    for games in by_player.values():
        starts = [i for i in range(1, len(games)) if games[i].id > games[i - 1].id]
        for start, end in zip(starts, [*starts[1:], len(games)], strict=False):
            if end - start >= FULL_IMPORT:
                gaps.add(games[start].id)
    return gaps


def _fits_result(change: int, stored: StoredGame) -> bool:
    """A win never costs points nor a loss gives them: then something else moved the rating
    (a missing game, or points Chess.com gave back)."""
    outcome = outcome_for(stored.game.result, stored.game.user_color)
    if outcome is None:
        return False
    return not (outcome == "win" and change < 0) and not (outcome == "loss" and change > 0)


def _stated_change(stored: StoredGame) -> int | None:
    headers = pgn_headers(stored.game.pgn)
    tag = "WhiteRatingDiff" if stored.game.user_color == "white" else "BlackRatingDiff"
    try:
        return int(headers.get(tag, ""))
    except ValueError:
        return None
