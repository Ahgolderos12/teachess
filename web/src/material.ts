import type { Color } from "./types";

const VALUES: Record<string, number> = { q: 9, r: 5, b: 3, n: 3, p: 1 };
const AT_START: Record<string, number> = { q: 1, r: 2, b: 2, n: 2, p: 8 };

export interface Material {
  points: Record<Color, number>;
  captured: Record<Color, string[]>; // rival pieces each side has taken, most valuable first
}

/** Counts the pieces of a position (classic values: queen 9, rook 5, bishop and knight 3, pawn 1). */
export function material(fen: string): Material {
  const board = fen.split(" ")[0]!;
  const count = (letter: string) => board.split(letter).length - 1;
  const side = (letters: (piece: string) => string) => {
    let points = 0;
    const missing: string[] = [];
    for (const [piece, value] of Object.entries(VALUES)) {
      const left = count(letters(piece));
      points += left * value;
      // A promoted piece can leave more than at the start: nothing is missing then.
      for (let i = left; i < AT_START[piece]!; i += 1) missing.push(piece);
    }
    return { points, missing };
  };
  const white = side((p) => p.toUpperCase());
  const black = side((p) => p);
  return {
    points: { white: white.points, black: black.points },
    captured: { white: black.missing, black: white.missing },
  };
}
