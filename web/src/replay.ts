import type { Badge, GameMove, MoveAnalysis } from "./types";

/**
 * Pace of the game played on the board while it is analysed: it takes a few seconds whatever its
 * length, and it stops for a moment at the moves worth seeing.
 */
const WHOLE_MS = 7000;
const FASTEST_MS = 55;
const SLOWEST_MS = 160;
const STOP_MS = 450;
const BRILLIANT_MS = 1300; // its light and its chimes
const WORTH_SEEING: ReadonlySet<Badge> = new Set(["brilliant", "great", "tricky", "miss", "blunder"]);

/** How long a move stays on the board before the next one. */
export function pace(plies: number, badge: Badge | undefined): number {
  const step = Math.min(SLOWEST_MS, Math.max(FASTEST_MS, WHOLE_MS / Math.max(1, plies)));
  if (badge === "brilliant") return BRILLIANT_MS;
  return worthSeeing(badge) ? step + STOP_MS : step;
}

export const worthSeeing = (badge: Badge | undefined) => badge !== undefined && WORTH_SEEING.has(badge);

/** The game as known up to a move: what comes later keeps its moves, without a verdict. */
export function seenUpTo(
  moves: GameMove[],
  verdicts: ReadonlyMap<number, MoveAnalysis>,
  ply: number,
): GameMove[] {
  return moves.map((move) => ({
    ...move,
    analysis: move.ply <= ply ? (move.analysis ?? verdicts.get(move.ply) ?? null) : null,
  }));
}

/** Last move that can be shown: all of them are judged up to it. */
export function readyUpTo(moves: GameMove[], verdicts: ReadonlyMap<number, MoveAnalysis>): number {
  const missing = moves.findIndex((move) => !move.analysis && !verdicts.has(move.ply));
  return missing < 0 ? moves.length : missing;
}
