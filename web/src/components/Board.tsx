import { Chess, type Square } from "chess.js";
import { type ComponentProps, type CSSProperties, type JSX, useEffect, useMemo, useRef, useState } from "react";
import { Chessboard, ChessboardProvider, defaultArrowOptions, defaultPieces } from "react-chessboard";

import { badgePosition } from "../badges";
import { sideToMove } from "../format";
import type { BoardArrow, MotifIcon } from "../marks";
import { getPref } from "../prefs";
import { isStepBack, play, prepareSounds, soundOf } from "../sound";
import { CLASSIC, useTheme } from "../theme";
import type { Badge } from "../types";
import { BoardArrows, MotifSeal, OwnArrows } from "./BoardArrows";
import { BrilliantBurst } from "./BrilliantBurst";
import { MoveBadge } from "./MoveBadge";

type BoardOptions = NonNullable<ComponentProps<typeof Chessboard>["options"]>;

const BADGE_SIZE = 6; // % of the board
const LANDING = 0.15; // seconds the piece takes to arrive
const YELLOW = "#fccb43";
const MARKED = "rgba(235, 97, 80, 0.8)"; // the red of Chess.com

export const SELECTED: CSSProperties = { boxShadow: `inset 0 0 0 4px ${YELLOW}` };
const TARGET: CSSProperties = {
  backgroundImage: "radial-gradient(circle, rgba(23, 32, 28, 0.35) 18%, transparent 20%)",
};
const CAPTURE: CSSProperties = {
  backgroundImage: "radial-gradient(circle, transparent 58%, rgba(23, 32, 28, 0.35) 60%)",
};

/** Own piece set on a 45×45 grid: [outline, inner lines]. */
export const SHAPES: Record<string, [body: string, detail: string]> = {
  P: ["M22.5 8a6 6 0 1 0 .01 0zM17 21h11l-1 3c0 6 3 9 6 13H12c3-4 6-7 6-13z", ""],
  R: ["M11 9h5v4h4V9h5v4h4V9h5v9l-4 3v11l4 5H11l4-5V21l-4-3z", "M15 21h15M15 32h15"],
  N: [
    "M14 37c0-8 7-10 7-16-3 2-5 4-8 4-2 0-4-2-3-4l6-9 1-5 4 3c8 0 14 7 14 17v10z",
    "M18 15.5h.1M28 15c3 4 4 9 3.5 16",
  ],
  B: [
    "M22.5 5.5a2.8 2.8 0 1 0 .01 0zM22.5 11c-6 5-8 9-8 13 0 3 2 5 4 6l-6 7h20l-6-7c2-1 4-3 4-6 0-4-2-8-8-13z",
    "M22.5 17v8M18.5 21h8M18 30h9",
  ],
  Q: ["M9 13l6 9 2-13 5.5 12L28 9l2 13 6-9-4 19 1 5H12l1-5z", "M13.5 31.5h18"],
  K: [
    "M21 5h3v3h3v3h-3v4c4-3 12-1 12 5 0 5-4 7-5 11v6H14v-6c-1-4-5-6-5-11 0-6 8-8 12-5v-4h-3V8h3z",
    "M14 31h17",
  ],
};

/** A piece within its 45×45 square, from the set the player chose unless told which (`classic`). */
export function PieceShape({ type, white, classic }: { type: string; white: boolean; classic?: boolean }) {
  const chosen = useTheme("pieces") === CLASSIC;
  if (classic ?? chosen) {
    return (
      <svg width="45" height="45">
        {defaultPieces[`${white ? "w" : "b"}${type}`]?.()}
      </svg>
    );
  }
  const [body, detail] = SHAPES[type]!;
  const side = white ? "white" : "black";
  const line = `var(--piece-${side}-line)`;
  return (
    <g strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
      <path d={body} fill={`var(--piece-${side})`} stroke={line} />
      {detail && <path d={detail} fill="none" stroke={white ? line : "var(--piece-black-detail)"} />}
    </g>
  );
}

function piece(type: string, white: boolean) {
  return (props?: { svgStyle?: CSSProperties }): JSX.Element => (
    <svg
      viewBox="0 0 45 45"
      width="100%"
      height="100%"
      style={props?.svgStyle}
    >
      <PieceShape type={type} white={white} />
    </svg>
  );
}

const PIECES = Object.fromEntries(
  Object.keys(SHAPES).flatMap((type) => [
    [`w${type}`, piece(type, true)],
    [`b${type}`, piece(type, false)],
  ]),
);

/** One piece on its own, e.g. "wP", for text and lists. */
export function PieceIcon({ code }: { code: string }) {
  return <span className="piece-icon">{PIECES[code]?.()}</span>;
}

export const LOOK: BoardOptions = {
  // The player's own arrows (right button), on every board. `OwnArrows` draws them.
  allowDrawingArrows: true,
  arrowOptions: {
    ...defaultArrowOptions,
    colors: { ...defaultArrowOptions.colors, default: "var(--arrow-own)" },
  },
  pieces: PIECES,
  lightSquareStyle: { backgroundColor: "var(--board-light)" },
  darkSquareStyle: { backgroundColor: "var(--board-dark)" },
  lightSquareNotationStyle: { color: "var(--board-on-light)" },
  darkSquareNotationStyle: { color: "var(--board-on-dark)" },
};

const NO_ARROWS: BoardArrow[] = [];
const NO_SQUARES: string[] = [];

/** Where a piece can go: a dot on empty squares, a ring on captures. */
function moveStyles(fen: string, from: string): Record<string, CSSProperties> {
  try {
    const moves = new Chess(fen).moves({ verbose: true, square: from as Square });
    const targets = moves.map((m) => [m.to, m.isCapture() || m.isEnPassant() ? CAPTURE : TARGET]);
    return { [from]: SELECTED, ...Object.fromEntries(targets) };
  } catch {
    return {}; // not a position that can be played
  }
}

