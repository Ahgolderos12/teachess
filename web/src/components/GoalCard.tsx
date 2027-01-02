import { type FormEvent, useState } from "react";

import { api } from "../api";
import { formatDay, TIME_CLASS_LABELS, timeClassOf } from "../format";
import { useSeen } from "../motion";
import { useSection } from "../sections";
import type { GameRow, Goal, PlayerStats, TimeClass } from "../types";
import { goalProgress, pointsPerWin, suggestedGoal } from "../week";
import { Alert } from "./common";

const HIGHEST = 4000;
const className = (timeClass: TimeClass) => (TIME_CLASS_LABELS[timeClass] ?? timeClass).toLowerCase();

/** The rating the player wants to reach, how far it is and how to choose it. */
export function GoalCard({ user, stats, games }: { user: string; stats: PlayerStats; games: GameRow[] }) {
  const stored = useSection("goal", user);
  const [editing, setEditing] = useState(false);
  const [failed, setFailed] = useState(false);
  const seen = useSeen();
  const ratings = stats.summary.ratings;
  const main = ratings[0];
  if (!main || !stored.data) return null;
  const goal = stored.data.goal;

  const change = (saving: Promise<unknown>) => {
    setFailed(false);
    saving
      .then(() => {
        setEditing(false);
        stored.reload();
      })
      .catch(() => setFailed(true));
  };
  const choose = (timeClass: TimeClass, rating: number) => {
    const start = ratings.find((r) => r.time_class === timeClass)!.latest;
    change(api.setGoal(user, { time_class: timeClass, rating, start }));
  };
  const suggestion = suggestedGoal(main.latest);

  return (
    <section className="home-card goal" {...seen}>
      <header>
        <h2>Tu meta</h2>
        {goal && !editing && (
          <button type="button" className="button button-small button-secondary" onClick={() => setEditing(true)}>
            Cambiar
          </button>
        )}
      </header>
      {failed && <Alert kind="error">No se ha podido guardar. Prueba otra vez.</Alert>}
      {editing ? (
        <GoalForm
          stats={stats}
          goal={goal}
          onSave={choose}
          onRemove={() => change(api.deleteGoal(user))}
          onCancel={() => setEditing(false)}
        />
      ) : goal ? (
        <Progress goal={goal} stats={stats} games={games} onNext={choose} />
      ) : (
        <>
          <p>
            Ahora tienes {main.latest} en {className(main.time_class)}. ¿Vamos a por {suggestion}?
          </p>
          <div className="goal-actions">
            <button type="button" className="button" onClick={() => choose(main.time_class, suggestion)}>
              Llegar a {suggestion}
            </button>
            <button type="button" className="button button-secondary" onClick={() => setEditing(true)}>
              Elegir otra
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Progress({
  goal,
  stats,
  games,
  onNext,
}: {
  goal: Goal;
  stats: PlayerStats;
  games: GameRow[];
  onNext: (timeClass: TimeClass, rating: number) => void;
}) {
  const { now, missing, share, reached } = goalProgress(goal, stats.summary.ratings, stats.timeline);
  const perWin = pointsPerWin(games, goal.time_class, (g) => timeClassOf(g.time_control));
  const wins = perWin && Math.ceil(missing / perWin);
  const next = suggestedGoal(Math.max(now, goal.rating));
  return (
    <>
      <p className="goal-rating">
        <strong>{goal.rating}</strong> en {className(goal.time_class)}
      </p>
      <div
        className="goal-track"
        role="img"
        aria-label={`Empezaste en ${goal.start}, tienes ${now} y quieres llegar a ${goal.rating}`}
      >
        <span style={{ width: `${share * 100}%` }} />
      </div>
      <p className="goal-ends small" aria-hidden="true">
        <span>
          {goal.start} el {formatDay(goal.set_at)}
        </span>
        <span>{goal.rating}</span>
      </p>
      {reached ? (
        <>
          <p>
            <strong>¡Meta conseguida!</strong> Ahora tienes {now}.
          </p>
          <button type="button" className="button" onClick={() => onNext(goal.time_class, next)}>
            Ahora, a por {next}
          </button>
        </>
      ) : (
        <p>
          Tienes {now}: <strong>te {missing === 1 ? "falta 1 punto" : `faltan ${missing} puntos`}</strong>.
          {wins && (
            <>
              {" "}
              Ganas unos {perWin} por victoria, así que necesitas{" "}
              {wins === 1 ? "una victoria" : `unas ${wins} victorias`} más que derrotas.
            </>
          )}
        </p>
      )}
    </>
  );
}

function GoalForm({
  stats,
  goal,
  onSave,
  onRemove,
  onCancel,
}: {
  stats: PlayerStats;
  goal: Goal | null;
  onSave: (timeClass: TimeClass, rating: number) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const ratings = stats.summary.ratings;
  const latest = (timeClass: TimeClass) => ratings.find((r) => r.time_class === timeClass)?.latest ?? 0;
  const [timeClass, setTimeClass] = useState<TimeClass>(
    goal && latest(goal.time_class) ? goal.time_class : ratings[0]!.time_class,
  );
  const now = latest(timeClass);
  const [rating, setRating] = useState(String(goal && goal.rating > now ? goal.rating : suggestedGoal(now)));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave(timeClass, Number(rating));
  };
  return (
    <form className="goal-form" onSubmit={submit}>
      <label className="field">
        Ritmo
        <select
          value={timeClass}
          onChange={(e) => {
            const chosen = e.target.value as TimeClass;
            setTimeClass(chosen);
            setRating(String(suggestedGoal(latest(chosen))));
          }}
        >
          {ratings.map((r) => (
            <option key={r.time_class} value={r.time_class}>
              {TIME_CLASS_LABELS[r.time_class] ?? r.time_class} (tienes {r.latest})
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        ELO al que quieres llegar
        <input
          type="number"
          inputMode="numeric"
          required
          min={now + 1}
          max={HIGHEST}
          value={rating}
          onChange={(e) => setRating(e.target.value)}
        />
      </label>
      <div className="goal-actions">
        <button type="submit" className="button">
          Guardar
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Cancelar
        </button>
        {goal && (
          <button type="button" className="link-button" onClick={onRemove}>
            Quitar la meta
          </button>
        )}
      </div>
    </form>
  );
}
