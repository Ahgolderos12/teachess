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

export interface MaterialPeak {
  ply: number;
  points: number; // of the player over the rival
}

/**
 * The player's material lead (negative: behind) at the start and after each move. Halfway through
 * a trade one side is always a piece up: a lead that the next move takes back is left out.
 */
export function materialLead(fens: string[], user: Color): number[] {
  const rival: Color = user === "white" ? "black" : "white";
  const lead = fens.map((fen) => {
    const { points } = material(fen);
    return points[user] - points[rival];
  });
  return lead.map((points, i) => {
    const around = [lead[i - 1] ?? points, points, lead[i + 1] ?? points];
    return around.sort((a, b) => a - b)[1]!;
  });
}

/** The biggest lead and the biggest deficit, each the first time it was reached. */
export function materialPeaks(lead: number[]): { best: MaterialPeak | null; worst: MaterialPeak | null } {
  const peak = (points: number) => (points === 0 ? null : { ply: lead.indexOf(points), points });
  return { best: peak(Math.max(0, ...lead)), worst: peak(Math.min(0, ...lead)) };
}
