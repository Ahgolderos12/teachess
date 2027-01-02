import { badgePosition } from "../badges";
import type { Badge, Color } from "../types";
import { MiniBoard } from "./MiniBoard";
import { MoveBadge } from "./MoveBadge";

const SIZE = 10; // % of the board: smaller than a square, so the piece under it can be told

/** A small board after a move, with the verdict on that move pinned to its square. */
export function BadgedBoard({
  fen,
  orientation,
  move,
  badge,
}: {
  fen: string;
  orientation: Color;
  move?: string; // UCI
  badge?: Badge;
}) {
  const corner = move && badge ? badgePosition(move.slice(2, 4), orientation, SIZE, true) : null;
  return (
    <div className="badged-board">
      <MiniBoard fen={fen} orientation={orientation} lastMove={move} />
      {corner && badge && (
        <span style={{ left: `${corner.left}%`, top: `${corner.top}%`, width: `${SIZE}%` }}>
          <MoveBadge badge={badge} />
        </span>
      )}
    </div>
  );
}
