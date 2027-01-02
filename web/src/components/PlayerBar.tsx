import { formatClock } from "../clock";
import { colorToMove } from "../format";
import { material } from "../material";
import type { Color, GameDetail } from "../types";
import { PieceIcon } from "./Board";
import { RatingChange } from "./GameCard";

/** A player next to the board: rating, material and clock in the position shown. */
export function PlayerBar({
  game,
  color,
  fen,
  clocks,
}: {
  game: GameDetail;
  color: Color;
  fen: string;
  clocks: Record<Color, number | null> | null;
}) {
  const isUser = color === game.user_color;
  const elo = isUser ? game.user_elo : game.opponent_elo;
  const clock = clocks?.[color] ?? null;
  const { points, captured } = material(fen);
  const rival: Color = color === "white" ? "black" : "white";
  const ahead = points[color] - points[rival];
  return (
    <div className="player-bar">
      <span className="player-name">
        <strong>{color === "white" ? game.white : game.black}</strong>
        {elo !== null && <span className="muted"> {elo}</span>}
      </span>
      {isUser && <RatingChange change={game.rating_change} />}
      <span className="player-material" title="Piezas capturadas y ventaja de material">
        <span className="player-captured" aria-hidden="true">
          {captured[color].map((piece, i) => (
            <PieceIcon key={i} code={`${rival[0]}${piece.toUpperCase()}`} />
          ))}
        </span>
        {ahead > 0 && <strong>+{ahead}</strong>}
      </span>
      {clock !== null && (
        <span className={colorToMove(fen) === color ? "clock clock-running" : "clock"} title="Tiempo restante">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.2a5.8 5.8 0 1 0 .01 0zM8 4.8V8l2.2 1.5" />
          </svg>
          {formatClock(clock)}
        </span>
      )}
    </div>
  );
}
