import { setFavorite, useFavorites } from "../favorites";
import type { GameRow } from "../types";

export function Star() {
  return (
    <svg className="star" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 2.2l2.4 5 5.4.7-4 3.8 1 5.4-4.8-2.6-4.8 2.6 1-5.4-4-3.8 5.4-.7z" />
    </svg>
  );
}

export function FavoriteButton({ game }: { game: Pick<GameRow, "id" | "favorite" | "opponent"> }) {
  const on = useFavorites()(game);
  return (
    <button
      type="button"
      className="favorite-button"
      aria-pressed={on}
      aria-label={`Partida favorita contra ${game.opponent}`}
      title={on ? "Quitar de favoritas" : "Guardar en favoritas"}
      onClick={() => setFavorite(game.id, !on)}
    >
      <Star />
    </button>
  );
}
