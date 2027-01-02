import { Link } from "react-router-dom";

import { formatDay, formatNumber, TIME_CLASS_LABELS } from "../format";
import { useSeen } from "../motion";
import type { Outcome, PlayerStats } from "../types";
import { weekSummary } from "../week";
import { RatingChange } from "./GameCard";
import { RecordBar } from "./RecordBar";

const HEIGHT = 104; // of the busiest day, in pixels
const BLOCK = 24; // of one game, at most
const NOISE = 1; // points of accuracy that say nothing
const NAMES: Record<Outcome, string> = { win: "Victoria contra", draw: "Tablas con", loss: "Derrota contra" };
const WEEKDAY = new Intl.DateTimeFormat("es", { weekday: "short" });

/** The last seven days: each game a block over its day, and what came out of them. */
export function WeekCard({ stats }: { stats: PlayerStats }) {
  const seen = useSeen();
  const { days, games, rating, accuracy, best } = weekSummary(stats.timeline, new Date());
  const most = Math.max(...days.map((d) => d.games.length));
  const count = (outcome: Outcome) => games.filter((g) => g.outcome === outcome).length;
  const record = { games: games.length, wins: count("win"), draws: count("draw"), losses: count("loss") };
  const change = accuracy?.before != null ? accuracy.now - accuracy.before : null;
  return (
    <section className="home-card week" {...seen}>
      <header>
        <h2>Tu semana</h2>
        <span className="muted">Últimos 7 días</span>
      </header>
      {games.length === 0 ? (
        <p>No has jugado ninguna partida esta semana.</p>
      ) : (
        <div className="week-body">
          <ol className="week-games">
            {days.map(({ day, games: played }, column) => (
              <li key={day}>
                <div style={{ height: HEIGHT }}>
                  {played.map((g, step) => (
                    <Link
                      key={g.game_id}
                      to={`/games/${g.game_id}`}
                      className={`form-chip-${g.outcome}`}
                      style={{ height: Math.min(BLOCK, HEIGHT / most), animationDelay: `${column * 130 + step * 70}ms` }}
                      title={`${NAMES[g.outcome]} ${g.opponent}`}
                      aria-label={`${NAMES[g.outcome]} ${g.opponent}, ${formatDay(day)}`}
                    />
                  ))}
                </div>
                <span>{WEEKDAY.format(new Date(`${day}T12:00`))}</span>
              </li>
            ))}
          </ol>
          <div className="week-facts">
            <p>
              <strong>
                {games.length} {games.length === 1 ? "partida" : "partidas"}
              </strong>
            </p>
            <RecordBar record={{ ...record, points: 0, score_pct: null }} />
            <dl>
              {rating && (
                <div>
                  <dt>ELO en {(TIME_CLASS_LABELS[rating.time_class] ?? rating.time_class).toLowerCase()}</dt>
                  <dd>{rating.change === 0 ? "igual" : <RatingChange change={rating.change} />}</dd>
                </div>
              )}
              {accuracy && (
                <div>
                  <dt>Precisión</dt>
                  <dd>
                    {formatNumber(accuracy.now)}
                    {change !== null && (
                      <span className="muted">
                        {" "}
                        {Math.abs(change) < NOISE
                          ? "como la semana anterior"
                          : `${formatNumber(Math.abs(change))} ${change > 0 ? "más" : "menos"} que la anterior`}
                      </span>
                    )}
                  </dd>
                </div>
              )}
              {best && (
                <div>
                  <dt>Tu partida más precisa</dt>
                  <dd>
                    <Link to={`/games/${best.game_id}`}>{best.opponent}</Link>{" "}
                    <span className="muted">{formatNumber(best.accuracy, 0)}</span>
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      )}
    </section>
  );
}
