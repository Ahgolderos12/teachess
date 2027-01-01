import { Link } from "react-router-dom";

import { formatDate, formatNumber, formatShortDate } from "../format";
import { comparePeriods, type Comparison, periodVerdict } from "../trends";
import type { Outcome, PlayerStats } from "../types";
import { LabelBars } from "./charts";
import { RatingChange } from "./GameCard";

const count = (games: number) => `${formatNumber(games, 0)} ${games === 1 ? "partida" : "partidas"}`;
const pct = (value: number | null) => `${formatNumber(value, 0)}\u00a0%`;

/** The last three months next to the three before them. */
export function PeriodComparison({ periods }: { periods: PlayerStats["periods"] }) {
  const { recent, previous } = periods;
  const rows = comparePeriods(periods);
  return (
    <section>
      <h2 className="progress-title">Tus últimos 3 meses</h2>
      {rows ? (
        <div className="periods">
          <p className="periods-verdict">{periodVerdict(rows)}</p>
          {!periods.adjacent && (
            <p>
              En los 3 meses anteriores casi no jugaste, así que te comparas con la última etapa en la que sí: del{" "}
              {formatDate(periods.previous_since)} al {formatDate(periods.previous_until)}.
            </p>
          )}
          <table>
            <thead>
              <tr>
                <td />
                <th scope="col">
                  {periods.adjacent ? "3 meses antes" : "Entonces"} <span className="muted">{count(previous.record.games)}</span>
                </th>
                <th scope="col">
                  Ahora <span className="muted">{count(recent.record.games)}</span>
                </th>
                <th scope="col">Cambio</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <PeriodRow key={row.label} row={row} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">
          Para comparar hacen falta al menos 10 partidas analizadas en estos 3 meses y otras 10 en 3 meses de antes.
          Tienes {recent.analysed} y {previous.analysed}.
        </p>
      )}
    </section>
  );
}

function PeriodRow({ row }: { row: Comparison }) {
  const { label, before, now, digits, unit = "", verdict } = row;
  const show = (value: number) => `${formatNumber(value, digits)}${unit}`.replace(" ", "\u00a0");
  const change = now - before;
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{show(before)}</td>
      <td>
        <strong>{show(now)}</strong>
      </td>
      <td className={`period-${verdict}`}>
        {verdict === "same" ? (
          "parecido"
        ) : (
          <>
            {change > 0 ? "+" : "−"}
            {formatNumber(Math.abs(change), digits)} <span>{verdict === "better" ? "mejor" : "peor"}</span>
          </>
        )}
      </td>
    </tr>
  );
}

const FEWEST_SESSIONS = 5;
const FEWEST_GAMES = 10; // behind each percentage
const DROP = 5; // points under the usual worth a warning
const OUTCOMES: Record<Outcome, [string, string]> = {
  win: ["V", "Victoria contra"],
  draw: ["T", "Tablas con"],
  loss: ["D", "Derrota contra"],
};

/** Games played one after another: how the results change along a session, and the latest ones. */
export function Sessions({ sessions }: { sessions: PlayerStats["sessions"] }) {
  const { latest, after_win, after_loss } = sessions;
  if (sessions.count < FEWEST_SESSIONS) return null;
  const positions = sessions.by_position.filter((p) => p.games >= FEWEST_GAMES);
  const games = positions.reduce((sum, p) => sum + p.games, 0);
  const usual = (100 * positions.reduce((sum, p) => sum + p.points, 0)) / games;
  const lowest = Math.min(...positions.map((p) => p.score_pct ?? 100));
  const streaks = after_win.games >= FEWEST_GAMES && after_loss.games >= FEWEST_GAMES;
  return (
    <section>
      <h2 className="progress-title">Tus sesiones</h2>
      <div className="progress-panels sessions">
        <section>
          <h2>Según avanza la sesión</h2>
          <p className="muted">Puntos que consigues, en los últimos 12 meses</p>
          <LabelBars
            rows={positions.map((p) => ({
              key: `${p.key} (${formatNumber(p.games, 0)})`,
              value: p.score_pct,
              hot: p.score_pct === lowest && lowest <= usual - DROP,
            }))}
            format={pct}
            max={100}
          />
          {streaks && (
            <p className="sessions-note">
              Después de ganar consigues el <strong>{pct(after_win.score_pct)}</strong> de los puntos en la siguiente;
              después de perder, el <strong>{pct(after_loss.score_pct)}</strong>.
            </p>
          )}
        </section>
        <section>
          <h2>Las últimas</h2>
          <p className="muted">
            Sueles jugar {formatNumber(sessions.avg_games)} partidas seguidas; la sesión más larga fue de{" "}
            {sessions.longest}.
          </p>
          <ol className="session-list">
            {latest.map((s) => {
              const started = new Date(s.started_at);
              return (
                <li key={s.started_at}>
                  <span>
                    <strong>{formatShortDate(s.started_at, new Date())}</strong>{" "}
                    <span className="muted small">
                      {started.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </span>
                  <span className="session-games">
                    {s.games.map((g) => {
                      const [letter, name] = OUTCOMES[g.outcome];
                      return (
                        <Link
                          key={g.game_id}
                          to={`/games/${g.game_id}`}
                          className={`form-chip form-chip-${g.outcome}`}
                          title={`${name} ${g.opponent}`}
                          aria-label={`${name} ${g.opponent}`}
                        >
                          {letter}
                        </Link>
                      );
                    })}
                  </span>
                  <span className="session-change">
                    {s.rating_change ? <RatingChange change={s.rating_change} /> : <span className="muted">—</span>}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="muted small">Una sesión acaba cuando pasa más de una hora entre dos partidas.</p>
        </section>
      </div>
    </section>
  );
}
