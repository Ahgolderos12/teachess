import { Chess } from "chess.js";
import type { CSSProperties } from "react";
import type { Arrow } from "react-chessboard";

import { uciSquares } from "./format";
import type {
  CreatedTactic,
  Explanation,
  ExplanationMarks,
  MarkArrow,
  MarkSquare,
  MoveEvaluation,
} from "./types";

export const BEST_ARROW = "#155443";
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
const CHANCE = ring(BEST_ARROW, "rgba(21, 84, 67, 0.5)");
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

/** What the move has just set up: the pieces it hits in red if they are the player's, else green. */
function drawCreated(created: CreatedTactic | null | undefined, against: boolean): Drawing {
  return created ? drawMarks(created.marks, !against) : { arrows: [], squareStyles: {} };
}

/** Squares of the move just played along a line. */
const LAST_STEP: CSSProperties = { backgroundColor: "rgba(255, 210, 0, 0.38)" };

/** What a board shows about a move: the game, why the move fails, or the best move. */
export type View = "game" | "why" | "best";

/** A move with the engine's verdict, wherever it was played. */
export interface JudgedMove {
  fenBefore: string;
  fenAfter: string;
  uci: string;
  bestUci: string | null;
  failed: boolean;
  explanation: Explanation | null;
  created?: CreatedTactic | null;
  against?: boolean; // played by the rival
}

export interface Shown extends Drawing {
  view: View; // the one asked for, or "game" if the move has nothing to show in it
  fen: string;
  /** Board on show: before the move, after it, or further along the engine's line. */
  position: ExplanationMarks["position"];
  line: ShownLine | null; // the explanation's moves, to follow them on the board
  canWhy: boolean;
  canBest: boolean;
}

/** The moves of an explanation and how many of them are played on the board. */
export interface ShownLine {
  startFen: string;
  sans: string[];
  at: number;
}

const arrow = (uci: string | null, color: string): Arrow[] => {
  const squares = uciSquares(uci);
  return squares ? [{ startSquare: squares[0], endSquare: squares[1], color }] : [];
};

/** The explanation on the board after `step` moves of its line; null: where its motive shows. */
function showReason(explanation: Explanation, step: number | null, played: Arrow[]) {
  const { sequence, reveals_best } = explanation;
  const marks = drawableMarks(explanation);
  const fens = sequence ? [sequence.start_fen, ...sequence.steps.map((s) => s.fen)] : [];
  const marked = marks ? fens.indexOf(marks.fen) : -1;
  const at = Math.min(step ?? Math.max(0, marked), Math.max(0, fens.length - 1));
  const line = sequence && { startFen: sequence.start_fen, sans: sequence.steps.map((s) => s.san), at };
  const start = reveals_best ? "before" : "after";
  if (marks && (at === marked || !sequence)) {
    const drawing = drawMarks(marks, reveals_best);
    const arrows = marks.position === "before" ? [...drawing.arrows, ...played] : drawing.arrows;
    return { fen: marks.fen, position: marks.position, line, ...drawing, arrows };
  }
  // Elsewhere: the move just played and, if it is the turn of whoever profits, the next one.
  const next = at % 2 === 0 ? sequence!.steps[at] : undefined;
  const last = uciSquares(sequence!.steps[at - 1]?.uci) ?? [];
  return {
    fen: fens[at]!,
    position: at === 0 ? (start as "before" | "after") : ("line" as const),
    line,
    arrows: arrow(next?.uci ?? null, reveals_best ? BEST_ARROW : PLAYED_ARROW),
    squareStyles: Object.fromEntries(last.map((square) => [square, LAST_STEP])),
  };
}

/** Adds the best move, in green, to the board after the move played instead. */
export function withBestArrow(shown: Shown, bestUci: string | null): Shown {
  const best = arrow(bestUci, BEST_ARROW)[0];
  if (!best || shown.position !== "after" || shown.view === "best") return shown;
  const others = shown.arrows.filter(
    (a) => a.startSquare !== best.startSquare || a.endSquare !== best.endSquare,
  );
  return { ...shown, arrows: [...others, best] };
}

/**
 * Board, arrows and squares of a move in one view. Every board of the app draws with this.
 * The plain view of the game also draws the tactic the move has just created, if any.
 * `step`: how many moves of the explanation's line to play.
 */
export function showMove(move: JudgedMove, asked: View, step: number | null = null): Shown {
  const { explanation } = move;
  const canBest = move.bestUci !== null && move.bestUci !== move.uci;
  const can = { canWhy: Boolean(explanation && (explanation.sequence || drawableMarks(explanation))), canBest };
  // Red means error: a good move that was not the best one gets no arrow.
  const played = move.failed ? arrow(move.uci, PLAYED_ARROW) : [];
  if (asked === "why" && can.canWhy) {
    return { ...can, view: "why", ...showReason(explanation!, step, played) };
  }
  if (asked === "best" && canBest) {
    const arrows = [...played, ...arrow(move.bestUci, BEST_ARROW)];
    return { ...can, view: "best", fen: move.fenBefore, position: "before", line: null, arrows, squareStyles: {} };
  }
  return { ...can, view: "game", fen: move.fenAfter, position: "after", line: null, ...drawCreated(move.created, move.against ?? false) };
}

/**
 * How a move is first shown. The reason is drawn at once if it is on the same board; going
 * straight to a critical moment also opens it when it takes another board.
 */
export function firstView(explanation: Explanation | null | undefined, critical = false): View {
  const marks = drawableMarks(explanation);
  if (marks && (critical || marks.position === "after")) return "why";
  return critical ? "best" : "game";
}

/** A move tried on a board (`san`, played on `fenBefore`) with Stockfish's answer. */
export function triedMove(fenBefore: string, san: string, result: MoveEvaluation): JudgedMove {
  const played = new Chess(fenBefore).move(san);
  const best = result.best_move && new Chess(fenBefore).move(result.best_move).lan;
  return {
    fenBefore,
    fenAfter: played.after,
    uci: played.lan,
    bestUci: best || null,
    failed: result.classification !== "ok",
    explanation: result.explanation,
    created: result.created,
  };
}
