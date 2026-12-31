import { Chess, type Square } from "chess.js";
import { type ComponentProps, type CSSProperties, type JSX, useEffect, useMemo, useRef, useState } from "react";
import { type Arrow, Chessboard, defaultArrowOptions } from "react-chessboard";

import { badgePosition } from "../badges";
import { sideToMove } from "../format";
import { isTactic, MOTIF_COLORS, type MotifIcon } from "../marks";
import { play, soundOf } from "../sound";
import type { Badge, Color } from "../types";
import { MotifGlyph } from "./MotifGlyph";
import { MoveBadge } from "./MoveBadge";

type BoardOptions = NonNullable<ComponentProps<typeof Chessboard>["options"]>;

const BADGE_SIZE = 6; // % of the board
const INK = "#17201c";
const LIGHT = "#eef1dd";
const DARK = "#6f9c7c";
const YELLOW = "#fccb43";

const SELECTED: CSSProperties = { boxShadow: `inset 0 0 0 4px ${YELLOW}` };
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

/**
 * A piece within its 45×45 square. White ones have a thick dark outline; black ones, a light
 * rim, which is what sets them apart from the dark squares.
 */
export function PieceShape({ type, white }: { type: string; white: boolean }) {
  const [body, detail] = SHAPES[type]!;
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      {!white && <path d={body} fill="none" stroke="#fff" strokeWidth="4" />}
      <path d={body} fill={white ? "#fff" : INK} stroke={INK} strokeWidth={white ? 2.3 : 1.6} />
      {detail && <path d={detail} fill="none" stroke={white ? INK : LIGHT} strokeWidth="1.8" />}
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

const LOOK: BoardOptions = {
  // The player's own arrows (right button): on every board, in Teachess yellow.
  allowDrawingArrows: true,
  arrowOptions: {
    ...defaultArrowOptions,
    colors: { ...defaultArrowOptions.colors, default: YELLOW },
    opacity: 0.95,
    arrowStartOffset: 0.3, // from the edge of the piece, not over it
  },
  pieces: PIECES,
  lightSquareStyle: { backgroundColor: LIGHT },
  darkSquareStyle: { backgroundColor: DARK },
  lightSquareNotationStyle: { color: "#3c6148" },
  darkSquareNotationStyle: { color: INK },
};

/** Centre of a square, in squares from the top left corner of the board. */
function centre(square: string, orientation: Color): [x: number, y: number] {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return orientation === "white" ? [file + 0.5, 7.5 - rank] : [7.5 - file, rank + 0.5];
}

/** Point halfway between two squares, in % of the board. */
function middle(from: string, to: string, orientation: Color): { left: string; top: string } {
  const [[x1, y1], [x2, y2]] = [centre(from, orientation), centre(to, orientation)];
  return { left: `${((x1 + x2) / 2) * 12.5}%`, top: `${((y1 + y2) / 2) * 12.5}%` };
}

const SHAFT = 0.09; // half its width, in squares
const HEAD = 0.21;

/** A straight arrow with an outline, from the edge of a piece to the centre of the other. */
function TacticArrow({ arrow, orientation }: { arrow: Arrow; orientation: Color }) {
  const [x1, y1] = centre(arrow.startSquare, orientation);
  const [x2, y2] = centre(arrow.endSquare, orientation);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const neck = length - 0.36;
  const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  return (
    <path
      transform={`translate(${x1} ${y1}) rotate(${angle})`}
      d={`M0.3 ${-SHAFT}H${neck}V${-HEAD}L${length} 0L${neck} ${HEAD}V${SHAFT}H0.3z`}
      fill={arrow.color}
    />
  );
}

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
 * clicking or picking up a piece of the side to move shows where it can go.
 */
export function Board({
  options,
  badge,
  icons = [],
  onMove,
}: {
  options: Omit<
    BoardOptions,
    | "allowDrawingArrows"
    | "allowDragging"
    | "canDragPiece"
    | "onPieceDrag"
    | "onPieceDragCancel"
    | "onPieceDrop"
    | "onSquareClick"
    | "position"
  > & { position: string }; // a full FEN
  badge?: { square: string; badge: Badge | null } | null; // verdict pinned to a square; null: on its way
  icons?: MotifIcon[]; // what the arrows show
  /** Plays a move, by dragging or with two clicks; false if it cannot be. Without it, only a look. */
  onMove?: (from: string, to: string) => boolean;
}) {
  const fen = options.position;
  const heard = useRef(fen);
  useEffect(() => {
    const sound = soundOf(heard.current, fen);
    heard.current = fen;
    if (sound) play(sound);
  }, [fen]);
  // A new position or drawing starts afresh, without the piece picked before.
  const scene = `${fen} ${JSON.stringify(options.arrows ?? [])}`;
  const [picked, setPicked] = useState<{ square: string; scene: string } | null>(null);
  const selected = picked?.scene === scene ? picked.square : null;
  const turn = sideToMove(fen);
  const squareStyles = useMemo(() => {
    const styles = { ...options.squareStyles };
    if (!selected) return styles;
    for (const [square, style] of Object.entries(moveStyles(fen, selected))) {
      styles[square] = { ...styles[square], ...style };
    }
    return styles;
  }, [options.squareStyles, fen, selected]);
  const pick = (square: string | null) => setPicked(square ? { square, scene } : null);

  const orientation = options.boardOrientation ?? "white";
  const position = badge && badgePosition(badge.square, orientation, BADGE_SIZE);
  const arrows = options.arrows ?? [];
  const tactics = arrows.filter(isTactic);
  return (
    <div className="board-frame">
      <Chessboard
        options={{
          ...LOOK,
          ...options,
          arrows: arrows.filter((arrow) => !isTactic(arrow)),
          squareStyles,
          allowDragging: onMove !== undefined,
          canDragPiece: ({ piece }) => piece.pieceType[0] === turn,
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
      />
      {tactics.length > 0 && (
        <svg className="board-tactics" viewBox="0 0 8 8" aria-hidden="true">
          {tactics.map((arrow) => (
            <TacticArrow key={`${arrow.startSquare}${arrow.endSquare}`} arrow={arrow} orientation={orientation} />
          ))}
        </svg>
      )}
      {icons.map(({ motif, from, to }) => (
        <span
          key={`${motif}${from}${to}`}
          className="board-motif"
          style={{ ...middle(from, to, orientation), background: MOTIF_COLORS[motif] }}
        >
          <MotifGlyph motif={motif} />
        </span>
      ))}
      {badge && position && (
        <div
          className="board-badge"
          style={{ left: `${position.left}%`, top: `${position.top}%`, width: `${BADGE_SIZE}%` }}
        >
          {badge.badge ? <MoveBadge badge={badge.badge} /> : <span className="badge-wait" />}
        </div>
      )}
    </div>
  );
}
