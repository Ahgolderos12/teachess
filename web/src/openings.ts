import { openingName, winPct } from "./format";
import { plain } from "./gamesList";
import { sortRows } from "./sorting";
import type { Color, PlayerOpening, ResultRecord } from "./types";

export type OpeningSort = "games" | "best" | "worst";

export const OPENING_SORTS: Record<OpeningSort, string> = {
  games: "Más jugadas",
  best: "Mejor te van",
  worst: "Más te cuestan",
};

/** With fewer games a percentage says nothing about the opening. */
export const ENOUGH_GAMES = 3;
/** Openings shown of each first move before asking for the rest. */
export const SHOWN = 5;
/** A first move met in fewer games than this share goes with the other odd ones. */
const MAIN_SHARE = 0.08;
/** An opening not played in the last months is not something to work on now. */
const CURRENT_DAYS = 90;
/** To call an opening the best one: fewer games may be luck. */
const PROVEN_GAMES = 10;

export interface OpeningGroup {
  title: string;
  move: string | null; // null: the less usual first moves together
  record: ResultRecord;
  openings: PlayerOpening[];
}

/** One colour's openings under their first move, the usual ones first. */
export function repertoire(openings: PlayerOpening[], color: Color, sort: OpeningSort): OpeningGroup[] {
  const mine = openings.filter((o) => o.color === color);
  const total = addRecords(mine).games;
  const starts = new Map<string | null, PlayerOpening[]>();
  for (const opening of mine) {
    const first = opening.line[0]?.san ?? null;
    starts.set(first, [...(starts.get(first) ?? []), opening]);
  }
  const main = new Map<string | null, PlayerOpening[]>();
  const odd: PlayerOpening[] = [];
  for (const [move, rows] of starts) {
    if (move !== null && addRecords(rows).games >= total * MAIN_SHARE) main.set(move, rows);
    else odd.push(...rows);
  }
  const groups = [...main]
    .map(([move, rows]) => group(move, rows, color, sort))
    .sort((a, b) => b.record.games - a.record.games);
  return odd.length ? [...groups, group(null, odd, color, sort)] : groups;
}

/** "Con 1.e4" is the player's choice; "Contra 1.e4", the rival's. */
function group(move: string | null, openings: PlayerOpening[], color: Color, sort: OpeningSort): OpeningGroup {
  const word = color === "white" ? "Con" : "Contra";
  return {
    title: move ? `${word} 1.${move}` : `${word} otros comienzos`,
    move,
    record: addRecords(openings),
    openings: sortOpenings(openings, sort),
  };
}

/** By result, the openings with too few games go last: their percentage is chance. */
export function sortOpenings(openings: PlayerOpening[], sort: OpeningSort): PlayerOpening[] {
  const byGames = sortRows(openings, (o) => o.games, "desc");
  if (sort === "games") return byGames;
  return sortRows(byGames, (o) => (o.games < ENOUGH_GAMES ? null : winPct(o)), sort === "best" ? "desc" : "asc");
}

export function addRecords(records: ResultRecord[]): ResultRecord {
  const sum = (key: "games" | "wins" | "draws" | "losses" | "points") =>
    records.reduce((total, r) => total + r[key], 0);
  const [games, points] = [sum("games"), sum("points")];
  return {
    games,
    wins: sum("wins"),
    draws: sum("draws"),
    losses: sum("losses"),
    points,
    score_pct: games ? (100 * points) / games : null,
  };
}

/** Openings with every word of the search in their name, in Spanish or as in the PGN. */
export function searchOpenings(openings: PlayerOpening[], query: string): PlayerOpening[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return openings.filter((o) => {
    const text = plain(`${openingName(o.opening)} ${o.opening}`);
    return words.every((word) => text.includes(word));
  });
}

/** Openings still in use, counting back from the player's latest game. */
function current(openings: PlayerOpening[]): PlayerOpening[] {
  const played = (o: PlayerOpening) => Date.parse(o.recent[0]?.played_at ?? "");
  const latest = Math.max(...openings.map(played).filter((time) => !Number.isNaN(time)));
  if (!Number.isFinite(latest)) return openings; // imported without dates
  return openings.filter((o) => played(o) >= latest - CURRENT_DAYS * 86_400_000);
}

/** The one that costs the most of those in use: more losses than wins, by the widest margin. */
export function openingToWorkOn(openings: PlayerOpening[]): PlayerOpening | null {
  const deficit = (o: PlayerOpening) => o.losses - o.wins;
  const costly = current(openings).filter((o) => o.games >= ENOUGH_GAMES && deficit(o) > 0);
  return costly.sort((a, b) => deficit(b) - deficit(a) || winPct(a) - winPct(b))[0] ?? null;
}

/** The one in use with the highest share of wins, if it wins more than it loses. */
export function bestOpening(openings: PlayerOpening[]): PlayerOpening | null {
  const good = current(openings).filter((o) => o.games >= PROVEN_GAMES && o.wins > o.losses);
  return good.sort((a, b) => winPct(b) - winPct(a) || b.games - a.games)[0] ?? null;
}

/** First day of a period that ends today, as YYYY-MM-DD. */
export function periodStart(months: number, today = new Date()): string {
  const start = new Date(Date.UTC(today.getFullYear(), today.getMonth() - months, 1));
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(today.getDate(), lastDay));
  return start.toISOString().slice(0, 10);
}
