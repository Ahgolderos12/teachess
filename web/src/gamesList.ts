import { openingName } from "./format";
import type { GameRow } from "./types";

export type SortKey = "date" | "opponent" | "opening" | "accuracy" | "elo" | "rival_elo";
export type Direction = "asc" | "desc";

type Value = string | number | null | undefined;

/** How the games can be sorted; `first` is the direction that makes sense by default. */
export const SORTS: Record<SortKey, { label: string; first: Direction; value: (g: GameRow) => Value }> = {
  date: { label: "Fecha", first: "desc", value: (g) => g.sort_date },
  opponent: { label: "Rival", first: "asc", value: (g) => g.opponent },
  opening: { label: "Apertura", first: "asc", value: (g) => g.opening && openingName(g.opening) },
  accuracy: { label: "Tu precisión", first: "desc", value: (g) => g.summary?.accuracy },
  elo: { label: "Tu ELO", first: "desc", value: (g) => g.user_elo },
  rival_elo: { label: "ELO del rival", first: "desc", value: (g) => g.opponent_elo },
};

/** Order given in the address; anything unknown falls back to the newest first. */
export function parseSort(key: string | null, direction: string | null): [SortKey, Direction] {
  const sort: SortKey = key !== null && Object.hasOwn(SORTS, key) ? (key as SortKey) : "date";
  return [sort, direction === "asc" || direction === "desc" ? direction : SORTS[sort].first];
}

/** Games in the given order; those without the figure (e.g. not analysed) always go last. */
export function sortGames(games: GameRow[], key: SortKey, direction: Direction): GameRow[] {
  const { value } = SORTS[key];
  const sign = direction === "asc" ? 1 : -1;
  return [...games].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    const [noX, noY] = [x == null || x === "", y == null || y === ""];
    if (noX || noY) return Number(noX) - Number(noY);
    if (typeof x === "number" && typeof y === "number") return sign * (x - y);
    return sign * String(x).localeCompare(String(y), "es", { sensitivity: "base", numeric: true });
  });
}

/** Lower case, without accents, apostrophes or hyphens: "Caro-Kann" and "caro kann" match. */
function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .replace(/-/g, " ")
    .toLowerCase();
}

/** Games whose rival or opening (in Spanish or as in the PGN) has every word of the search. */
export function searchGames(games: GameRow[], query: string): GameRow[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return games;
  return games.filter((g) => {
    const text = plain(`${g.opponent} ${g.opening ? openingName(g.opening) : ""} ${g.opening ?? ""}`);
    return words.every((word) => text.includes(word));
  });
}
