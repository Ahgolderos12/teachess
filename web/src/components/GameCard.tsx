import { Link, useLocation } from "react-router-dom";

import { BADGE_ORDER, BADGES } from "../badges";
import { formatDate, formatNumber, formatTimeControl, openingName, TERMINATION_LABELS } from "../format";
import type { GameMoment, GameRow, UserResult } from "../types";
import { BadgedBoard } from "./BadgedBoard";
import { MoveBadge } from "./MoveBadge";
import { MomentReason } from "./MomentReason";
import { Moves } from "./Moves";

const RESULTS: Record<UserResult, string> = {
  win: "Victoria",
  loss: "Derrota",
  draw: "Tablas",
  unknown: "Sin acabar",
};

/** A game of the list: the position that decided it, why, and how well each side played. */
export function GameCard({ game }: { game: GameRow }) {
  const { search } = useLocation(); // so the game page can come back to this same list
  const { moment, summary } = game;
  const state = { list: search };
  const badges = BADGE_ORDER.filter((badge) => game.badges[badge]);
  return (
    <article className="game-card">
      <BadgedBoard
        fen={moment?.fen ?? game.final_fen}
        orientation={game.user_color}
        move={moment?.uci}
        badge={moment?.badge}
      />
      <div className="game-card-head">
        <h3>
          <span className={`outcome outcome-${game.user_result}`}>{RESULTS[game.user_result]}</span>
          <Link to={`/games/${game.id}`} state={state}>
            {game.opponent}
          </Link>
        </h3>
        <p className="game-card-facts muted">
          <span>{openingName(game.opening)}</span>
          <span>{game.user_color === "white" ? "Blancas" : "Negras"}</span>
          <span>{formatTimeControl(game.time_control)}</span>
          {game.rated === false && (
            <span title={game.counted ? "No cambió tu ELO" : "No cambió tu ELO ni cuenta en tus estadísticas"}>No evaluada</span>
          )}
          <span>{formatDate(game.played_at)}</span>
        </p>
      </div>
      <div className="game-card-moment">
        <Moment game={game} />
      </div>
      {game.win_curve.length > 1 && <WinCurve values={game.win_curve} moment={moment} />}
      <dl className="game-card-figures">
        <div>
          <dt>Precisión</dt>
          <dd>
            <strong className="duel-own">{whole(summary?.accuracy)}</strong>
            <span className="duel-rival">{whole(summary?.opponent_accuracy)}</span>
          </dd>
        </div>
        <div>
          <dt>Tu ELO</dt>
          <dd>
            <strong>{whole(game.user_elo)}</strong>
            <RatingChange change={game.rating_change} />
          </dd>
          <dd className="muted small">rival {whole(game.opponent_elo)}</dd>
        </div>
      </dl>
      {badges.length > 0 && (
        <ul className="game-card-badges" aria-label="Tus jugadas destacadas">
          {badges.map((badge) => (
            <li key={badge} title={BADGES[badge].label}>
              <MoveBadge badge={badge} size={22} /> {game.badges[badge]}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function Moment({ game }: { game: GameRow }) {
  const { moment } = game;
  const how = `${game.termination === "other" ? "" : `por ${TERMINATION_LABELS[game.termination] ?? game.termination} `}en la jugada ${game.full_moves}`;
  if (!game.summary) return <p className="muted">Sin analizar. Acabó {how}.</p>;
  if (!moment) {
    return (
      <p>
        <strong>Sin un error decisivo.</strong> Acabó {how}.
      </p>
    );
  }
  const decided = game.user_result === "win" || game.user_result === "loss";
  return (
    <p>
      <strong>
        {decided ? "Se decidió en" : "El mayor vuelco,"} <Moves text={moment.move} />
        {!moment.by_user && " de tu rival"}.
      </strong>{" "}
      <MomentReason moment={moment} />
    </p>
  );
}

/** The player's win probability along the game, with a dot on the move that decided it. */
function WinCurve({ values, moment }: { values: number[]; moment: GameMoment | null }) {
  const x = (index: number) => (index / (values.length - 1)) * 100;
  const line = `M${values.map((v, i) => `${x(i).toFixed(1)} ${(100 - v).toFixed(1)}`).join("L")}`;
  const win = moment && values[moment.ply - 1];
  return (
    <div className="game-card-curve" role="img" aria-label="Tu probabilidad de ganar durante la partida">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="win-chart-area" d={`${line}L100 100L0 100z`} />
        <path className="win-chart-mid" d="M0 50H100" vectorEffect="non-scaling-stroke" />
        <path className="win-chart-line" d={line} vectorEffect="non-scaling-stroke" />
      </svg>
      {moment && win != null && (
        <span
          style={{ left: `${x(moment.ply - 1)}%`, top: `${100 - win}%`, background: BADGES[moment.badge].color }}
        />
      )}
    </div>
  );
}

const whole = (value?: number | null) => (value == null ? "—" : formatNumber(value, 0));

/** Rating points the game gave (green triangle up) or cost (red one down). */
export function RatingChange({ change }: { change?: number | null }) {
  if (change == null) return null;
  if (change === 0) {
    return (
      <span className="rating-change muted" title="Tu ELO no cambió con esta partida">
        =
      </span>
    );
  }
  const won = change > 0;
  const points = Math.abs(change);
  const text = `${won ? "Ganaste" : "Perdiste"} ${points} ${points === 1 ? "punto" : "puntos"} de ELO`;
  return (
    <span className={`rating-change ${won ? "rating-up" : "rating-down"}`} title={text}>
      <svg viewBox="0 0 10 8" width="10" height="8" aria-hidden="true">
        <path d={won ? "M5 0 10 8H0Z" : "M0 0H10L5 8Z"} fill="currentColor" />
      </svg>
      <span aria-hidden="true">{points}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
