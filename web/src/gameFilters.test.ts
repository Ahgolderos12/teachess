import { describe, expect, it } from "vitest";

import { filterGames, filterLabel, parseFilters } from "./gameFilters";
import { isNews } from "./lesson";
import type { GameRow, LatestLesson } from "./types";

const NOW = new Date(2027, 0, 1, 20);
const game = (id: number, values: Partial<GameRow>): GameRow =>
  ({
    id,
    opponent: "Bob",
    user_color: "white",
    user_result: "win",
    opening: null,
    played_at: "2027-01-01",
    time_control: "600",
    summary: null,
    slipped: false,
    ...values,
  }) as GameRow;
const GAMES = [
  game(1, {}),
  game(2, { user_color: "black", time_control: "180", user_result: "loss", slipped: true }),
  game(3, { time_control: "180", played_at: "2026-12-26" }),
  game(4, { user_color: "black", played_at: "2026-12-25", opponent: "Ana" }),
  game(5, { played_at: null, time_control: null }),
];
const run = (address: string, query = "") =>
  filterGames(GAMES, parseFilters(new URLSearchParams(address)), query, NOW, (g) => g.id === 3);
const ids = (address: string, query?: string) => run(address, query).games.map((g) => g.id);

describe("filters of the games", () => {
  it("combines them, with the search too", () => {
    expect(ids("")).toEqual([1, 2, 3, 4, 5]);
    expect(ids("speed=blitz")).toEqual([2, 3]);
    expect(ids("speed=blitz&color=black")).toEqual([2]);
    expect(ids("color=black", "ana")).toEqual([4]);
    expect(ids("fav=1")).toEqual([3]);
    expect(ids("show=slipped")).toEqual([2]);
  });

  it("counts whole days, both ends included", () => {
    expect(ids("when=7")).toEqual([1, 2, 3]);
    expect(ids("when=2026")).toEqual([3, 4]);
    expect(ids("when=2026-12-25_2026-12-25")).toEqual([4]);
    expect(ids("when=2026-12-26_")).toEqual([1, 2, 3]);
    expect(ids("when=_2026-12-25")).toEqual([4]);
  });

  it("ignores what it does not know in the address", () => {
    expect(ids("speed=toString&color=red&when=ayer&show=x&result=1")).toEqual([1, 2, 3, 4, 5]);
    expect(ids("when=_")).toHaveLength(5);
  });

  it("offers only what leaves some game, given the other filters", () => {
    const { options, favorites } = run("speed=blitz");
    expect(options.speed.map((o) => [o.value, o.count])).toEqual([["blitz", 2], ["rapid", 2]]);
    expect(options.color.map((o) => [o.value, o.count])).toEqual([["white", 1], ["black", 1]]);
    expect(options.result.map((o) => o.value)).toEqual(["win", "loss"]);
    expect(options.when.map((o) => o.value)).toEqual(["7", "30", "2027", "2026"]);
    expect(favorites).toBe(1);
  });

  it("names what is chosen", () => {
    expect(filterLabel("when", "30")).toBe("Últimos 30 días");
    expect(filterLabel("when", "2026-12-25_")).toBe("Desde 25/12/2026");
    expect(filterLabel("speed", "rapid")).toBe("Rápida");
  });
});

describe("the lesson of the last game", () => {
  const latest = (played_at: string | null): LatestLesson =>
    ({ game: { id: 7, played_at }, lesson: {} }) as LatestLesson;
  it("is news for a day, until it is seen", () => {
    expect(isNews(latest("2027-01-01T10:00:00"), null, NOW)).toBe(true);
    expect(isNews(latest("2027-01-01T10:00:00"), 7, NOW)).toBe(false);
    expect(isNews(latest("2026-12-30T10:00:00"), 3, NOW)).toBe(false);
    expect(isNews(latest("2027-01-01"), 3, NOW)).toBe(true);
    expect(isNews(latest(null), null, NOW)).toBe(false);
    expect(isNews(null, null, NOW)).toBe(false);
  });
});
