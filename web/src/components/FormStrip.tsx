import { Link } from "react-router-dom";

import type { Form } from "../profile";
import type { Outcome } from "../types";

const NAMES: Record<Outcome, string> = { win: "Victoria contra", draw: "Tablas con", loss: "Derrota contra" };

/** The latest games, one square each, with the longest run of wins on fire. */
export function FormStrip({ form }: { form: Form }) {
  const { games, wins, draws, losses, streak } = form;
  const counts = [
    ["win", wins, wins === 1 ? "ganada" : "ganadas"],
    ["draw", draws, "en tablas"],
    ["loss", losses, losses === 1 ? "perdida" : "perdidas"],
  ] as const;
  const run = streak ? streak[1] - streak[0] + 1 : 0;
  return (
    <div className="form-strip">
      <header>
        <h2>{games.length === 1 ? "Tu última partida" : `Tus últimas ${games.length} partidas`}</h2>
        <ul>
          {counts
            .filter(([, count]) => count > 0)
            .map(([outcome, count, label]) => (
              <li key={outcome}>
                <span className={`form-key form-chip-${outcome}`} aria-hidden="true" /> <strong>{count}</strong> {label}
              </li>
            ))}
          {run > 0 && (
            <li>
              <Flame /> <strong>{run}</strong> seguidas
            </li>
          )}
        </ul>
      </header>
      <ol>
        {games.map((g, i) => {
          const name = `${NAMES[g.outcome]} ${g.opponent}`;
          return (
            <li key={g.game_id}>
              <Link
                to={`/games/${g.game_id}`}
                className={`form-chip-${g.outcome}`}
                title={name}
                aria-label={i === games.length - 1 ? `${name}, la última` : name}
              >
                {streak && i >= streak[0] && i <= streak[1] && <Flame />}
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const Flame = () => (
  <svg className="flame" viewBox="0 0 20 24" aria-hidden="true">
    <path d="M10.6 1c.7 4.2 6.9 7 6.9 13.4A7.5 7.5 0 0 1 10 22.5a7.5 7.5 0 0 1-7.5-8.1c0-3 1.5-5 3.2-6.8.2 1.9.9 3 2 3.6C7.4 7.4 8.3 3.6 10.6 1z" />
    <path className="flame-heart" d="M10.2 12.2c.4 2 3.2 3 3.2 5.9a3.4 3.4 0 0 1-6.8 0c0-2.4 2.2-3.4 3.6-5.9z" />
  </svg>
);
