import { useId } from "react";
import { useChessboardContext } from "react-chessboard";

import { pieceAt } from "../format";
import type { BoardArrow, MotifIcon } from "../marks";
import type { Color } from "../types";
import { MotifGlyph } from "./MotifGlyph";

type Point = readonly [x: number, y: number];

/** Centre of a square, in squares from the top left corner of the board. */
function centre(square: string, orientation: Color): Point {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return orientation === "white" ? [file + 0.5, 7.5 - rank] : [7.5 - file, rank + 0.5];
}

const HEAD = 0.36; // length of the head, in squares

/** A trail that is born thin at the first point and grows towards the last, `gap` squares short of it. */
function Trail({ points, color, gap, id }: { points: Point[]; color: string; gap: number; id: string }) {
  const start = points[0] as Point;
  const [last, end] = points.slice(-2) as [Point, Point];
  const length = Math.hypot(end[0] - last[0], end[1] - last[1]);
  const [ux, uy] = [(end[0] - last[0]) / length, (end[1] - last[1]) / length];
  const at = (along: number, aside: number) =>
    `${last[0] + ux * along - uy * aside} ${last[1] + uy * along + ux * aside}`;
  const tip = length - gap;
  const neck = tip - Math.min(HEAD, tip - 0.05);
  // One side of the trail up to where it turns (a knight's L), `side` being 1 or -1.
  const tail = (side: number): string[] => {
    if (points.length === 2) return [at(0, 0.025 * side)];
    const leg = Math.hypot(last[0] - start[0], last[1] - start[1]);
    const [vx, vy] = [(last[0] - start[0]) / leg, (last[1] - start[1]) / leg];
    const beside = ([x, y]: Point, nx: number, ny: number, width: number) =>
      `${x + nx * width * side} ${y + ny * width * side}`;
    return [beside(start, -vy, vx, 0.025), beside(last, -vy - uy, vx + ux, 0.06)];
  };
  return (
    <>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={start[0]} y1={start[1]} x2={end[0]} y2={end[1]}>
        <stop offset="0" stopColor={color} stopOpacity="0.4" />
        <stop offset="0.6" stopColor={color} stopOpacity="0.95" />
        <stop offset="1" stopColor={color} />
      </linearGradient>
      <path
        fill={`url(#${id})`}
        d={
          `M${[...tail(-1), at(neck + 0.1, -0.085)].join("L")}L${at(neck, -0.23)}Q${at(tip - 0.12, -0.1)} ${at(tip, 0)}` +
          `Q${at(tip - 0.12, 0.1)} ${at(neck, 0.23)}L${[at(neck + 0.1, 0.085), ...tail(1).reverse()].join("L")}z`
        }
      />
    </>
  );
}

/** From the centre of a square to its edge, in the direction of the arrow. */
function toEdge(from: Point, to: Point): number {
  const [dx, dy] = [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])];
  return (0.5 * Math.hypot(dx, dy)) / Math.max(dx, dy);
}

/** The four corners of a square: the piece that suffers the tactic. */
function Corners({ at: [x, y], color }: { at: Point; color: string }) {
  const corners = [-1, 1].flatMap((i) =>
    [-1, 1].map((j) => `M${x + i * 0.44} ${y + j * 0.27}V${y + j * 0.44}H${x + i * 0.27}`),
  );
  return <path className="board-corners" d={corners.join("")} stroke={color} />;
}

/** Where a knight turns: every arrow of its moves is an L, the long side first. Null for any other move. */
function knightCorner(from: Point, to: Point): Point | null {
  const [dx, dy] = [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])];
  if (dx * dy !== 2) return null;
  return dy > dx ? [from[0], to[1]] : [to[0], from[1]];
}

interface LayerProps {
  arrows: BoardArrow[];
  fen: string;
  orientation: Color;
}

/** The app's arrows, under the pieces so that none is covered. */
export function BoardArrows({ arrows, fen, orientation }: LayerProps) {
  const id = useId();
  if (arrows.length === 0) return null;
  return (
    <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
      {arrows.map(({ startSquare, endSquare, color, motif, via }) => {
        const [from, end] = [centre(startSquare, orientation), centre(endSquare, orientation)];
        const to = via ? centre(via, orientation) : end;
        const corner = knightCorner(from, to);
        // Up to the edge of the square it frames or of the piece it takes; else, into the square.
        const gap = motif || pieceAt(fen, endSquare) ? toEdge(corner ?? from, to) - 0.02 : 0.1;
        const key = `${startSquare}${endSquare}${motif ?? color}`;
        return (
          <g key={key}>
            <Trail
              points={corner ? [from, corner, to] : [from, to]}
              color={color}
              gap={gap}
              id={`${id}${key}`.replace(/[^\w-]/g, "")}
            />
            {motif && <Corners at={to} color={color} />}
            {via && (
              <>
                <line className="board-dots" x1={to[0]} y1={to[1]} x2={end[0]} y2={end[1]} stroke={color} />
                <Corners at={end} color={color} />
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** The arrows the player draws with the right button, also while drawing one. */
export function OwnArrows({ fen, orientation }: Omit<LayerProps, "arrows">) {
  const { internalArrows, newArrowStartSquare, newArrowOverSquare } = useChessboardContext();
  const drawing =
    newArrowStartSquare && newArrowOverSquare && newArrowOverSquare.square !== newArrowStartSquare
      ? [{ startSquare: newArrowStartSquare, endSquare: newArrowOverSquare.square, color: newArrowOverSquare.color }]
      : [];
  const drawn = internalArrows.filter(
    (a) => !drawing.some((d) => d.startSquare === a.startSquare && d.endSquare === a.endSquare),
  );
  return <BoardArrows arrows={[...drawn, ...drawing]} fen={fen} orientation={orientation} />;
}

const SEAL = 0.32; // half its diagonal, in squares
/** Corners for the seal, best first. The top right one is for the badge of the move. */
const SPOTS: Point[] = [[-1, -1], [-1, 1], [1, 1]];

/** Where the seal of a piece goes: a corner of its square, inside the board and off its arrows. */
export function sealPosition({ square, targets }: MotifIcon, orientation: Color): Point {
  const [x, y] = centre(square, orientation);
  const cost = ([i, j]: Point) => {
    const spot: Point = [x + i * 0.42, y + j * 0.42];
    const outside = spot.filter((v) => v < SEAL || v > 8 - SEAL).length * 0.5;
    const closest = targets.map((target) => {
      const to = centre(target, orientation);
      const [tx, ty] = knightCorner([x, y], to) ?? to; // the way the arrow leaves
      const length = Math.hypot(tx - x, ty - y);
      const cosine = ((tx - x) * i + (ty - y) * j) / (length * Math.SQRT2);
      return cosine > 0.8 ? 2 : cosine > 0.6 && length < 1.2 ? 1 : 0; // a short arrow has little room
    });
    return outside + Math.max(0, ...closest);
  };
  const [i, j] = SPOTS.reduce((best, spot) => (cost(spot) < cost(best) ? spot : best));
  const inside = (v: number) => Math.min(8 - SEAL, Math.max(SEAL, v));
  return [inside(x + i * 0.42), inside(y + j * 0.42)];
}

/** Which tactic it is, in the green and gold of Teachess' queen. */
export function MotifSeal({ icon, orientation }: { icon: MotifIcon; orientation: Color }) {
  const [x, y] = sealPosition(icon, orientation);
  return (
    <span className="board-seal" style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }}>
      <MotifGlyph motif={icon.motif} />
    </span>
  );
}
