/** The filters of Partidas: what each one offers, how the address keeps them and how they count. */
import { COLOR_LABELS, formatDate, timeClassOf } from "./format";
import { searchGames } from "./gamesList";
import type { GameRow, TimeClass } from "./types";

export interface GameFilters {
  speed: string;
  color: string;
  result: string;
  when: string; // "7", "30", "2026" or "2026-01-01_2026-02-15", either end may be missing
  show: string;
  fav: string;
}
export type FilterKey = keyof GameFilters;
export const FILTER_KEYS: FilterKey[] = ["fav", "speed", "color", "result", "when", "show"];

const SPEEDS: Record<TimeClass, string> = { bullet: "Bala", blitz: "Blitz", rapid: "Rápida", daily: "Diaria" };
const RESULTS: Record<string, string> = { win: "Victorias", loss: "Derrotas", draw: "Tablas" };
const SHOW: Record<string, { label: string; hint: string; test: (game: GameRow) => boolean }> = {
  slipped: {
    label: "Se te escaparon",
    hint: "Tuviste una posición ganadora y no ganaste",
    test: (g) => g.slipped,
  },
  blunders: {
    label: "Con errores graves",
    hint: "Al menos uno tuyo",
    test: (g) => (g.summary?.counts.blunder ?? 0) > 0,
  },
  rated: {
    label: "Evaluadas",
    hint: "Sin las amistosas, que no cambian tu ELO",
    test: (g) => g.rated !== false, // unknown: they count, as everywhere
  },
};
const RANGE = /^(\d{4}-\d{2}-\d{2})?_(\d{4}-\d{2}-\d{2})?$/;

/** Reads the address; anything unknown is no filter. */
export function parseFilters(params: URLSearchParams): GameFilters {
  const known = (key: string, options: object) => {
    const value = params.get(key) ?? "";
    return Object.hasOwn(options, value) ? value : "";
  };
  const when = params.get("when") ?? "";
  return {
    speed: known("speed", SPEEDS),
    color: known("color", COLOR_LABELS),
    result: known("result", RESULTS),
    when: /^(7|30|\d{4})$/.test(when) || (RANGE.test(when) && when !== "_") ? when : "",
    show: known("show", SHOW),
    fav: params.get("fav") === "1" ? "1" : "",
  };
}

/** The day of a game on this device, as "2026-12-31". */
function dayOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function playedOn(game: GameRow): string | null {
  if (!game.played_at || game.played_at.length === 10) return game.played_at;
  const date = new Date(game.played_at);
  return Number.isNaN(date.getTime()) ? null : dayOf(date);
}

/** First and last day of a period, both included. */
function daysOf(when: string, now: Date): [string, string] {
  const [, from, to] = RANGE.exec(when) ?? [];
  if (when.includes("_")) return [from ?? "", to ?? "9999"];
  if (when.length === 4) return [`${when}-01-01`, `${when}-12-31`];
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - Number(when) + 1);
  return [dayOf(first), "9999"];
}

type Test = (game: GameRow) => boolean;

function testOf(key: FilterKey, value: string, now: Date, isFavorite: Test): Test {
  if (key === "fav") return isFavorite;
  if (key === "speed") return (g) => timeClassOf(g.time_control) === value;
  if (key === "color") return (g) => g.user_color === value;
  if (key === "result") return (g) => g.user_result === value;
  if (key === "show") return SHOW[value]!.test;
  const [from, to] = daysOf(value, now);
  return (g) => {
    const day = playedOn(g);
    return day !== null && day >= from && day <= to;
  };
}

export interface FilterOption {
  value: string;
  label: string;
  hint?: string;
  count: number;
}
export interface FilteredGames {
  games: GameRow[];
  /** What each filter offers with the others as they are: only what would leave some game. */
  options: Record<Exclude<FilterKey, "fav">, FilterOption[]>;
  favorites: number;
}

export function filterGames(
  all: GameRow[],
  filters: GameFilters,
  query: string,
  now: Date,
  isFavorite: Test,
): FilteredGames {
  const found = searchGames(all, query);
  const pass = (games: GameRow[], except?: FilterKey) =>
    FILTER_KEYS.filter((key) => key !== except && filters[key]).reduce(
      (left, key) => left.filter(testOf(key, filters[key], now, isFavorite)),
      games,
    );
  const offer = (key: Exclude<FilterKey, "fav">, choices: Omit<FilterOption, "count">[]) => {
    const rest = pass(found, key);
    return choices
      .map((c) => ({ ...c, count: rest.filter(testOf(key, c.value, now, isFavorite)).length }))
      .filter((c) => c.count > 0 || c.value === filters[key]);
  };
  const named = (labels: Record<string, string>) =>
    Object.entries(labels).map(([value, label]) => ({ value, label }));
  const years = [...new Set(all.flatMap((g) => playedOn(g)?.slice(0, 4) ?? []))].sort().reverse();
  return {
    games: pass(found),
    options: {
      speed: offer("speed", named(SPEEDS)),
      color: offer("color", named(COLOR_LABELS)),
      result: offer("result", named(RESULTS)),
      when: offer("when", [
        { value: "7", label: "Últimos 7 días" },
        { value: "30", label: "Últimos 30 días" },
        ...years.map((year) => ({ value: year, label: year })),
      ]),
      show: offer("show", Object.entries(SHOW).map(([value, { label, hint }]) => ({ value, label, hint }))),
    },
    favorites: pass(found, "fav").filter(isFavorite).length,
  };
}

/** What a filter in use says on its button. */
export function filterLabel(key: FilterKey, value: string): string {
  if (key === "speed") return SPEEDS[value as TimeClass];
  if (key === "color") return COLOR_LABELS[value as GameRow["user_color"]];
  if (key === "result") return RESULTS[value]!;
  if (key === "show") return SHOW[value]!.label;
  if (key === "fav") return "Favoritas";
  const [, from, to] = RANGE.exec(value) ?? [];
  if (from && to) return `${formatDate(from)} a ${formatDate(to)}`;
  if (from) return `Desde ${formatDate(from)}`;
  if (to) return `Hasta ${formatDate(to)}`;
  return value.length === 4 ? value : `Últimos ${value} días`;
}