/**
 * The app's chessboard: react-chessboard with Teachess colours and pieces. On every board,
 * clicking or picking up a piece of the side to move shows where it can go, and a right click
 * paints a square red.
 */
export function Board({
  options,
  badge,
  icons = [],
  onMove,
  silent = false,
}: {
  options: Omit<
    BoardOptions,
    | "allowDrawingArrows"
    | "allowDragging"
    | "arrows"
    | "canDragPiece"
    | "onPieceDrag"
    | "onPieceDragCancel"
    | "onPieceDrop"
    | "onSquareClick"
    | "onSquareMouseDown"
    | "onSquareMouseUp"
    | "position"
  > & { position: string; arrows?: BoardArrow[] }; // `position` is a full FEN
  badge?: { square: string; badge: Badge | null } | null; // verdict pinned to a square; null: on its way
  icons?: MotifIcon[]; // seals of the tactics the arrows show
  /** Plays a move, by dragging or with two clicks; false if it cannot be. Without it, only a look. */
  onMove?: (from: string, to: string) => boolean;
  silent?: boolean; // moves too fast to be heard, except the brilliant ones
}) {
  const fen = options.position;
  const brilliant = badge?.badge === "brilliant" ? badge.square : null;
  const heard = useRef({ fen, brilliant });
  useEffect(prepareSounds, []);
  const [burst, setBurst] = useState<{ fen: string } | null>(null);
  useEffect(() => {
    const before = heard.current;
    heard.current = { fen, brilliant };
    const sound = soundOf(before.fen, fen);
    if (sound && !silent) play(sound);
    if (before.fen === fen && before.brilliant === brilliant) return;
    // Reaching a brilliant move, or Stockfish just calling it so; not going back over it.
    const celebrated = brilliant !== null && !isStepBack(before.fen, fen) && getPref("celebrate");
    setBurst(celebrated ? { fen } : null);
    if (celebrated) play("brilliant", sound ? LANDING : 0);
  }, [fen, brilliant, silent]);
  // A new position starts afresh, without the piece picked before. An arrow that arrives while
  // the player is about to move does not take it from their hand.
  const [picked, setPicked] = useState<{ square: string; fen: string } | null>(null);
  const selected = picked?.fen === fen ? picked.square : null;
  const turn = sideToMove(fen);
  // The squares painted with the right button last as long as the arrows drawn with it.
  const [marked, setMarked] = useState(NO_SQUARES);
  const rightPress = useRef<string | null>(null);
  useEffect(() => setMarked(NO_SQUARES), [fen]);
  const squareStyles = useMemo(() => {
    const styles = { ...options.squareStyles };
    for (const square of marked) styles[square] = { ...styles[square], backgroundColor: MARKED };
    if (!selected) return styles;
    for (const [square, style] of Object.entries(moveStyles(fen, selected))) {
      styles[square] = { ...styles[square], ...style };
    }
    return styles;
  }, [options.squareStyles, fen, selected, marked]);
  const pick = (square: string | null) => setPicked(square ? { square, fen } : null);

  const orientation = options.boardOrientation ?? "white";
  const position = badge && badgePosition(badge.square, orientation, BADGE_SIZE);
  return (
    <div className="board-frame">
      <ChessboardProvider
        options={{
          ...LOOK,
          ...options,
          arrows: NO_ARROWS, // `BoardArrows` draws the app's
          squareStyles,
          allowDragging: onMove !== undefined,
          canDragPiece: ({ piece }) => piece.pieceType[0] === turn,
          // A press and release on one square marks it; dragging to another draws an arrow.
          onSquareMouseDown: ({ square }, e) => {
            if (e.button === 0) setMarked(NO_SQUARES);
            rightPress.current = e.button === 2 ? square : null;
          },
          onSquareMouseUp: ({ square }, e) => {
            if (e.button !== 2 || rightPress.current !== square) return;
            rightPress.current = null;
            setMarked((all) => (all.includes(square) ? all.filter((s) => s !== square) : [...all, square]));
          },
          onPieceDrag: ({ square }) => pick(square),
          onPieceDragCancel: () => pick(null),
          onPieceDrop: ({ sourceSquare, targetSquare }) => {
            pick(null);
            return Boolean(targetSquare && targetSquare !== sourceSquare && onMove?.(sourceSquare, targetSquare));
          },
          onSquareClick: ({ piece, square }) => {
            if (piece?.pieceType[0] === turn) pick(square === selected ? null : square);
            else {
              pick(null);
              if (selected) onMove?.(selected, square);
            }
          },
        }}
      >
        <Chessboard />
        <BoardArrows arrows={options.arrows ?? NO_ARROWS} fen={fen} orientation={orientation} />
        <OwnArrows fen={fen} orientation={orientation} />
      </ChessboardProvider>
      {icons.map((icon) => (
        <MotifSeal key={`${icon.motif}${icon.square}`} icon={icon} orientation={orientation} />
      ))}
      {brilliant && burst?.fen === fen && <BrilliantBurst square={brilliant} orientation={orientation} />}
      {badge && position && (
        <div
          className={brilliant && burst?.fen === fen ? "board-badge board-badge-pop" : "board-badge"}
          style={{ left: `${position.left}%`, top: `${position.top}%`, width: `${BADGE_SIZE}%` }}
        >
          {badge.badge ? <MoveBadge badge={badge.badge} /> : <span className="badge-wait" />}
        </div>
      )}
    </div>
  );
}
