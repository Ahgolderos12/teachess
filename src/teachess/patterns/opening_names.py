"""Which family an opening belongs to, whatever the site that named it calls it.

Chess.com writes 'Giuoco Piano Game', 'Alapin Sicilian Defense' or just 'Scotch' where others
write 'Italian Game', 'Sicilian Defense' and 'Scotch Game'. `opening_names.json` lists, for the
first words of a name, its family and what the web calls it in Spanish; the first match wins.
The web reads the same file (`web/src/openingNames.ts`).
"""

import json
import unicodedata
from functools import lru_cache
from pathlib import Path

_FILE = Path(__file__).with_name("opening_names.json")
_KEYWORDS = {"Opening", "Defense", "Defence", "Game", "Gambit", "Attack", "System"}


@lru_cache(maxsize=1)
def _names() -> list[tuple[str, str]]:
    rows = json.loads(_FILE.read_text(encoding="utf-8"))
    return [(_plain(start), family) for start, family, _ in rows]


@lru_cache(maxsize=4096)
def opening_family(name: str | None) -> str | None:
    """'Sicilian Defense Alapin Variation 2...d5' -> 'Sicilian Defense'.

    Lichess writes the variation after a colon: 'Sicilian Defense: Alapin Variation'.
    None without a name, and for the openings Chess.com calls 'Undefined'.
    """
    if not name:
        return None
    plain = _plain(name)
    for start, family in _names():
        if plain.startswith(start):
            return family or None
    words = name.split(":")[0].split()
    for index, word in enumerate(words):
        if word in _KEYWORDS:
            return " ".join(words[: index + 1])
        if any(char.isdigit() for char in word):
            return " ".join(words[: min(index, 3)]) or name
    return " ".join(words[:3])


def _plain(name: str) -> str:
    letters = unicodedata.normalize("NFD", name.replace("-", " ").lower())
    return "".join(c for c in letters if c not in "'’" and not unicodedata.combining(c))
