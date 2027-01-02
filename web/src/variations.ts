/** Moves tried on the board of a game: lines that leave it at some point, like on Chess.com. */
import { Chess } from "chess.js";

import type { Color, GameMove, MoveEvaluation } from "./types";

export interface Variation {
  id: number;
  from: number; // moves of the game played before it leaves
  moves: GameMove[]; // never empty
}

/** Where the board is: after `ply` moves of the game and, in a variation, `at` of its own. */
export interface Cursor {
  ply: number; // in a variation, the ply where it leaves the game
  variation: number | null;
  at: number; // 1 or more in a variation, else 0
}

export const inGame = (ply: number): Cursor => ({ ply, variation: null, at: 0 });

export function currentMove(moves: GameMove[], variations: Variation[], cursor: Cursor): GameMove | undefined {
  if (cursor.variation === null) return moves[cursor.ply - 1];
  return variations.find((v) => v.id === cursor.variation)?.moves[cursor.at - 1];
}

/** One move back or forward. The end of a line is the end; going back leaves the variation. */
export function step(moves: GameMove[], variations: Variation[], cursor: Cursor, delta: 1 | -1): Cursor {
  if (cursor.variation === null) {
    return inGame(Math.min(moves.length, Math.max(0, cursor.ply + delta)));
  }
  const at = cursor.at + delta;
  if (at < 1) return inGame(cursor.ply);
  const length = variations.find((v) => v.id === cursor.variation)?.moves.length ?? 0;
  return { ...cursor, at: Math.min(at, length) };
}

/** A move on a position, not judged yet; null if it is illegal. A pawn promotes to a queen unless told otherwise. */
export function makeMove(
  fen: string,
  { from, to, promotion = "q" }: { from: string; to: string; promotion?: string },
  { ply, user, judged }: { ply: number; user: Color | null; judged: boolean },
): GameMove | null {
  const chess = new Chess(fen);
  let played;
  try {
    played = chess.move({ from, to, promotion }); // ignored unless a pawn promotes
  } catch {
    return null;
  }
  const color: Color = played.color === "w" ? "white" : "black";
  const number = Number(fen.split(" ")[5] ?? 1);
  return {
    ply,
    move_number: number,
    color,
    by_user: color === user,
    label: `${number}${color === "white" ? "." : "..."}`,
    san: played.san,
    uci: played.lan,
    fen_before: fen,
    fen_after: played.after,
    clock_seconds: null,
    created: null,
    analysis: null,
    pending: judged ? "first" : undefined,
  };
}

/**
 * Plays a move from `cursor`. The move of the game, or one already tried there, is followed;
 * any other starts a variation or, inside one, replaces what came after. null if illegal.
 */
export function play(
  moves: GameMove[],
  variations: Variation[],
  cursor: Cursor,
  { fen, from, to, user, judged }: { fen: string; from: string; to: string; user: Color; judged: boolean },
): { variations: Variation[]; cursor: Cursor } | null {
  const move = makeMove(fen, { from, to }, { ply: cursor.ply + cursor.at + 1, user, judged });
  if (!move) return null;

  if (cursor.variation === null) {
    if (moves[cursor.ply]?.uci === move.uci) return { variations, cursor: inGame(cursor.ply + 1) };
    const known = variations.find((v) => v.from === cursor.ply && v.moves[0]!.uci === move.uci);
    if (known) return { variations, cursor: { ply: cursor.ply, variation: known.id, at: 1 } };
    const id = Math.max(0, ...variations.map((v) => v.id)) + 1;
    return {
      variations: [...variations, { id, from: cursor.ply, moves: [move] }],
      cursor: { ply: cursor.ply, variation: id, at: 1 },
    };
  }
  const next = { ...cursor, at: cursor.at + 1 };
  const current = variations.find((v) => v.id === cursor.variation);
  if (current?.moves[cursor.at]?.uci === move.uci) return { variations, cursor: next };
  return {
    variations: variations.map((v) =>
      v.id === cursor.variation ? { ...v, moves: [...v.moves.slice(0, cursor.at), move] } : v,
    ),
    cursor: next,
  };
}

/** Stockfish's answer in the shape of a move of the game, so both are shown alike. */
export function judge(move: GameMove, result: MoveEvaluation, quick: boolean): GameMove {
  const evaluation = (text: string, white_win_pct: number) => ({
    text,
    cp: null,
    mate: null,
    white_win_pct,
    depth: result.depth,
  });
  return {
    ...move,
    created: result.created,
    pending: quick ? "refining" : undefined,
    analysis: {
      eval_before: evaluation(result.eval_before, result.white_win_pct_before),
      eval_after: evaluation(result.eval_after, result.white_win_pct_after),
      best_move_san: result.best_move,
      best_move_uci: result.best_move_uci,
      engine_line: result.best_reply_line,
      win_loss: result.win_loss_pct,
      accuracy: result.accuracy,
      cp_loss: result.cp_loss,
      classification: result.classification,
      badge: result.badge,
      explanation: result.explanation,
      level: null,
      phase: "middlegame",
    },
  };
}

/** Replaces a move of a variation, unless the player has since played something else there. */
export function replaceMove(variations: Variation[], old: GameMove, move: GameMove): Variation[] {
  return variations.map((v) =>
    v.moves.some((m) => same(m, old)) ? { ...v, moves: v.moves.map((m) => (same(m, old) ? move : m)) } : v,
  );
}

export const same = (a: GameMove, b: GameMove) => a.fen_before === b.fen_before && a.uci === b.uci;
