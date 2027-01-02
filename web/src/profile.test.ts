import { describe, expect, it } from "vitest";

import { activity, activityLevel, estimateCurve, latestGames, mainOpenings, monthChange, ratingCurve, recentForm } from "./profile";
import type { GameRow, PlayerStats } from "./types";

type Game = PlayerStats["timeline"][number];
const game = (played_at: string | null, rating: number | null = null, time_class = "rapid") =>
  ({ played_at, rating, time_class }) as Game;
const NOW = new Date(2027, 0, 1, 16); // a Friday

describe("ratingCurve", () => {
  it("keeps the last rating of each day, of one time class, placed in time", () => {
    const curve = ratingCurve(
      [game("2026-12-01T12:00", 800), game("2026-12-01T13:00", 810), game("2026-12-02", 500, "blitz"), game("2026-12-06", 790), game("2026-12-11", 820), game(null, 999)],
      "rapid",
    );
    expect(curve).toEqual([
      { day: "2026-12-01", rating: 810, at: 0 },
      { day: "2026-12-06", rating: 790, at: 0.5 },
      { day: "2026-12-11", rating: 820, at: 1 },
    ]);
  });

  it("goes back one year from the latest game, and may be empty", () => {
    expect(ratingCurve([game("2024-01-01", 700), game("2026-06-01", 800)], "rapid").map((p) => p.day)).toEqual(["2026-06-01"]);
    expect(ratingCurve([game("2026-06-01")], "rapid")).toEqual([]);
  });
});

describe("monthChange", () => {
  const change = (...games: Game[]) => monthChange(ratingCurve(games, "rapid"), NOW);

  it("compares with the rating before the last 30 days", () => {
    expect(change(game("2026-10-01", 700), game("2026-11-20", 750), game("2026-12-20", 790), game("2026-12-30", 780))).toBe(30);
  });

  it("says nothing without recent games or without earlier ones", () => {
    expect(change(game("2026-10-01", 700))).toBeNull();
    expect(change(game("2026-12-20", 790), game("2026-12-30", 780))).toBeNull();
  });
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
    expect(curve.map((p) => p.day)).toEqual(["2026-12-06", "2026-12-07"]); // from the fifth analysed game
    expect(curve.at(-1)!.rating).toBe(recentForm(games, "rapid").estimate);
  });
});
