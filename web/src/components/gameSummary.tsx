import { BADGE_ORDER, BADGES, badgePlies } from "../badges";
import { formatNumber } from "../format";
import { SHARED } from "../local/shared";
import type { Badge, Color, GameDetail, GameMove } from "../types";
import { MoveBadge } from "./MoveBadge";

/** Both accuracies in figures and on one scale, with the player's usual one as reference. */
export function AccuracyDuel({ game }: { game: GameDetail }) {
  const own = game.summary?.accuracy;
  const rival = game.summary?.opponent_accuracy;
  if (own == null || rival == null) return null;
  const average = game.story?.average_accuracy ?? null;
  const values = average === null ? [own, rival] : [own, rival, average];
  const low = Math.min(...values) < 45 ? 0 : 40;
  const x = (value: number) => `${((value - low) / (100 - low)) * 100}%`;
  // Compared as shown, so it never says that 71 is above 71.
  const gap = average === null ? 0 : Math.round(own) - Math.round(average);
  return (
    <div className="duel">
      <div className="duel-figures">
        <span>
          <strong className="duel-own">{formatNumber(own)}</strong> Tú
        </span>
        <h2>Precisión</h2>
        <span>
          Rival <strong className="duel-rival">{formatNumber(rival)}</strong>
        </span>
      </div>
      <div className="duel-track" aria-hidden="true">
        {average !== null && <span className="duel-average" style={{ left: x(average) }} />}
        <span className="duel-dot duel-dot-rival" style={{ left: x(rival) }} />
        <span className="duel-dot" style={{ left: x(own) }} />
      </div>
      <p className="duel-caption">
        {SHARED ? null : average === null ? (
          "Con más partidas la compararé con tu media."
        ) : (
          <>
            <span className="duel-average-key" aria-hidden="true" /> Tu media es {formatNumber(average, 0)}:{" "}
            {gap === 0 ? (
              "jugaste como siempre."
            ) : (
              <strong className={gap > 0 ? "good-text" : "error-text"}>
                {Math.abs(gap)} {Math.abs(gap) === 1 ? "punto" : "puntos"} {gap > 0 ? "mejor" : "peor"}
              </strong>
            )}
          </>
        )}
      </p>
    </div>
  );
}

/** What each side's play was worth, like the game rating of Chess.com. */
export function GameRatings({ game }: { game: GameDetail }) {
  const { own, rival } = game.game_ratings ?? { own: null, rival: null };
  if (own === null && rival === null) return null;
  const figure = (value: number | null) => (value === null ? "–" : formatNumber(value, 0));
  return (
    <div
      className="duel-figures"
      title="A qué ELO se pareció el juego de cada uno en esta partida. Es una estimación: compara la precisión con la habitual a su nivel."
    >
      <span>
        <strong className="duel-own">{figure(own)}</strong>
      </span>
      <h2>ELO de la partida</h2>
      <span>
        <strong className="duel-rival">{figure(rival)}</strong>
      </span>
    </div>
  );
}

/** How many badges each side got; a count jumps to its moves, one after another. */
export function BadgeCounts({
  moves,
  user,
  current,
  onSelect,
}: {
  moves: GameMove[];
  user: Color;
  current: number;
  onSelect?: (ply: number) => void;
}) {
  const count = (badge: Badge, color: Color) => {
    const plies = badgePlies(moves, color, badge);
    const mine = color === user;
    const { label } = BADGES[badge];
    return (
      <button
        type="button"
        className={plies.includes(current) ? "badge-count badge-count-current" : "badge-count"}
        disabled={plies.length === 0}
        onClick={() => onSelect?.(plies.find((ply) => ply > current) ?? plies[0]!)}
        aria-label={`${mine ? "Tú" : "Rival"}, ${label}: ${plies.length}`}
        title={plies.length && onSelect ? `Ir a ${plies.length === 1 ? "esa jugada" : "la siguiente"}` : undefined}
      >
        {plies.length}
      </button>
    );
  };
  const rival = user === "white" ? "black" : "white";
  return (
    <table className="badge-counts">
      <thead>
        <tr>
          <th scope="col">Tú</th>
          <th scope="col">
            <span className="sr-only">Insignia</span>
          </th>
          <th scope="col">Rival</th>
        </tr>
      </thead>
      <tbody>
        {BADGE_ORDER.map((badge) => (
          <tr key={badge}>
            <td>{count(badge, user)}</td>
            <th scope="row" title={BADGES[badge].meaning}>
              <MoveBadge badge={badge} size={20} /> {BADGES[badge].label}
            </th>
            <td>{count(badge, rival)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
