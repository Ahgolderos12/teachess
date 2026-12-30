import { openingName, winPct } from "./format";
import { plain } from "./gamesList";
import type { Direction, Value } from "./sorting";
import type { PlayerOpening, ResultRecord } from "./types";

export type OpeningSort = "games" | "wins" | "accuracy" | "name";

export const OPENING_SORTS: Record<
  OpeningSort,
  { label: string; first: Direction; value: (o: PlayerOpening) => Value }
> = {
  games: { label: "Más jugadas", first: "desc", value: (o) => o.games },
  wins: { label: "% de victorias", first: "desc", value: winPct },
  accuracy: { label: "Precisión", first: "desc", value: (o) => o.accuracy },
  name: { label: "Nombre", first: "asc", value: (o) => openingName(o.opening) },
};

export type Grouping = "start" | "result" | "none";

export const GROUPINGS: Record<Grouping, string> = {
  start: "Primera jugada",
  result: "Cómo te va",
  none: "Sin agrupar",
};

/** With fewer games a percentage says nothing about the opening. */
export const ENOUGH_GAMES = 3;

export interface OpeningGroup {
  key: string;
  title: string;
  record: ResultRecord;
  openings: PlayerOpening[];
}

/** Openings under headings, keeping the order they come in inside each one. */
export function groupOpenings(openings: PlayerOpening[], by: Grouping): OpeningGroup[] {
  if (by === "none") return openings.length ? [group("all", "", openings)] : [];
  const heading = by === "start" ? startOf : resultOf;
  const groups = new Map<string, PlayerOpening[]>();
  for (const opening of openings) {
    const title = heading(opening);
    groups.set(title, [...(groups.get(title) ?? []), opening]);
  }
  const made = [...groups].map(([title, rows]) => group(title, title, rows));
  if (by === "result") {
    return made.sort((a, b) => RESULTS.indexOf(a.title) - RESULTS.indexOf(b.title));
  }
  // White first, and in each colour what the player meets most.
  const side = (g: OpeningGroup) => (g.openings[0]!.color === "white" ? 0 : 1);
  return made.sort((a, b) => side(a) - side(b) || b.record.games - a.record.games);
}

const group = (key: string, title: string, openings: PlayerOpening[]): OpeningGroup => ({
  key,
  title,
  openings,
  record: addRecords(openings),
});

/** "Con blancas, 1.e4" is the player's choice; "Con negras, contra 1.e4", the rival's. */
function startOf(o: PlayerOpening): string {
  const first = o.line[0]?.san;
  if (o.color === "white") return first ? `Con blancas, 1.${first}` : "Con blancas, otros comienzos";
  return first ? `Con negras, contra 1.${first}` : "Con negras, otros comienzos";
}

const RESULTS = ["Te cuestan", "Equilibradas", "Te van bien", "Pocas partidas para saberlo"];

function resultOf(o: PlayerOpening): string {
  if (o.games < ENOUGH_GAMES) return RESULTS[3]!;
  const balance = o.wins - o.losses;
  if (balance === 0) return RESULTS[1]!;
  return balance < 0 ? RESULTS[0]! : RESULTS[2]!;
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

/** The one that costs the most: more losses than wins, by the widest margin. */
export function openingToWorkOn(openings: PlayerOpening[]): PlayerOpening | null {
  const deficit = (o: PlayerOpening) => o.losses - o.wins;
  const costly = openings.filter((o) => o.games >= ENOUGH_GAMES && deficit(o) > 0);
  return costly.sort((a, b) => deficit(b) - deficit(a) || winPct(a) - winPct(b))[0] ?? null;
}
