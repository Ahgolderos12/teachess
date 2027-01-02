import { Chess } from "chess.js";
import type { CSSProperties } from "react";
import type { Arrow } from "react-chessboard";

import { uciSquares } from "./format";
import type {
  CreatedTactic,
  Explanation,
  ExplanationMarks,
  GameMove,
  MarkArrow,
  MarkSquare,
  Motif,
  MoveEvaluation,
} from "./types";

export const BEST_ARROW = "var(--arrow-best)"; // the player chooses it: theme.ts
export const PLAYED_ARROW = "#c8371e";
const ATTACK_ARROW = "#e08a00";

/** Colour of each tactic, chosen to go with the green board. */
export const MOTIF_COLORS: Record<Motif, string> = {
  mate: "#c8371e",
  fork: "#1d5f96",
  attack: "#d8621a",
  discovered: "#d18f00",
  pin: "#6f3c9b",
  skewer: "#ad2f68",
  trapped: "#6b4023",
  defender: "#d8621a",
};

/** An arrow the app draws. With a motive, it also frames the piece or square it aims at. */
export interface BoardArrow extends Arrow {
  motif?: Motif;
  /** Piece in the way of a pin or a skewer: the arrow stops there and goes on in dots. */
  via?: string;
}

const arrowColor = (role: MarkArrow["role"]) =>
  role === "best" ? BEST_ARROW : role === "reply" ? PLAYED_ARROW : MOTIF_COLORS[role];

/** Seal of a tactic, beside the piece that does it and away from what it aims at. */
export interface MotifIcon {
  motif: Motif;
  square: string;
  targets: string[];
}

const ring = (color: string, tint: string): CSSProperties => ({
  boxShadow: `inset 0 0 0 4px ${color}`,
  backgroundImage: `linear-gradient(${tint}, ${tint})`, // over the square's own colour
});
const DANGER = ring(PLAYED_ARROW, "rgba(200, 55, 30, 0.5)");
const CHANCE = ring(BEST_ARROW, `color-mix(in srgb, ${BEST_ARROW} 50%, transparent)`);
/** The king under attack glows, like in most chess sites. */
const CHECKED: CSSProperties = {
  backgroundImage: "radial-gradient(circle, rgba(240, 40, 40, 0.95) 15%, rgba(240, 40, 40, 0) 75%)",
};
const SOURCE = ring(ATTACK_ARROW, "rgba(224, 138, 0, 0.5)");

/** Pieces that do the harm; every other role is a piece that suffers it. */
const SOURCES: ReadonlySet<MarkSquare["role"]> = new Set(["attacker", "passed_pawn", "outpost"]);

export interface Drawing {
  arrows: BoardArrow[];
  squareStyles: Record<string, CSSProperties>;
  icons: MotifIcon[];
}

const NOTHING: Drawing = { arrows: [], squareStyles: {}, icons: [] };

/**
 * Marks of an explanation worth drawing. A move that only "makes the position worse" has no
 * motive to show, so an arrow would suggest one that nobody found.
 */
export function drawableMarks(explanation: Explanation | null | undefined): ExplanationMarks | null {
  return explanation && explanation.reason !== "positional" ? explanation.marks : null;
}

/** The marked square strictly between two others on the same line, if any. */
function squareBetween(from: string, to: string, squares: MarkSquare[]): string | undefined {
  const at = (square: string) => [square.charCodeAt(0), square.charCodeAt(1)] as const;
  const [x1, y1] = at(from);
  const [x2, y2] = at(to);
  return squares.find(({ square }) => {
    const [x, y] = at(square);
    const along = (x - x1) * (x2 - x) + (y - y1) * (y2 - y);
    return (x - x1) * (y2 - y1) === (y - y1) * (x2 - x1) && along > 0;
  })?.square;
}

/**
 * Tactics have their own colour and seal and need no more than the arrow. Without one: red for
 * what the move gives away, green for what it missed, orange for the piece behind it.
 */
