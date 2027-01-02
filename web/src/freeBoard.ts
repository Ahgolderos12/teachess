/** The analysis board: a line of moves from any position, with its variations, that belongs to no game. */
import { Chess } from "chess.js";

import type { Color, GameMove } from "./types";
import { type Cursor, currentMove, inGame, makeMove, same, type Variation } from "./variations";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export interface FreeLine {
  start: string; // FEN
  moves: GameMove[];
  variations: Variation[];
}

export interface Step {
  from: string;
  to: string;
  promotion?: string;
}

export const emptyLine = (start: string): FreeLine => ({ start, moves: [], variations: [] });

export const fenAt = (line: FreeLine, cursor: Cursor): string =>
  currentMove(line.moves, line.variations, cursor)?.fen_after ?? line.start;

export const stepOf = (uci: string): Step => ({
  from: uci.slice(0, 2),
  to: uci.slice(2, 4),
  promotion: uci[4],
});

/** The moves from the start to the end of the line the cursor is on. */
export function wholeLine({ moves, variations }: FreeLine, cursor: Cursor): GameMove[] {
  const variation = variations.find((v) => v.id === cursor.variation);
  return variation ? [...moves.slice(0, variation.from), ...variation.moves] : moves;
}

/**
 * Plays a move from `cursor`. At the end of a line it goes on; a move already there is followed;
 * any other starts a variation. Nothing played before is ever lost. null if the move is illegal.
 */
export function playFree(line: FreeLine, cursor: Cursor, step: Step, judged: boolean): { line: FreeLine; cursor: Cursor } | null {
  const { moves, variations } = line;
  const move = makeMove(fenAt(line, cursor), step, { ply: cursor.ply + cursor.at + 1, user: null, judged });
  if (!move) return null;
  if (cursor.variation === null) {
    const next = moves[cursor.ply];
    if (!next) return { line: { ...line, moves: [...moves, move] }, cursor: inGame(cursor.ply + 1) };
    if (next.uci === move.uci) return { line, cursor: inGame(cursor.ply + 1) };
  }
  const current = variations.find((v) => v.id === cursor.variation);
  const before = current?.moves.slice(0, cursor.at) ?? [];
  // The one on the board first, then any other that got here by the same moves.
  const known = [...(current ? [current] : []), ...variations].find(
    (v) =>
      v.from === cursor.ply &&
      v.moves[cursor.at]?.uci === move.uci &&
      before.every((m, i) => m.uci === v.moves[i]?.uci),
  );
  const at = cursor.at + 1;
  if (known) return { line, cursor: { ply: cursor.ply, variation: known.id, at } };
  if (current && cursor.at === current.moves.length) {
    const longer = { ...current, moves: [...current.moves, move] };
    return {
      line: { ...line, variations: variations.map((v) => (v === current ? longer : v)) },
      cursor: { ...cursor, at },
    };
  }
  const id = Math.max(0, ...variations.map((v) => v.id)) + 1;
  return {
    line: { ...line, variations: [...variations, { id, from: cursor.ply, moves: [...before, move] }] },
    cursor: { ply: cursor.ply, variation: id, at },
  };
}

/** Takes back the move on the board and those after it. A variation tried instead takes its place. */
export function cutFrom(line: FreeLine, cursor: Cursor): { line: FreeLine; cursor: Cursor } {
  const { moves, variations } = line;
  if (cursor.variation !== null) {
    const left = variations
      .map((v) => (v.id === cursor.variation ? { ...v, moves: v.moves.slice(0, cursor.at - 1) } : v))
      .filter((v) => v.moves.length > 0);
    const gone = cursor.at === 1;
    return {
      line: { ...line, variations: left },
      cursor: gone ? inGame(cursor.ply) : { ...cursor, at: cursor.at - 1 },
    };
  }
  if (cursor.ply === 0) return { line, cursor };
  const end = cursor.ply - 1;
  const left = variations.filter((v) => v.from <= end);
  const heir = left.find((v) => v.from === end);
  return {
    line: {
      ...line,
      moves: [...moves.slice(0, end), ...(heir?.moves ?? [])],
      variations: left.filter((v) => v !== heir),
    },
    cursor: inGame(end),
  };
}

export const allMoves = ({ moves, variations }: FreeLine): GameMove[] => [
  ...moves,
  ...variations.flatMap((v) => v.moves),
];

/** Replaces a move wherever it is: two variations can share their first moves. */
export function replaceInLine(line: FreeLine, old: GameMove, move: GameMove): FreeLine {
  const swap = (m: GameMove) => (same(m, old) ? { ...move, ply: m.ply } : m);
  return {
    ...line,
    moves: line.moves.map(swap),
    variations: line.variations.map((v) => ({ ...v, moves: v.moves.map(swap) })),
  };
}

