import { useState } from "react";
import { Link } from "react-router-dom";

import { formatDay, formatNumber, PLATFORM_LABELS, TIME_CLASS_LABELS } from "../format";
import { monthChange, ratingCurve, type RatingPoint } from "../profile";
import type { GameRow, PlayerStats, TimeClass } from "../types";

const FORM_GAMES = 10;
const RATINGS = 3;
const OUTCOMES = { win: ["V", "Victoria"], draw: ["T", "Tablas"], loss: ["D", "Derrota"] } as const;

const className = (timeClass: TimeClass) => TIME_CLASS_LABELS[timeClass] ?? timeClass;

/** Who the player is: name, latest results and the rating of each time class with its curve. */
export function ProfileBand({ user, stats, games }: { user: string; stats: PlayerStats | null; games: GameRow[] }) {
  const [chosen, setChosen] = useState<TimeClass | null>(null);
  const platforms = [...new Set(games.map((g) => g.platform))].filter((p) => p !== "pgn");
  const facts = [
    ...platforms.map((p) => PLATFORM_LABELS[p]),
    stats && `${formatNumber(stats.games_total)} ${stats.games_total === 1 ? "partida" : "partidas"}`,
    stats?.options.first_date && `desde el ${formatDay(stats.options.first_date)} de ${stats.options.first_date.slice(0, 4)}`,
  ].filter(Boolean);
  const form = stats?.timeline.slice(-FORM_GAMES) ?? [];
  const ratings = stats?.summary.ratings.slice(0, RATINGS) ?? [];
  const shown = ratings.find((r) => r.time_class === chosen) ?? ratings[0];
  const curve = stats && shown ? ratingCurve(stats.timeline, shown.time_class) : [];

  return (
    <section className="profile">
      <div className="profile-who">
        <span className="profile-avatar" aria-hidden="true">
          {user[0]?.toUpperCase()}
        </span>
        <div>
          <h1>{user}</h1>
          <p>{facts.join(" · ")}</p>
        </div>
        {form.length > 0 && (
          <div className="profile-form">
            <p>Últimas {form.length > 1 ? form.length : ""} partidas</p>
            <ol>
              {form.map((g) => {
                const [letter, name] = OUTCOMES[g.outcome];
                return (
                  <li key={g.game_id}>
                    <Link
                      to={`/games/${g.game_id}`}
                      className={`form-chip form-chip-${g.outcome}`}
                      title={`${name} ${g.outcome === "draw" ? "con" : "contra"} ${g.opponent}`}
                      aria-label={`${name} ${g.outcome === "draw" ? "con" : "contra"} ${g.opponent}`}
                    >
                      {letter}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
      {shown && (
        <div className="profile-rating">
          <div className="profile-classes" role="group" aria-label="ELO de cada ritmo">
            {ratings.map((r) => (
              <button
                key={r.time_class}
                type="button"
                aria-pressed={r === shown}
                onClick={() => setChosen(r.time_class)}
              >
                <span>{className(r.time_class)}</span>
                <strong>{r.latest}</strong>
                <span className="profile-class-note">
                  <MonthChange change={monthChange(ratingCurve(stats!.timeline, r.time_class), new Date())} />
                  <span>máximo {r.peak}</span>
                </span>
              </button>
            ))}
          </div>
          {curve.length > 1 ? (
            <RatingChart key={shown.time_class} curve={curve} name={className(shown.time_class)} />
          ) : (
            <p className="profile-no-curve">Cuando juegues más días verás aquí cómo cambia tu ELO.</p>
          )}
        </div>
      )}
    </section>
  );
}

function MonthChange({ change }: { change: number | null }) {
  if (!change) return null;
  const up = change > 0;
  return (
    <span className={up ? "month-up" : "month-down"}>
      <svg viewBox="0 0 10 8" width="10" height="8" aria-hidden="true">
        <path d={up ? "M5 0 10 8H0Z" : "M0 0H10L5 8Z"} fill="currentColor" />
      </svg>{" "}
      {Math.abs(change)} <span className="sr-only">{up ? "más" : "menos"}</span> en 30 días
    </span>
  );
}

const fullDay = (day: string) => `${formatDay(day)} de ${day.slice(0, 4)}`;

/** The rating day by day. Pointing at it reads the closest day. */
function RatingChart({ curve, name }: { curve: RatingPoint[]; name: string }) {
  const [pointed, setPointed] = useState<RatingPoint | null>(null);
  const ratings = curve.map((p) => p.rating);
  const low = Math.min(...ratings);
  const high = Math.max(...ratings);
  const margin = Math.max(5, (high - low) * 0.12);
  const y = (rating: number) => ((high + margin - rating) / (high - low + 2 * margin)) * 100;
  const line = `M${curve.map((p) => `${(p.at * 100).toFixed(2)} ${y(p.rating).toFixed(2)}`).join("L")}`;
  const first = curve[0]!;
  const last = curve.at(-1)!;
  const marked = pointed ?? last;
  return (
    <figure className="rating-chart">
      <div
        className="rating-plot"
        role="img"
        aria-label={`ELO en ${name.toLowerCase()}: ${first.rating} el ${fullDay(first.day)} y ${last.rating} el ${fullDay(last.day)}. Mínimo ${low}, máximo ${high}.`}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const at = (event.clientX - box.left) / box.width;
          setPointed(curve.reduce((a, b) => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a)));
        }}
        onPointerLeave={() => setPointed(null)}
      >
        {(high === low ? [high] : [high, low]).map((rating) => (
          <span key={rating} className="rating-level" style={{ top: `${y(rating)}%` }}>
            <span>{rating}</span>
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="rating-area" d={`${line}L100 100L0 100z`} />
          <path className="rating-line" d={line} vectorEffect="non-scaling-stroke" />
        </svg>
        {pointed && <span className="rating-cursor" style={{ left: `${pointed.at * 100}%` }} />}
        <span className="rating-dot" style={{ left: `${marked.at * 100}%`, top: `${y(marked.rating)}%` }} />
      </div>
      <figcaption>
        {pointed ? (
          <strong>
            {pointed.rating} el {fullDay(pointed.day)}
          </strong>
        ) : (
          <>
            <span>{fullDay(first.day)}</span>
            <span>{fullDay(last.day)}</span>
          </>
        )}
      </figcaption>
    </figure>
  );
}
