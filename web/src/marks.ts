import type { CSSProperties } from "react";
import type { Arrow } from "react-chessboard";

import type { Explanation, ExplanationMarks, MarkArrow, MarkSquare } from "./types";

export const BEST_ARROW = "#1d5c47";
export const PLAYED_ARROW = "#c8371e";
const ATTACK_ARROW = "#e08a00";

const ARROW_COLORS: Record<MarkArrow["role"], string> = {
  best: BEST_ARROW,
  reply: PLAYED_ARROW,
  attack: ATTACK_ARROW,
  pin: ATTACK_ARROW,
};

const ring = (color: string, tint: string): CSSProperties => ({
  boxShadow: `inset 0 0 0 4px ${color}`,
  backgroundImage: `linear-gradient(${tint}, ${tint})`, // over the square's own colour
});
const DANGER = ring(PLAYED_ARROW, "rgba(200, 55, 30, 0.5)");
const CHANCE = ring(BEST_ARROW, "rgba(29, 92, 71, 0.5)");
const SOURCE = ring(ATTACK_ARROW, "rgba(224, 138, 0, 0.5)");

/** Pieces that do the harm; every other role is a piece that suffers it. */
const SOURCES: ReadonlySet<MarkSquare["role"]> = new Set(["attacker", "passed_pawn", "outpost"]);

export interface Drawing {
  arrows: Arrow[];
  squareStyles: Record<string, CSSProperties>;
}

/**
 * Marks of an explanation worth drawing. A move that only "makes the position worse" has no
 * motive to show, so an arrow would suggest one that nobody found.
 */
export function drawableMarks(explanation: Explanation | null | undefined): ExplanationMarks | null {
  return explanation && explanation.reason !== "positional" ? explanation.marks : null;
}

/** Red for what the move gives away, green for what it missed, orange for the piece behind it. */
export function drawMarks(marks: ExplanationMarks, missed: boolean): Drawing {
  return {
    arrows: marks.arrows.map(({ from, to, role }) => ({
      startSquare: from,
      endSquare: to,
      color: ARROW_COLORS[role],
    })),
    squareStyles: Object.fromEntries(
      marks.squares.map(({ square, role }) => [
        square,
        SOURCES.has(role) ? SOURCE : missed ? CHANCE : DANGER,
      ]),
    ),
  };
}

/** The drawing for a move just tried, unless it gives the best move away. */
export function drawAnswer(explanation: Explanation | null | undefined): Drawing | null {
  const marks = drawableMarks(explanation);
  return marks?.position === "after" && !explanation!.reveals_best ? drawMarks(marks, false) : null;
}
