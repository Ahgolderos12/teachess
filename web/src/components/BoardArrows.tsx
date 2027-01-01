import { type JSX, useId } from "react";
import { useChessboardContext } from "react-chessboard";

import { pieceAt } from "../format";
import { type BoardArrow, MOTIF_COLORS, type MotifIcon, PLAYED_ARROW } from "../marks";
import { type ArrowDesign, useTheme } from "../theme";
import type { Color, Motif } from "../types";
import { MotifGlyph } from "./MotifGlyph";

type Point = readonly [x: number, y: number];

/** Centre of a square, in squares from the top left corner of the board. */
function centre(square: string, orientation: Color): Point {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return orientation === "white" ? [file + 0.5, 7.5 - rank] : [7.5 - file, rank + 0.5];
}

const GOLD = "var(--highlight)";
const DEEP = "var(--accent-strong)";

/** A tactic between the dark lines of `lines` needs a lighter colour than MOTIF_COLORS to stand out. */
const LIT_COLORS: Record<Motif, string> = {
  mate: "#ec4a2f",
  fork: "#4a9be8",
  attack: "#f5872e",
  discovered: "#fccb43",
  pin: "#ab6fe0",
  skewer: "#ec5f9b",
  trapped: "#b9794a",
  defender: "#f5872e",
};

/** Green and gold designs paint every tactic alike: the seal tells which one it is. */
function colorIn(design: ArrowDesign, color: string, motif?: Motif): string {
  if (design === "trail") return color;
  if (design === "lines") return motif ? LIT_COLORS[motif] : color === PLAYED_ARROW ? LIT_COLORS.mate : color;
  return motif ? GOLD : color;
}

/** The last stretch of an arrow: `at` gives a point so far along it and so far aside. */
function lastStretch(points: Point[]) {
  const [last, end] = points.slice(-2) as [Point, Point];
  const length = Math.hypot(end[0] - last[0], end[1] - last[1]);
  const [ux, uy] = [(end[0] - last[0]) / length, (end[1] - last[1]) / length];
  const at = (along: number, aside = 0) =>
    `${last[0] + ux * along - uy * aside} ${last[1] + uy * along + ux * aside}`;
  return { length, ux, uy, at };
}

/**
 * One side (1 or -1) of a strip that grows from `thin` to `thick` along the arrow, up to its last
 * stretch: a knight's L turns once.
 */
function growingSide(points: Point[], side: number, thin: number, thick: number): string[] {
  const { at, ux, uy } = lastStretch(points);
  if (points.length === 2) return [at(0, thin * side)];
  const [start, last] = points as [Point, Point];
  const leg = Math.hypot(last[0] - start[0], last[1] - start[1]);
  const [vx, vy] = [(last[0] - start[0]) / leg, (last[1] - start[1]) / leg];
  const beside = ([x, y]: Point, nx: number, ny: number, width: number) =>
    `${x + nx * width * side} ${y + ny * width * side}`;
  return [beside(start, -vy, vx, thin), beside(last, -vy - uy, vx + ux, thin + (thick - thin) * 0.6)];
}

/** Outline of an arrow that is born thin and grows, `gap` squares short of the last point. */
function trailPath(points: Point[], gap: number, thin = 0.025, thick = 0.085, wing = 0.23): string {
  const { length, at } = lastStretch(points);
  const tip = length - gap;
  const neck = tip - Math.min(0.36, tip - 0.05);
  const side = (s: number) => growingSide(points, s, thin, thick);
  return (
    `M${[...side(-1), at(neck + 0.1, -thick)].join("L")}L${at(neck, -wing)}Q${at(tip - 0.12, -0.1)} ${at(tip)}` +
    `Q${at(tip - 0.12, 0.1)} ${at(neck, wing)}L${[at(neck + 0.1, thick), ...side(1).reverse()].join("L")}z`
  );
}

interface ShaftProps {
  points: Point[];
  color: string;
  gap: number;
  id: string;
  motif?: Motif;
}

/** «Estela»: fades out where it is born. */
function Trail({ points, color, gap, id }: ShaftProps) {
  const [start, end] = [points[0]!, points.at(-1)!];
  return (
    <>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={start[0]} y1={start[1]} x2={end[0]} y2={end[1]}>
        <stop offset="0" stopColor={color} stopOpacity="0.4" />
        <stop offset="0.6" stopColor={color} stopOpacity="0.95" />
        <stop offset="1" stopColor={color} />
      </linearGradient>
      <path fill={`url(#${id})`} d={trailPath(points, gap)} />
    </>
  );
}

/** «Estela dorada»: the same shape with a dark edge. */
function EdgedTrail({ points, color, gap }: ShaftProps) {
  const d = trailPath(points, gap + 0.04);
  return (
    <>
      <path d={d} fill={DEEP} stroke={DEEP} strokeWidth="0.08" strokeLinejoin="round" />
      <path d={d} fill={color} />
    </>
  );
}

/** «Estela con hilo»: dark green with a gold thread inside; out of tactics, its colour with a light one. */
function ThreadedTrail({ points, color, gap, motif }: ShaftProps) {
  const { length, at } = lastStretch(points);
  const tip = length - gap;
  const end = tip - Math.min(0.36, tip - 0.05) + 0.16;
  const side = (s: number) => growingSide(points, s, 0.012, 0.04);
  return (
    <>
      <path d={trailPath(points, gap, 0.04, 0.11, 0.25)} fill={motif ? DEEP : color} />
      <path
        d={`M${[...side(-1), at(end, -0.04), at(end, 0.04), ...side(1).reverse()].join("L")}z`}
        fill={motif ? color : "#fff"}
        fillOpacity={motif ? 1 : 0.8}
      />
    </>
  );
}

