"""Rebuild src/teachess/engine/openings.tsv from the lichess-org/chess-openings dataset.

The dataset is CC0 (public domain): https://github.com/lichess-org/chess-openings
Download its a.tsv ... e.tsv into an empty folder and run, from the repository root:

    uv run python scripts/build_openings.py <folder>

The output has one line per position of every catalogued line: its EPD (which makes
transpositions meet), and the ECO code and name when the position itself has one.
"""

import io
import sys
from pathlib import Path

import chess
import chess.pgn

OUTPUT = Path(__file__).parents[1] / "src" / "teachess" / "engine" / "openings.tsv"


def build(folder: Path) -> dict[str, tuple[str, str]]:
    book: dict[str, tuple[str, str]] = {}
    for source in sorted(folder.glob("[a-e].tsv")):
        for row in source.read_text(encoding="utf-8").splitlines()[1:]:
            eco, name, pgn = row.split("\t")
            game = chess.pgn.read_game(io.StringIO(pgn))
            if game is None or game.errors:
                raise ValueError(f"{source.name}: unreadable line {row!r}")
            board = game.board()
            for move in game.mainline_moves():
                board.push(move)
                book.setdefault(board.epd(), ("", ""))
            book[board.epd()] = (eco, name)
    return book


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    book = build(Path(sys.argv[1]))
    if not book:
        raise SystemExit("No a.tsv ... e.tsv files there.")
    lines = [f"{epd}\t{eco}\t{name}\n" for epd, (eco, name) in sorted(book.items())]
    OUTPUT.write_text("".join(lines), encoding="utf-8", newline="\n")
    named = sum(1 for eco, _ in book.values() if eco)
    print(f"{len(book)} positions, {named} with a name -> {OUTPUT}")


if __name__ == "__main__":
    main()
