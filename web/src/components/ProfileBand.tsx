import { type ReactNode, useState } from "react";

import { formatDay, formatNumber, formatWhen, PLATFORM_LABELS, TIME_CLASS_LABELS } from "../format";
import { estimateCurve, FORM_GAMES, formChange, ratingCurve, type RatingPoint, recentForm } from "../profile";
import { useSection } from "../sections";
import type { GameRow, PlayerStats, TimeClass } from "../types";
import { FormStrip } from "./FormStrip";
import { SpeedIcon } from "./GameFacts";
import { RatingGauge } from "./RatingGauge";

type Rating = PlayerStats["summary"]["ratings"][number];

const className = (timeClass: TimeClass) => TIME_CLASS_LABELS[timeClass] ?? timeClass;

interface Props {
  user: string;
  stats: PlayerStats | null;
  games: GameRow[];
  ratings: Rating[]; // those to choose from
  shown: Rating | undefined;
  onChoose: (timeClass: TimeClass) => void;
}

/** Who the player is and how they are doing in one time class: everything from its latest games. */
export function ProfileBand({ user, stats, games, ratings, shown, onChoose }: Props) {
  const platforms = [...new Set(games.map((g) => g.platform))].filter((p) => p !== "pgn");
  const facts = [
    ...platforms.map((p) => PLATFORM_LABELS[p]),
    stats && `${formatNumber(stats.games_total)} ${stats.games_total === 1 ? "partida" : "partidas"}`,
    stats?.options.first_date && `desde el ${formatDay(stats.options.first_date)} de ${stats.options.first_date.slice(0, 4)}`,
  ].filter(Boolean);

  return (
    <section className="profile">
      <div className="profile-who">
        <Avatar user={user} />
        <div>
          <h1>{user}</h1>
          <p>{facts.join(" · ")}</p>
        </div>
        {ratings.length > 0 && (
          <div className="profile-classes" role="group" aria-label="ELO de cada ritmo">
            {ratings.map((r) => (
              <button key={r.time_class} type="button" aria-pressed={r === shown} onClick={() => onChoose(r.time_class)}>
                <SpeedIcon speed={r.time_class} /> <strong>{r.latest}</strong>
              </button>
            ))}
          </div>
        )}
      </div>
      {stats && shown && <Performance key={shown.time_class} stats={stats} rating={shown} />}
    </section>
  );
}

/** The player's picture on Chess.com; nothing if they have none. */
function Avatar({ user }: { user: string }) {
  const url = useSection("avatar", user).data?.url;
  const [broken, setBroken] = useState<string | null>(null);
  if (!url || url === broken) return null;
  return <img className="profile-avatar" src={url} alt="" onError={() => setBroken(url)} />;
}

function Performance({ stats, rating }: { stats: PlayerStats; rating: Rating }) {
  const [line, setLine] = useState<"estimate" | "rating">("rating");
  const form = recentForm(stats.timeline, rating.time_class);
  const curves = {
    estimate: estimateCurve(stats.timeline, rating.time_class),
    rating: ratingCurve(stats.timeline, rating.time_class),
  };
  const both = curves.estimate.length > 1 && curves.rating.length > 1;
  const shown = both ? line : curves.rating.length > 1 ? "rating" : "estimate";
  const curve = curves[shown];
  const name = className(rating.time_class).toLowerCase();
  return (
    <>
      <div className="performance">
        <RatingGauge estimate={form.estimate} rating={rating.latest} />
        <dl className="performance-figures">
          <Figure label="Partidas ganadas" value={`${Math.round((100 * form.wins) / form.games.length)} %`}>
            {/* Keyed so that it draws itself again for each time class. */}
            <span key={rating.time_class} className="result-bar" aria-hidden="true">
              {(["win", "draw", "loss"] as const).map((outcome) => {
                const count = { win: form.wins, draw: form.draws, loss: form.losses }[outcome];
                return count > 0 && <span key={outcome} className={`form-chip-${outcome}`} style={{ flexGrow: count }} />;
              })}
            </span>
          </Figure>
          <Figure label="Precisión" value={formatNumber(form.accuracy)} />
          <Figure label={`Tu ELO en ${name}`} value={String(rating.latest)}>
            <FormChange change={formChange(stats.timeline, rating.time_class)} />
            <span>máximo {rating.peak}</span>
          </Figure>
        </dl>
        <div className="performance-curve">
          {both && (
            <div className="curve-choice" role="group" aria-label="Qué enseña la gráfica">
              <button type="button" aria-pressed={shown === "rating"} onClick={() => setLine("rating")}>
                Tu ELO
              </button>
              <button type="button" aria-pressed={shown === "estimate"} onClick={() => setLine("estimate")}>
                ELO estimado
              </button>
            </div>
          )}
          {curve.length > 1 ? (
            <RatingChart key={shown} curve={curve} name={`${shown === "estimate" ? "ELO estimado" : "ELO"} en ${name}`} />
          ) : (
            <p className="profile-no-curve">Cuando juegues más partidas verás aquí cómo cambia tu ELO.</p>
          )}
        </div>
      </div>
      <FormStrip form={form} />
      <p className="performance-note">
        El ELO estimado es lo que valieron tus jugadas en esas partidas, según Stockfish. La marca blanca es tu ELO de
        verdad.
      </p>
    </>
  );
}

function Figure({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <strong>{value}</strong>
        {children}
      </dd>
    </div>
  );
}

function FormChange({ change }: { change: number | null }) {
  if (!change) return null;
  const up = change > 0;
  return (
    <span className={up ? "month-up" : "month-down"}>
      <svg viewBox="0 0 10 8" width="10" height="8" aria-hidden="true">
        <path d={up ? "M5 0 10 8H0Z" : "M0 0H10L5 8Z"} fill="currentColor" />
      </svg>{" "}
      {Math.abs(change)} <span className="sr-only">{up ? "más" : "menos"}</span> en {FORM_GAMES} partidas
    </span>
  );
}

const AFTER = { win: "tras ganar a", draw: "tras las tablas con", loss: "tras perder contra" } as const;

/** The rating game by game. Pointing at it reads the closest game. */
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
        aria-label={`${name}: de ${first.rating} a ${last.rating} en tus últimas ${curve.length} partidas. Mínimo ${low}, máximo ${high}.`}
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
            {pointed.rating} {AFTER[pointed.game.outcome]} {pointed.game.opponent}
            {pointed.game.played_at && `, ${formatWhen(pointed.game.played_at, new Date()).toLowerCase()}`}
          </strong>
        ) : (
          <>
            <span>Hace {curve.length} partidas</span>
            <span>La última</span>
          </>
        )}
      </figcaption>
    </figure>
  );
}
