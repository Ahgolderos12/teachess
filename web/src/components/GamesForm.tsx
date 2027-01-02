import { useState } from "react";
import { Link } from "react-router-dom";

import { formatNumber, formatWhen } from "../format";
import { formHeadline } from "../gamesList";
import type { GameRow } from "../types";

const SHOWN = 20;
const MIN_BARS = 5;
const RESULTS = { win: "Victoria", loss: "Derrota", draw: "Tablas", unknown: "Partida" };
const LETTERS = { win: "V", loss: "D", draw: "T", unknown: "" };

/** How the latest games went, on top of the list. */
export function GamesForm({ games, average }: { games: GameRow[]; average: number | null }) {
  const newest = [...games]
    .filter((g) => g.user_result !== "unknown")
    .sort((a, b) => b.sort_date.localeCompare(a.sort_date) || b.id - a.id);
  const rated = newest.filter((g) => g.summary?.accuracy != null).slice(0, SHOWN).reverse();
  const chart = average !== null && rated.length >= MIN_BARS;
  if (!chart) return null;
  return (
    <div className="games-form">
      <FormChart games={rated} average={average} headline={formHeadline(newest)} />
    </div>
  );
}

/** One bar per game, up or down from the player's average accuracy. */
function FormChart({ games, average, headline }: { games: GameRow[]; average: number; headline: string }) {
  const [pointed, setPointed] = useState<GameRow | null>(null);
  const gap = (g: GameRow) => (g.summary?.accuracy ?? average) - average;
  const top = Math.max(5, ...games.map((g) => Math.abs(gap(g))));
  return (
    <section className="form-chart" aria-label="Tus últimas partidas">
      <h2>{headline}</h2>
      <div className="form-bars" onPointerLeave={() => setPointed(null)}>
        <span className="form-average" aria-hidden="true" />
        {games.map((g) => {
          const height = (Math.abs(gap(g)) / top) * 50;
          return (
            <Link
              key={g.id}
              to={`/games/${g.id}`}
              className={pointed === g ? "form-game form-game-pointed" : "form-game"}
              aria-label={describe(g)}
              onPointerEnter={() => setPointed(g)}
              onFocus={() => setPointed(g)}
              onBlur={() => setPointed(null)}
            >
              <span className="form-plot">
                <span
                  className={`form-bar seg-${g.user_result} ${gap(g) < 0 ? "form-bar-down" : ""}`}
                  style={{ height: `${height}%` }}
                />
              </span>
              <span className="form-letter">{LETTERS[g.user_result]}</span>
            </Link>
          );
        })}
      </div>
      <p className="form-caption">
        {pointed ? (
          <strong>{describe(pointed)}</strong>
        ) : (
          <>
            <span className="duel-average-key" aria-hidden="true" /> Tu precisión media es{" "}
            {formatNumber(average, 0)}. Hacia arriba, partidas en las que jugaste mejor.
          </>
        )}
      </p>
    </section>
  );
}

function describe(g: GameRow): string {
  const verb = g.user_result === "draw" ? "con" : "contra";
  return `${RESULTS[g.user_result]} ${verb} ${g.opponent}, ${formatNumber(g.summary?.accuracy, 0)} de precisión, ${g.played_at ? formatWhen(g.played_at, new Date()).toLowerCase() : "sin fecha"}`;
}
