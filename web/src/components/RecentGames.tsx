import { Link } from "react-router-dom";

import { formatWhen } from "../format";
import type { GameLink } from "../types";

const OUTCOMES = { win: "Victoria", draw: "Tablas", loss: "Derrota" };
const LETTERS = { win: "V", draw: "T", loss: "D" };

/** The latest games of an opening or a position, newest first as they come, each a link. */
export function RecentGames({ games }: { games: GameLink[] }) {
  return (
    <ul className="opening-games" aria-label="Últimas partidas, de la más antigua a la más reciente">
      <li className="muted small" aria-hidden="true">
        Últimas
      </li>
      {[...games].reverse().map((g) => {
        const title = `${OUTCOMES[g.outcome]} contra ${g.opponent}, ${g.played_at ? formatWhen(g.played_at, new Date()).toLowerCase() : "sin fecha"}`;
        return (
          <li key={g.game_id}>
            <Link to={`/games/${g.game_id}`} className={`last-${g.outcome}`} title={title} aria-label={title}>
              {LETTERS[g.outcome]}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
