import { useState } from "react";

import { formatDate, formatNumber, formatTimeControl, movingAverage } from "../format";
import { comparePeriods, type Comparison, periodsCaption, periodVerdict } from "../trends";
import type { PlayerStats } from "../types";
import { LineChart } from "./charts";

const CURVE_GAMES = 100;

/** Whether the player is getting better: the curve and the last three months against the ones before. */
export function Improving({ stats, compare }: { stats: PlayerStats; compare: boolean }) {
  const { periods } = stats;
  const rows = compare ? comparePeriods(periods) : null;
  return (
    <section>
      <header className="progress-section-head">
        <div>
          <h2>{compare ? "¿Estás mejorando?" : "Tu evolución"}</h2>
          {rows ? (
            <p>{periodVerdict(rows, periods)}</p>
          ) : (
            compare && (
              <p>
                Para saberlo hacen falta 10 partidas analizadas en los últimos 3 meses y otras 10 de antes. Tienes{" "}
                {periods.recent.analysed} y {periods.previous.analysed}.
              </p>
            )
          )}
        </div>
      </header>
      <div className="improving">
        <Curve stats={stats} />
        {rows && (
          <div className="progress-card periods">
            <h3>Tus últimos 3 meses</h3>
            <p className="muted small">{periodsCaption(periods)}</p>
            <table>
              <thead>
                <tr>
                  <td />
                  <th scope="col">Ahora</th>
                  <th scope="col">Antes</th>
                  <td />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <PeriodRow key={row.label} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

const VERDICTS: Record<Comparison["verdict"], string> = { better: "mejor", worse: "peor", same: "parecido" };

function PeriodRow({ row }: { row: Comparison }) {
  const show = (value: number) => `${formatNumber(value, row.digits)}${row.unit ?? ""}`.replace(" ", "\u00a0");
  return (
    <tr>
      <th scope="row">{row.label}</th>
      <td>
        <strong>{show(row.now)}</strong>
      </td>
      <td className="muted">{show(row.before)}</td>
      <td className={`period-${row.verdict}`}>{VERDICTS[row.verdict]}</td>
    </tr>
  );
}

/** Rating or accuracy, game by game. */
function Curve({ stats }: { stats: PlayerStats }) {
  const classes = stats.summary.ratings;
  const rating = classes[0]; // each time class has its own
  const rated = stats.timeline.filter((p) => p.time_class === rating?.time_class && p.rating !== null);
  const analysed = stats.timeline.filter((p) => p.accuracy !== null);
  const [chosen, setChosen] = useState<"rating" | "accuracy">("rating");
  const shown = rated.length < 2 ? "accuracy" : chosen;
  const games = (shown === "rating" ? rated : analysed).slice(-CURVE_GAMES);
  const average = movingAverage(
    analysed.map((p) => p.accuracy),
    10,
  );
  const latest = average[average.length - 1];
  return (
    <div className="progress-card curve">
      <div className="curve-head">
        <p>
          {shown === "rating" ? (
            <>
              <strong>{rating?.latest}</strong> <span className="muted">máximo {rating?.peak}</span>
            </>
          ) : (
            <>
              <strong>{formatNumber(latest)}</strong> <span className="muted">media de las 10 últimas</span>
            </>
          )}
        </p>
        <div className="pills" role="group" aria-label="Qué ver en la gráfica">
          <button type="button" aria-pressed={shown === "rating"} disabled={rated.length < 2} onClick={() => setChosen("rating")}>
            ELO
          </button>
          <button type="button" aria-pressed={shown === "accuracy"} onClick={() => setChosen("accuracy")}>
            Precisión
          </button>
        </div>
      </div>
      {shown === "rating" ? (
        <LineChart
          ariaLabel="ELO tras cada partida"
          height={270}
          format={(v) => formatNumber(v, 0)}
          points={games.map((p) => ({
            label: formatDate(p.played_at),
            value: p.rating,
            detail: formatTimeControl(p.time_control),
          }))}
        />
      ) : (
        <LineChart
          ariaLabel="Precisión de cada partida y media de las 10 últimas"
          height={270}
          points={games.map((p) => ({
            label: formatDate(p.played_at),
            value: p.accuracy,
            detail: `${p.blunders ?? 0} ${p.blunders === 1 ? "error grave" : "errores graves"}`,
          }))}
          smooth={average.slice(-CURVE_GAMES)}
        />
      )}
      {games.length > 1 && (
        <p className="curve-ends muted small">
          <span>Hace {games.length} partidas</span>
          <span>La última</span>
        </p>
      )}
    </div>
  );
}
