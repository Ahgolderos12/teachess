import { useState } from "react";

import { formatDay, formatNumber } from "../format";
import { activity, type ActivityDay, activityLevel } from "../profile";
import type { PlayerStats } from "../types";

const WEEKS = 20;
const MIN_GAMES = 10; // fewer say nothing about a time of the day
const LEVELS = [0, 1, 2, 3, 4];

const count = (games: number) => `${games || "Ninguna"} ${games > 1 ? "partidas" : "partida"}`;

/** The games of the latest months, one square per day: darker, more games. */
export function ActivityMap({ stats }: { stats: PlayerStats }) {
  const [pointed, setPointed] = useState<ActivityDay | null>(null);
  const weeks = activity(stats.timeline, new Date(), WEEKS);
  const days = weeks.flat();
  const most = Math.max(...days.map((d) => d.games));
  const month = days.slice(-30);
  const played = month.filter((d) => d.games > 0).length;
  const total = month.reduce((sum, d) => sum + d.games, 0);
  const times = stats.results.by_time_of_day.filter((t) => t.games >= MIN_GAMES);
  const best = times.length > 1 ? times.reduce((a, b) => ((b.score_pct ?? 0) > (a.score_pct ?? 0) ? b : a)) : null;
  return (
    <section className="home-card">
      <h2>Cuándo juegas</h2>
      <p>
        {total > 0
          ? `${count(total)} en ${played} ${played === 1 ? "día" : "días"} durante el último mes.`
          : "No has jugado en el último mes."}
      </p>
      <div className="activity" aria-hidden="true" onPointerLeave={() => setPointed(null)}>
        {weeks.map((week) => (
          <div key={week[0]!.day}>
            {week.map((d) => (
              <span
                key={d.day}
                className={`activity-${activityLevel(d.games, most)}`}
                onPointerEnter={() => setPointed(d)}
              />
            ))}
          </div>
        ))}
      </div>
      <p className="activity-foot small">
        <span>{pointed ? <strong>{count(pointed.games)} el {formatDay(pointed.day)}</strong> : "Cada cuadro es un día"}</span>
        <span className="activity-key" aria-hidden="true">
          menos
          {LEVELS.map((level) => (
            <span key={level} className={`activity-${level}`} />
          ))}
          más
        </span>
      </p>
      {best && (
        <p className="activity-best">
          Te va mejor por la <strong>{best.key}</strong>: consigues el {formatNumber(best.score_pct, 0)}&nbsp;% de los
          puntos.
        </p>
      )}
    </section>
  );
}