/** «Hilo dorado»: a thread up to the circle around what it aims at. */
function Thread({ points, color }: ShaftProps) {
  const { length, at } = lastStretch(points);
  const d = `M${[...points.slice(0, -1).map((p) => p.join(" ")), at(length - 0.46)].join("L")}`;
  return (
    <g fill="none" strokeLinejoin="round">
      <path d={d} stroke={DEEP} strokeWidth="0.15" />
      <path d={d} stroke={color} strokeWidth="0.06" />
    </g>
  );
}

/** «Líneas paralelas»: a band of colour between two dark lines, with a small head. */
function Lines({ points, color, gap }: ShaftProps) {
  const { length, at } = lastStretch(points);
  const tip = length - gap - 0.07;
  const neck = tip - 0.22;
  const body = `M${[...points.slice(0, -1).map((p) => p.join(" ")), at(neck + 0.05)].join("L")}`;
  const head = `M${at(neck, -0.15)}L${at(tip)}L${at(neck, 0.15)}z`;
  return (
    <g strokeLinejoin="round">
      <path d={body} fill="none" stroke={DEEP} strokeWidth="0.2" />
      <path d={head} fill={DEEP} stroke={DEEP} strokeWidth="0.1" />
      <path d={body} fill="none" stroke={color} strokeWidth="0.1" />
      <path d={head} fill={color} />
    </g>
  );
}

const SHAFTS: Record<ArrowDesign, (props: ShaftProps) => JSX.Element> = {
  trail: Trail,
  "gold-trail": EdgedTrail,
  "threaded-trail": ThreadedTrail,
  thread: Thread,
  lines: Lines,
};

/** From the centre of a square to its edge, in the direction of the arrow. */
function toEdge(from: Point, to: Point): number {
  const [dx, dy] = [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])];
  return (0.5 * Math.hypot(dx, dy)) / Math.max(dx, dy);
}

interface MarkProps {
  at: Point;
  color: string;
  design: ArrowDesign;
}

/** The four corners of a square: the piece that suffers the tactic. */
function Corners({ at: [x, y], color, design }: MarkProps) {
  const d = [-1, 1]
    .flatMap((i) => [-1, 1].map((j) => `M${x + i * 0.44} ${y + j * 0.27}V${y + j * 0.44}H${x + i * 0.27}`))
    .join("");
  const plain = design === "trail";
  return (
    <>
      {!plain && <path className="board-corners" d={d} stroke={DEEP} strokeWidth="0.13" />}
      <path className="board-corners" d={d} stroke={color} strokeWidth={plain ? 0.075 : 0.065} />
    </>
  );
}

function Ring({ at: [x, y], color, filled }: { at: Point; color: string; filled: boolean }) {
  return (
    <circle cx={x} cy={y} r="0.45" fill={color} fillOpacity={filled ? 0.35 : 0} stroke={DEEP} strokeWidth="0.07" />
  );
}

/** From a pinned piece to the one behind it. */
function Dots({ from, to, color, design }: { from: Point; to: Point; color: string; design: ArrowDesign }) {
  const line = { className: "board-dots", x1: from[0], y1: from[1], x2: to[0], y2: to[1] };
  const plain = design === "trail";
  return (
    <>
      {!plain && <line {...line} stroke={DEEP} strokeWidth="0.19" />}
      <line {...line} stroke={color} strokeWidth={plain ? 0.13 : 0.11} />
    </>
  );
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

/** The app's arrows, under the pieces so that none is covered, in the design the player chose. */
export function BoardArrows({ arrows, fen, orientation }: LayerProps) {
  const id = useId();
  const design = useTheme("arrow") as ArrowDesign;
  if (arrows.length === 0) return null;
  const Shaft = SHAFTS[design];
  return (
    <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
      {arrows.map(({ startSquare, endSquare, color: own, motif, via }) => {
        const [from, end] = [centre(startSquare, orientation), centre(endSquare, orientation)];
        const to = via ? centre(via, orientation) : end;
        const corner = knightCorner(from, to);
        const color = colorIn(design, own, motif);
        // Up to the edge of the square it frames or of the piece it takes; else, into the square.
        const gap = motif || pieceAt(fen, endSquare) ? toEdge(corner ?? from, to) - 0.02 : 0.1;
        const key = `${startSquare}${endSquare}${motif ?? own}`;
        return (
          <g key={key}>
            {via && <Dots from={to} to={end} color={color} design={design} />}
            <Shaft
              points={corner ? [from, corner, to] : [from, to]}
              color={color}
              gap={gap}
              id={`${id}${key}`.replace(/[^\w-]/g, "")}
              motif={motif}
            />
            {design === "thread" ? (
              <>
                <Ring at={to} color={color} filled />
                {via && <Ring at={end} color={color} filled={false} />}
              </>
            ) : (
              <>
                {motif && <Corners at={to} color={color} design={design} />}
                {via && <Corners at={end} color={color} design={design} />}
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** One arrow of a tactic on its own, to choose between designs. */
export function ArrowSample({ design }: { design: ArrowDesign }) {
  const id = useId();
  const Shaft = SHAFTS[design];
  const color = colorIn(design, MOTIF_COLORS.fork, "fork");
  const to: Point = [1.75, 0.65];
  return (
    <svg viewBox="0 0 2.36 2" aria-hidden="true">
      <Shaft points={[[0.25, 1.65], to]} color={color} gap={design === "thread" ? 0.46 : 0} id={id} motif="fork" />
      {design === "thread" && <Ring at={to} color={color} filled />}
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
