import type { ReactNode } from "react";

import { formatNumber } from "../format";
import { type Change, recentChange } from "../progress";
import type { PlayerStats } from "../types";

export interface Figure {
  label: string;
  value: string;
  note: ReactNode;
  change?: Change & {
    // Smaller differences than `noise` say nothing.
    noise: number;
    lessIsBetter?: boolean;
  };
}

/** How well the player plays lately: accuracy and serious errors. */
export function playFigures(stats: PlayerStats): Figure[] {
  const recent = recentChange(stats.timeline);
  const window = recent && `últimas ${recent.games} partidas`;
  return [
    {
      label: "Precisión",
      value: formatNumber(recent ? recent.accuracy.now : stats.summary.accuracy),
      note: window ?? "de media",
      change: recent ? { ...recent.accuracy, noise: 1 } : undefined,
    },
    {
      label: "Errores graves por partida",
      value: formatNumber(recent ? recent.errors.now : stats.errors.per_game.blunder),
      note: window ?? "de media",
      change: recent ? { ...recent.errors, noise: 0.2, lessIsBetter: true } : undefined,
    },
  ];
}

export function FigureList({ figures }: { figures: Figure[] }) {
  return (
    <dl className="figures">
      {figures.map(({ label, value, note, change }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="figure-value">{value}</dd>
          <dd className="figure-note">
            {note}
            {change && <Difference {...change} />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Against the same number of games just before. The arrow says up or down; the colour, better or worse. */
function Difference({ now, before, noise, lessIsBetter = false }: NonNullable<Figure["change"]>) {
  const change = now - before;
  if (Math.abs(change) < noise) return <span className="figure-change">parecido a las anteriores</span>;
  const up = change > 0;
  return (
    <span className={`figure-change ${up !== lessIsBetter ? "rating-up" : "rating-down"}`}>
      <svg viewBox="0 0 10 8" width="10" height="8" aria-hidden="true">
        <path d={up ? "M5 0 10 8H0Z" : "M0 0H10L5 8Z"} fill="currentColor" />
      </svg>{" "}
      {formatNumber(Math.abs(change))} {up ? "más" : "menos"} que en las anteriores
    </span>
  );
}