export function drawMarks(marks: ExplanationMarks, missed: boolean): Drawing {
  const icons = new Map<string, MotifIcon>(); // one fork, one seal
  const arrows = marks.arrows.map(({ from, to, role }): BoardArrow => {
    const arrow = { startSquare: from, endSquare: to, color: arrowColor(role) };
    if (role === "reply" || role === "best") return arrow;
    const icon = icons.get(`${role} ${from}`) ?? { motif: role, square: from, targets: [] };
    icon.targets.push(to);
    icons.set(`${role} ${from}`, icon);
    const via = role === "pin" || role === "skewer" ? squareBetween(from, to, marks.squares) : undefined;
    return { ...arrow, motif: role, ...(via && { via }) };
  });
  const squares = marks.squares.flatMap(({ square, role }) => {
    if (role === "king") return [[square, CHECKED] as const];
    if (icons.size) return [];
    return [[square, SOURCES.has(role) ? SOURCE : missed ? CHANCE : DANGER] as const];
  });
  return { arrows, squareStyles: Object.fromEntries(squares), icons: [...icons.values()] };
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

const arrow = (uci: string | null, color: string): BoardArrow[] => {
  const squares = uciSquares(uci);
  return squares ? [{ startSquare: squares[0], endSquare: squares[1], color }] : [];
};

/** The tactic, other than a plain attack, that the first move of an explanation sets up. */
function firstBlow(explanation: Explanation): Motif | null {
  const created = explanation.sequence?.steps[0]?.created;
  if (explanation.reason === "missed_mate" || explanation.reason === "allows_mate") return "mate";
  return created && created.motif !== "attack" ? created.motif : null;
}

/** An arrow for the next move of a line, with the colour and seal of what it sets up. */
function nextMove(uci: string, motif: Motif | null, missed: boolean): Drawing {
  const squares = uciSquares(uci);
  if (!squares) return NOTHING;
  const color = missed ? BEST_ARROW : motif ? MOTIF_COLORS[motif] : PLAYED_ARROW;
  return {
    arrows: arrow(uci, color).map((a) => (motif ? { ...a, motif } : a)),
    squareStyles: {},
    icons: motif ? [{ motif, square: squares[0], targets: [squares[1]] }] : [],
  };
}

/** The explanation on the board after `step` moves of its line; null: where its motive shows. */
function showReason(explanation: Explanation, step: number | null, played: BoardArrow[]) {
  const { sequence, reveals_best } = explanation;
  const marks = drawableMarks(explanation);
  if (!sequence) {
    const drawing = drawMarks(marks!, reveals_best);
    return { fen: marks!.fen, position: marks!.position, line: null, ...drawing };
  }
  const { steps } = sequence;
  const fens = [sequence.start_fen, ...steps.map((s) => s.fen)];
  const marked = marks ? fens.indexOf(marks.fen) : -1;
  const blow = firstBlow(explanation);
  // A blow of the very next move is best seen coming, on the board where it is still possible.
  const at = Math.min(step ?? (blow ? 0 : Math.max(0, marked)), steps.length);
  const start = reveals_best ? "before" : "after";
  const next = steps[at];
  const drawings: Drawing[] = [];
  if (at === 0 && next && blow) drawings.push(nextMove(next.uci, blow, reveals_best));
  else if (marks && at === marked) drawings.push(drawMarks(marks, reveals_best));
  else {
    const last = uciSquares(steps[at - 1]?.uci) ?? [];
    const created = steps[at - 1]?.created;
    drawings.push({ ...NOTHING, squareStyles: Object.fromEntries(last.map((s) => [s, LAST_STEP])) });
    if (created) drawings.push(drawMarks(created.marks, reveals_best));
    // The next move, if it is the turn of whoever profits and nothing else is on show.
    else if (next && at % 2 === 0) {
      const motif = next.created && next.created.motif !== "attack" ? next.created.motif : null;
      drawings.push(nextMove(next.uci, motif, reveals_best));
    }
  }
  // What makes the square of the king or the piece that falls stand out stays at the start.
  if (at === 0 && marks && at === marked && blow) {
    drawings.unshift({ ...NOTHING, squareStyles: drawMarks(marks, reveals_best).squareStyles });
  }
  const position = at === 0 ? start : "line";
  return {
    fen: fens[at]!,
    position: position as ExplanationMarks["position"],
    line: { startFen: sequence.start_fen, sans: steps.map((s) => s.san), at },
    arrows: [...drawings.flatMap((d) => d.arrows), ...(position === "before" ? played : [])],
    squareStyles: Object.assign({}, ...drawings.map((d) => d.squareStyles)) as Drawing["squareStyles"],
    icons: drawings.flatMap((d) => d.icons),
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
    return { ...can, view: "best", fen: move.fenBefore, position: "before", line: null, ...NOTHING, arrows };
  }
  return { ...can, view: "game", fen: move.fenAfter, position: "after", line: null, ...(move.created ? drawMarks(move.created.marks, false) : NOTHING) };
}

/**
 * How a move is first shown. The reason is drawn at once if it is on the same board, where a
 * blow of the very next move is also seen coming; going
 * straight to a critical moment also opens it when it takes another board.
 */
export function firstView(explanation: Explanation | null | undefined, critical = false): View {
  if (!explanation) return "game"; // a good move: nothing went wrong
  const marks = drawableMarks(explanation);
  const coming = marks && !explanation!.reveals_best && firstBlow(explanation!);
  if (marks && (critical || marks.position === "after" || coming)) return "why";
  return critical ? "best" : "game";
}

/** Without analysis there is no verdict, but what the move creates can still be drawn. */
export function judgedMove(move: GameMove): JudgedMove {
  const { analysis } = move;
  return {
    fenBefore: move.fen_before,
    fenAfter: move.fen_after,
    uci: move.uci,
    bestUci: analysis?.best_move_uci ?? null,
    failed: analysis !== null && analysis.classification !== "ok" && analysis.badge !== "tricky",
    explanation: analysis?.explanation ?? null,
    created: move.created,
  };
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
    failed: result.classification !== "ok" && result.badge !== "tricky",
    explanation: result.explanation,
    created: result.created,
  };
}