/** A line of the engine, such as "3. Bb5 a6 4. Ba4", move by move from `fen`. */
export function engineMoves(fen: string, text: string | undefined): { san: string; uci: string }[] {
  const chess = new Chess(fen);
  const moves: { san: string; uci: string }[] = [];
  for (const word of (text ?? "").split(/\s+/)) {
    const san = word.replace(/^\d+\.+/, "");
    if (!san) continue;
    try {
      const played = chess.move(san);
      moves.push({ san: played.san, uci: played.lan });
    } catch {
      break;
    }
  }
  return moves;
}

/** How the game ended on this board, if it did. */
export function ending(fen: string): string | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return `Jaque mate: ganan las ${chess.turn() === "w" ? "negras" : "blancas"}`;
  if (chess.isStalemate()) return "Ahogado: tablas";
  if (chess.isInsufficientMaterial()) return "Tablas por falta de piezas";
  return null;
}

/** A pawn about to reach the last row, to ask what it becomes. */
export function promotes(fen: string, from: string, to: string): Color | null {
  try {
    const move = new Chess(fen).move({ from, to, promotion: "q" });
    return move.isPromotion() ? (move.color === "w" ? "white" : "black") : null;
  } catch {
    return null;
  }
}

const FEN = /^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+(\s|$)/;

/** A FEN with the fields that are often left out; null if it is not one. */
export function readFen(text: string): string | null {
  const trimmed = text.trim();
  if (!FEN.test(trimmed)) return null;
  const given = trimmed.split(/\s+/);
  return ["", "w", "-", "-", "0", "1"].map((missing, i) => given[i] ?? missing).join(" ");
}

/** The position or the game in a text copied from elsewhere; null if it has neither. */
export function readLine(text: string, judged: boolean): FreeLine | null {
  const fen = readFen(text);
  try {
    if (fen) return emptyLine(new Chess(fen).fen());
    const chess = new Chess();
    chess.loadPgn(text.trim());
    const played = chess.history({ verbose: true });
    const start = chess.getHeaders().FEN;
    if (!played.length && !start) return null;
    return lineOf(
      played[0]?.before ?? chess.fen(),
      played.map((m) => m.lan),
      judged,
    );
  } catch {
    return null;
  }
}

/** A line from its moves; those after an illegal one are left out. */
function lineOf(start: string, uci: string[], judged: boolean): FreeLine {
  const moves: GameMove[] = [];
  for (const text of uci) {
    const fen = moves.at(-1)?.fen_after ?? start;
    const move = makeMove(fen, stepOf(text), { ply: moves.length + 1, user: null, judged });
    if (!move) break;
    moves.push(move);
  }
  return { start, moves, variations: [] };
}

/** The line on the board as a PGN. */
export function toPgn(line: FreeLine, cursor: Cursor): string {
  const chess = new Chess(line.start);
  if (line.start !== START_FEN) {
    chess.setHeader("SetUp", "1");
    chess.setHeader("FEN", line.start);
  }
  for (const move of wholeLine(line, cursor)) chess.move(move.san);
  return chess.pgn();
}

interface Saved {
  cursor: Cursor; // its variation, counted from 1 in the order they are saved
  orientation: Color;
  start: string;
  moves: string[];
  variations: { from: number; moves: string[] }[];
}

/** Only the moves are kept: Stockfish remembers what it said about them. */
export function save(line: FreeLine, cursor: Cursor, orientation: Color): string {
  const uci = (moves: GameMove[]) => moves.map((m) => m.uci);
  const variation = cursor.variation && line.variations.findIndex((v) => v.id === cursor.variation) + 1;
  const saved: Saved = {
    cursor: { ...cursor, variation },
    orientation,
    start: line.start,
    moves: uci(line.moves),
    variations: line.variations.map((v) => ({ from: v.from, moves: uci(v.moves) })),
  };
  return JSON.stringify(saved);
}

export function restore(
  text: string | null,
  judged: boolean,
): { line: FreeLine; cursor: Cursor; orientation: Color } | null {
  try {
    const saved = JSON.parse(text ?? "null") as Saved | null;
    if (!saved) return null;
    let line = lineOf(new Chess(saved.start).fen(), saved.moves, judged);
    for (const variation of saved.variations) {
      let cursor = inGame(variation.from);
      for (const uci of variation.moves) {
        const next = playFree(line, cursor, stepOf(uci), judged);
        if (!next) break;
        ({ line, cursor } = next);
      }
    }
    const there = currentMove(line.moves, line.variations, saved.cursor);
    return {
      line,
      cursor: there ? saved.cursor : inGame(0),
      orientation: saved.orientation === "black" ? "black" : "white",
    };
  } catch {
    return null; // from another version, or damaged
  }
}
