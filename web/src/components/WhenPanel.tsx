import { useState } from "react";

import { TIME_CLASS_LABELS } from "../format";
import { useSeen } from "../motion";
import type { PlayerStats } from "../types";
import { whenViews } from "../when";

/** When the player does better: one question at a time, with its answer in words. */
export function WhenPanel({ form, speed }: { form: PlayerStats["form"]; speed?: string }) {
  const [chosen, setChosen] = useState("hour");
  const seen = useSeen();
  const views = whenViews(form);
  const view = views.find((v) => v.key === chosen) ?? views[0];
  if (!view) return null;
  const games = speed ? (TIME_CLASS_LABELS[speed] ?? "partidas").toLowerCase() : "partidas";
  return (
    <section>
      <header className="progress-section-head">
        <div>
          <h2>Cuándo rindes mejor</h2>
          <p>
            Puntos que consigues en tus últimas {form.games} {games}.
          </p>
        </div>
      </header>
      <div className="progress-card when" {...seen}>
        <div>
          <div className="pills" role="group" aria-label="Comparar según">
            {views.map(({ key, label }) => (
              <button key={key} type="button" aria-pressed={key === view.key} onClick={() => setChosen(key)}>
                {label}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            <p className="when-verdict">{view.verdict}</p>
            <p className="muted">{view.advice}</p>
          </div>
        </div>
        <ul>
          {view.rows.map((row) => (
            <li key={row.name}>
              <span>
                {row.name}
                <small>
                  {row.games} {row.games === 1 ? "partida" : "partidas"}
                </small>
              </span>
              <span className="rate-track">
                <span
                  className={row.worst ? "rate-worst" : row.enough ? undefined : "rate-few"}
                  style={{ width: `${row.score ?? 0}%` }}
                />
              </span>
              <strong>{row.score}&nbsp;%</strong>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
