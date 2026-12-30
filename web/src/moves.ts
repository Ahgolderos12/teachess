/** Finds the moves inside a text, so each piece letter can be shown as a small piece. */
import type { Color, Explanation } from "./types";

export type PieceLetter = "K" | "Q" | "R" | "B" | "N";

export type MoveColor = Color | null | ((san: string) => Color | null);

export type MovePart =
  | string
  | { before: string; piece: PieceLetter; after: string; color: Color | null }; // "e8=" Q "+"

const NUMBER = String.raw`\d+(?<dots>\.{3}|\.)(?!\d)`;
const PIECE = String.raw`(?<piece>[KQRBN])[a-h]?[1-8]?x?[a-h][1-8][+#]?(?![\p{L}\d])`;
const PAWN = String.raw`(?:[a-h]x)?[a-h][1-8](?:=(?<promoted>[QRBN]))?[+#]?(?![\p{L}\d])`;
const CASTLING = String.raw`O-O(?:-O)?[+#]?(?![\p{L}\d])`;
const TOKEN = new RegExp(String.raw`(?<![\p{L}\d])(?:${NUMBER}|${PIECE}|${PAWN}|${CASTLING})`, "gu");

/**
 * Splits a text at its piece letters. Whose move it is comes from the numbering ("20... Qd6
 * 21. Qxd6 Bxd6") and, without it, from `color`: one side, or the side of each move. Pawn moves and castling carry no piece.
 */
export function splitMoves(text: string, color: MoveColor = null): MovePart[] {
  const parts: MovePart[] = [];
  let turn: Color | null = null; // of the next move, while the numbered line goes on
  let end = 0; // of the last token
  let done = 0; // text already in `parts`
  const push = (from: number, to: number, piece: string, side: Color | null) => {
    const at = text.indexOf(piece, from);
    if (from > done) parts.push(text.slice(done, from));
    parts.push({
      before: text.slice(from, at),
      piece: piece as PieceLetter,
      after: text.slice(at + 1, to),
      color: side,
    });
    done = to;
  };
  for (const match of text.matchAll(TOKEN)) {
    const { dots, piece, promoted } = match.groups!;
    const start = match.index;
    if (text.slice(end, start).trim() !== "") turn = null;
    end = start + match[0].length;
    if (dots) {
      turn = dots === "." ? "white" : "black";
      continue;
    }
    const letter = piece ?? promoted;
    if (letter) push(start, end, letter, turn ?? (typeof color === "function" ? color(match[0]) : color));
    if (turn) turn = turn === "white" ? "black" : "white";
  }
  if (done < text.length) parts.push(text.slice(done));
  return parts;
}

/** Who plays the moves an explanation names: the rival, unless it is about the best move. */
export function explanationColor(explanation: Explanation, mover: Color): Color {
  return explanation.reveals_best ? mover : otherColor(mover);
}

export function otherColor(color: Color): Color {
  return color === "white" ? "black" : "white";
}
