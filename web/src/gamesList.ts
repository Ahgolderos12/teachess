import { openingName } from "./format";
import type { GameRow, ResultRecord } from "./types";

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

export interface GameGroup {
  title: string;
  record: ResultRecord;
  games: GameRow[];
}

/** Games sorted by date, under "Hoy", "Ayer", "Esta semana" and then one heading per month. */
export function groupByDate(games: GameRow[], now: Date): GameGroup[] {
  const groups: { title: string; games: GameRow[] }[] = [];
  for (const game of games) {
    const title = period(game.played_at, now);
    const last = groups.at(-1);
    if (last?.title === title) last.games.push(game);
    else groups.push({ title, games: [game] });
  }
  return groups.map((g) => ({ ...g, record: recordOf(g.games) }));
}

function period(playedAt: string | null, now: Date): string {
  const date = playedAt ? new Date(playedAt.length === 10 ? `${playedAt}T00:00:00` : playedAt) : null;
  if (!date || Number.isNaN(date.getTime())) return "Sin fecha";
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000);
  if (days === 0) return "Hoy";
  if (days === 1) return "Ayer";
  if (days > 1 && days < 7) return "Últimos 7 días";
  const month = date.toLocaleDateString("es-ES", { month: "long" });
  return `${month[0]!.toUpperCase()}${month.slice(1)} de ${date.getFullYear()}`;
}

export function recordOf(games: GameRow[]): ResultRecord {
  const count = (result: GameRow["user_result"]) => games.filter((g) => g.user_result === result).length;
  const [wins, draws, losses] = [count("win"), count("draw"), count("loss")];
  const finished = wins + draws + losses;
  const points = wins + draws / 2;
  return {
    games: finished,
    wins,
    draws,
    losses,
    points,
    score_pct: finished ? (100 * points) / finished : null,
  };
}

const FEW = 10;

/** How the player is doing, in a few words. `games`: finished ones, newest first. */
export function formHeadline(games: GameRow[]): string {
  const first = games[0]?.user_result;
  if (!first) return "";
  const other = games.findIndex((g) => g.user_result !== first);
  const streak = other === -1 ? games.length : other;
  if (first === "win" && streak >= 2) return `Llevas ${streak} victorias seguidas`;
  if (first === "loss" && streak >= 3) return `${streak} derrotas seguidas: toca repasar`;
  const last = games.slice(0, FEW);
  const { wins } = recordOf(last);
  if (last.length < FEW) return `Has ganado ${wins} de ${last.length}`;
  return `Has ganado ${wins} de las ${FEW} últimas`;
}

/**
 * The game worth a second look: the newest one of the last ten that the player let slip, or
 * else the newest loss, as long as a move of their own decided it. `games`: newest first.
 */
export function gameToReview(games: GameRow[]): GameRow | null {
  const own = (g: GameRow) => g.user_result !== "win" && g.moment?.by_user === true;
  return (
    games.slice(0, FEW).find((g) => g.slipped && own(g)) ??
    games.find((g) => g.user_result === "loss" && own(g)) ??
    null
  );
}
