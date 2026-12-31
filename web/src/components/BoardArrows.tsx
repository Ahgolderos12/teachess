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

const HEAD = 0.22; // length of the head, in squares
const HALF_HEAD = 0.15; // half its width

/** Two passes, the dark lines first and the colour between them. */
function Outlined({ className, color, d }: { className: string; color: string; d: string }) {
  return (
    <>
      <path className={`${className} board-edge`} d={d} />
      <path className={className} d={d} stroke={color} />
    </>
  );
}

/** A band of colour between two parallel lines, with a small head, `gap` squares short of the end. */
function Line({ points, color, gap }: { points: Point[]; color: string; gap: number }) {
  const [last, end] = points.slice(-2) as [Point, Point];
  const length = Math.hypot(end[0] - last[0], end[1] - last[1]);
  const [ux, uy] = [(end[0] - last[0]) / length, (end[1] - last[1]) / length];
  const at = (along: number, aside = 0) =>
    `${last[0] + ux * along - uy * aside} ${last[1] + uy * along + ux * aside}`;
  const [tip, neck] = [length - gap, length - gap - HEAD];
  const body = `M${points.slice(0, -1).map((p) => p.join(" ")).join("L")}L${at(neck + 0.05)}`;
  const head = `M${at(neck, -HALF_HEAD)}L${at(tip)}L${at(neck, HALF_HEAD)}z`;
  return (
    <>
      <path className="board-line board-edge" d={body} />
      <path className="board-head board-edge" d={head} />
      <path className="board-line" d={body} stroke={color} />
      <path className="board-head" d={head} fill={color} />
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
  return <Outlined className="board-corners" color={color} d={corners.join("")} />;
}

/** The way a knight goes: the long side first. Null for any other move. */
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
export function BoardArrows({ arrows, fen, orientation, own = false }: LayerProps & { own?: boolean }) {
  if (arrows.length === 0) return null;
  return (
    <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
      {arrows.map(({ startSquare, endSquare, color, motif, via }) => {
        const [from, end] = [centre(startSquare, orientation), centre(endSquare, orientation)];
        const to = via ? centre(via, orientation) : end;
        const corner = own ? knightCorner(from, to) : null;
        // Up to the square it frames or the piece it takes; else, into the square.
        const gap = motif || pieceAt(fen, endSquare) ? toEdge(corner ?? from, to) + 0.05 : 0.1;
        return (
          <g key={`${startSquare}${endSquare}${motif ?? color}`}>
            <Line points={corner ? [from, corner, to] : [from, to]} color={color} gap={gap} />
            {motif && <Corners at={to} color={color} />}
            {via && (
              <>
                <Outlined className="board-dots" color={color} d={`M${to.join(" ")}L${end.join(" ")}`} />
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
  return <BoardArrows arrows={[...drawn, ...drawing]} fen={fen} orientation={orientation} own />;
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
      const [tx, ty] = centre(target, orientation);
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
