import { describe, expect, it } from "vitest";

import { activity, activityLevel, estimateCurve, latestGames, mainOpenings, formChange, ratingCurve, recentForm } from "./profile";
import type { GameRow, PlayerStats } from "./types";

type Game = PlayerStats["timeline"][number];
const game = (played_at: string | null, rating: number | null = null, time_class = "rapid") =>
  ({ played_at, rating, time_class }) as Game;
const NOW = new Date(2027, 0, 1, 16); // a Friday

describe("ratingCurve", () => {
  it("places the games one after another, whatever their dates, in one time class", () => {
    const games = [game("2024-12-01", 800), game("2026-12-02", 500, "blitz"), game("2026-12-06", null), game(null, 820)];
    expect(ratingCurve(games, "rapid").map(({ rating, at }) => [rating, at])).toEqual([
      [800, 0],
      [820, 1],
    ]);
    expect(ratingCurve([], "rapid")).toEqual([]);
  });

  it("keeps the last 30 games", () => {
    const games = Array.from({ length: 40 }, (_, i) => game("2026-12-01", 800 + i));
    const curve = ratingCurve(games, "rapid");
    expect([curve.length, curve[0]!.rating, curve.at(-1)!.rating]).toEqual([30, 810, 839]);
  });
});

it("formChange compares with the rating before the last 30 games", () => {
  const games = Array.from({ length: 31 }, (_, i) => game("2026-12-01", 800 + i));
  expect(formChange(games, "rapid")).toBe(30);
  expect(formChange(games.slice(1), "rapid")).toBeNull();
});

it("counts the games of each day in weeks from Monday, up to today", () => {
  const weeks = activity([game("2026-12-21"), game("2027-01-01T10:00"), game("2027-01-01T11:00"), game("2020-01-01")], NOW, 2);
  expect(weeks.map((w) => w.length)).toEqual([7, 5]);
  expect(weeks[0]![0]).toEqual({ day: "2026-12-21", games: 1 });
  expect(weeks[1]!.at(-1)).toEqual({ day: "2027-01-01", games: 2 });
});

it("shades days by how busy they were", () => {
  expect([0, 1, 4, 5, 8].map((n) => activityLevel(n, 8))).toEqual([0, 1, 2, 3, 4]);
  expect(activityLevel(1, 1)).toBe(4);
});

it("lists the main openings of each colour, White first", () => {
  const openings = [["a", "black", 9], ["b", "white", 2], ["c", "white", 5], ["d", "white", 1]].map(
    ([opening, color, games]) => ({ opening, color, games }),
  ) as unknown as PlayerStats["openings"];
  expect(mainOpenings(openings, 2).map((o) => o.opening)).toEqual(["c", "b", "a"]);
});

describe("latestGames", () => {
  const game = (id: number, sort_date: string, counted?: boolean) => ({ id, sort_date, counted }) as GameRow;

  it("leaves out the games that do not count, and fills their place", () => {
    const games = [game(1, "2026-12-01", true), game(3, "2026-12-03", false), game(2, "2026-12-02", true)];
    expect(latestGames(games, 2).map((g) => g.id)).toEqual([2, 1]);
  });
});

describe("recentForm", () => {
  const played = (outcomes: string, time_class = "rapid") =>
    [...outcomes].map(
      (o, i) =>
        ({
          played_at: `2026-12-${String(i + 1).padStart(2, "0")}`,
          time_class,
          outcome: { V: "win", T: "draw", D: "loss" }[o],
          accuracy: o === "T" ? null : 70,
          game_rating: o === "T" ? null : 1000 + 10 * i,
        }) as Game,
    );

  it("counts the latest games of the time class and finds the longest run of wins", () => {
    const form = recentForm([...played("DVVVDVVVVTV"), ...played("DD", "blitz")], "rapid");
    expect(form).toMatchObject({ wins: 8, draws: 1, losses: 2, accuracy: 70, streak: [5, 8] });
  });

  it("gives no run under three wins and no rating with few games", () => {
    expect(recentForm(played("VVD"), "rapid")).toMatchObject({ streak: null, estimate: null });
  });

  it("ends the estimated curve at the rating shown", () => {
    const games = played("VDVTDVV");
    const curve = estimateCurve(games, "rapid");
    expect(curve.map((p) => p.game.played_at)).toEqual(["2026-12-06", "2026-12-07"]); // from the fifth analysed game
    expect(curve.at(-1)!.rating).toBe(recentForm(games, "rapid").estimate);
  });
});
