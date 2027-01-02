import { type MouseEvent, useMemo, useState } from "react";

import { type MaterialPeak, materialLead, materialPeaks } from "../material";
import type { GameDetail } from "../types";
import { Moves } from "./Moves";

/** Who was ahead in material after each move: above the line the player, below it the rival. */
export function MaterialBlock({ game, onSelect }: { game: GameDetail; onSelect: (ply: number) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const lead = useMemo(
    () => materialLead([game.start_fen, ...game.moves.map((m) => m.fen_after)], game.user_color),
    [game],
  );
  const { best, worst } = materialPeaks(lead);
  const plies = Math.max(1, game.moves.length);
  const top = Math.max(3, ...lead.map(Math.abs));
  const x = (ply: number) => (ply / plies) * 1000;
  const y = (points: number) => 50 - (points / top) * 46;
  // Steps: the material does not change between one capture and the next.
  const line = `M0 ${y(lead[0]!)}${lead.slice(1).map((points, i) => `H${x(i + 1).toFixed(1)}V${y(points).toFixed(1)}`).join("")}`;
  const area = `${line}V50H0z`;
  const at = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.min(plies, Math.max(1, Math.round(((event.clientX - rect.left) / rect.width) * plies)));
  };
  const pointed = hover === null ? undefined : game.moves[hover - 1];
  const peak = (label: string, { ply, points }: MaterialPeak) => {
    const move = game.moves[ply - 1];
    return (
      <>
        {label} <strong>{signed(points)}</strong>
        {move && (
          <>
            , tras{" "}
            <button type="button" className="move-link" onClick={() => onSelect(ply)}>
              <Moves text={`${move.label}${move.san}`} />
            </button>
          </>
        )}
        .{" "}
      </>
    );
  };
  return (
    <section className="depth-block">
      <h3>Material</h3>
      <div
        className="material-chart"
        onMouseMove={(e) => setHover(at(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => onSelect(at(e))}
      >
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="Ventaja de material jugada a jugada">
          <clipPath id="material-ahead">
            <rect width="1000" height="50" />
          </clipPath>
          <clipPath id="material-behind">
            <rect y="50" width="1000" height="50" />
          </clipPath>
          <path className="material-own" d={area} clipPath="url(#material-ahead)" />
          <path className="material-rival" d={area} clipPath="url(#material-behind)" />
          <path className="material-zero" d="M0 50H1000" vectorEffect="non-scaling-stroke" />
          {hover !== null && (
            <path className="win-chart-cursor" d={`M${x(hover)} 0V100`} vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        <span className="material-scale">Tú +{top}</span>
        <span className="material-scale material-scale-rival">Rival +{top}</span>
        {pointed && (
          <span className={`chart-tip ${x(hover!) > 500 ? "chart-tip-left" : ""}`} style={{ left: `${x(hover!) / 10}%` }}>
            <Moves text={`${pointed.label}${pointed.san}`} /> · {leadText(lead[hover!]!)}
          </span>
        )}
      </div>
      <p>
        {!best && !worst && "Ninguno llegó a tener ventaja de material. "}
        {best && peak("Tu mayor ventaja fue", best)}
        {worst && peak("Tu mayor desventaja fue", worst)}
        <span className="muted">Los cambios a medias no cuentan.</span>
      </p>
    </section>
  );
}

function signed(points: number): string {
  return points > 0 ? `+${points}` : `−${Math.abs(points)}`;
}

function leadText(points: number): string {
  if (points === 0) return "material igualado";
  return points > 0 ? `tú +${points}` : `rival +${-points}`;
}
