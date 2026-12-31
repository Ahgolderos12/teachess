import { useId } from "react";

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

/** A trail that is born thin at one point and grows towards another, `gap` squares short of it. */
function Trail({ from, to, color, gap, id }: { from: Point; to: Point; color: string; gap: number; id: string }) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const tip = Math.hypot(dx, dy) - gap;
  const neck = tip - Math.min(HEAD, tip - 0.05);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  return (
    <g transform={`translate(${from[0]} ${from[1]}) rotate(${angle})`}>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0.2" y1="0" x2={tip} y2="0">
        <stop offset="0" stopColor={color} stopOpacity="0.4" />
        <stop offset="0.6" stopColor={color} stopOpacity="0.95" />
        <stop offset="1" stopColor={color} />
      </linearGradient>
      <path
        fill={`url(#${id})`}
        d={
          `M0 -0.025L${neck + 0.1} -0.085L${neck} -0.23Q${tip - 0.12} -0.1 ${tip} 0` +
          `Q${tip - 0.12} 0.1 ${neck} 0.23L${neck + 0.1} 0.085L0 0.025z`
        }
      />
    </g>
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

/** The app's arrows, under the pieces so that none is covered. */
export function BoardArrows({ arrows, fen, orientation }: { arrows: BoardArrow[]; fen: string; orientation: Color }) {
  const id = useId();
  if (arrows.length === 0) return null;
  return (
    <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
      {arrows.map(({ startSquare, endSquare, color, motif, via }) => {
        const [from, end] = [centre(startSquare, orientation), centre(endSquare, orientation)];
        const to = via ? centre(via, orientation) : end;
        // Up to the edge of the square it frames or of the piece it takes; else, into the square.
        const gap = motif || pieceAt(fen, endSquare) ? toEdge(from, to) - 0.02 : 0.1;
        const key = `${startSquare}${endSquare}${motif ?? color}`;
        return (
          <g key={key}>
            <Trail from={from} to={to} color={color} gap={gap} id={`${id}${key}`.replace(/[^\w-]/g, "")} />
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
