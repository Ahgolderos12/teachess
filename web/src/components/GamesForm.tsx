import { useState } from "react";
import { Link } from "react-router-dom";

import { formatDate, formatNumber } from "../format";
import { formHeadline, gameToReview } from "../gamesList";
import type { GameRow } from "../types";
import { BadgedBoard } from "./BadgedBoard";
import { MomentReason } from "./MomentReason";
import { Moves } from "./Moves";

const SHOWN = 20;
const MIN_BARS = 5;
const RESULTS = { win: "Victoria", loss: "Derrota", draw: "Tablas", unknown: "Partida" };
const LETTERS = { win: "V", loss: "D", draw: "T", unknown: "" };

/** The game to look at again and how the latest ones went, on top of the list. */
export function GamesForm({ games, average }: { games: GameRow[]; average: number | null }) {
  const newest = [...games]
    .filter((g) => g.user_result !== "unknown")
    .sort((a, b) => b.sort_date.localeCompare(a.sort_date) || b.id - a.id);
  const last = newest[0];
  if (!last) return null;
  const review = gameToReview(newest);
  const rated = newest.filter((g) => g.summary?.accuracy != null).slice(0, SHOWN).reverse();
  const chart = average !== null && rated.length >= MIN_BARS;
  return (
    <div className={chart ? "games-form" : "games-form games-form-single"}>
      <Featured game={review ?? last} review={review !== null} />
      {chart && <FormChart games={rated} average={average} headline={formHeadline(newest)} />}
    </div>
  );
}

export function Featured({ game, review }: { game: GameRow; review: boolean }) {
  const { moment } = game;
  const link = moment ? `/games/${game.id}?ply=${moment.ply}` : `/games/${game.id}`;
  return (
    <Link to={link} className="featured-game">
      <BadgedBoard
        fen={moment?.fen ?? game.final_fen}
        orientation={game.user_color}
        move={moment?.uci}
        badge={moment?.badge}
      />
      <span className="featured-game-text">
        <span className="story-label">{review ? "Para repasar" : "Tu última partida"}</span>
        <strong>
          {review && game.slipped ? "Se te escapó" : RESULTS[game.user_result]}{" "}
          {game.user_result === "draw" && !(review && game.slipped) ? "con" : "contra"} {game.opponent}
        </strong>
        {moment ? (
          <span className="featured-game-why">
            Con <Moves text={moment.move} />
            {moment.by_user ? "" : " de tu rival"} pasaste del {moment.win_before} al{" "}
            {moment.win_after}&nbsp;% de probabilidad de ganar. <MomentReason moment={moment} brief />
          </span>
        ) : (
          <span>{game.summary ? "Nadie cometió un error decisivo." : "Todavía sin analizar."}</span>
        )}
        <span className="story-go">{moment ? "Ver ese momento" : "Ver la partida"}</span>
      </span>
    </Link>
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
  return `${RESULTS[g.user_result]} ${verb} ${g.opponent}, ${formatNumber(g.summary?.accuracy, 0)} de precisión, ${formatDate(g.played_at)}`;
}
