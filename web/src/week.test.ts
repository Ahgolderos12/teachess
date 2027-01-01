import { describe, expect, it } from "vitest";

import type { GameRow, Goal, PlayerStats } from "./types";
import { goalProgress, pointsPerWin, suggestedGoal, weekSummary } from "./week";

type Game = PlayerStats["timeline"][number];
const NOW = new Date(2027, 0, 1, 16);
const game = (played_at: string, accuracy: number | null = 80, rating: number | null = 1000, time_class = "rapid") =>
  ({ played_at, accuracy, rating, time_class, outcome: "win" }) as Game;

describe("weekSummary", () => {
  it("takes the last seven days, today included", () => {
    const week = weekSummary(
      [game("2026-12-25T23:00", 90, 990), game("2026-12-26T01:00", 70, 1000), game("2027-01-01T12:00", 80, 1012)],
      NOW,
    );
    expect(week.days.map((d) => d.day)).toEqual(
      ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"],
    );
    expect(week.days.map((d) => d.games.length)).toEqual([1, 0, 0, 0, 0, 0, 1]);
    expect(week.rating).toEqual({ time_class: "rapid", change: 22 });
    expect(week.accuracy).toEqual({ now: 75, before: null }); // one game before is too few
    expect(week.best?.accuracy).toBe(80);
  });

  it("compares with the week before when both have games", () => {
    const before = ["19", "20", "25"].map((day) => game(`2026-12-${day}T12:00`, 60));
    const now = ["26", "27", "28"].map((day) => game(`2026-12-${day}T12:00`, 70));
    expect(weekSummary([...before, ...now], NOW).accuracy).toEqual({ now: 70, before: 60 });
  });

  it("may be empty", () => {
    const week = weekSummary([game("2026-11-01T12:00")], NOW);
    expect(week).toMatchObject({ games: [], rating: null, accuracy: null, best: null });
  });
});

describe("the goal", () => {
  const goal: Goal = { time_class: "rapid", rating: 1100, start: 1000, set_at: "2026-12-20T10:00:00+00:00" };
  const ratings = (latest: number) => [{ time_class: "rapid", latest }] as PlayerStats["summary"]["ratings"];

  it("suggests the next round figure, never too close", () => {
    expect([1053, 1076, 1100].map(suggestedGoal)).toEqual([1100, 1150, 1150]);
  });

  it("says how far it is", () => {
    expect(goalProgress(goal, ratings(1040), [])).toEqual({ now: 1040, missing: 60, share: 0.4, reached: false });
    expect(goalProgress(goal, ratings(980), [])).toMatchObject({ missing: 120, share: 0 });
  });

  it("stays reached if the rating goes down later, but not for what came before it", () => {
    expect(goalProgress(goal, ratings(1090), [game("2026-12-25T12:00", 80, 1101)]).reached).toBe(true);
    expect(goalProgress(goal, ratings(1090), [game("2026-12-10T12:00", 80, 1101)]).reached).toBe(false);
  });

  it("counts what a win gives from enough wins of that class", () => {
    const win = (rating_change: number, time_control = "600") =>
      ({ user_result: "win", rating_change, time_control, sort_date: "2026-12-01" }) as GameRow;
    const classOf = (g: GameRow) => (g.time_control === "600" ? "rapid" : "blitz");
    expect(pointsPerWin([7, 8, 8, 9, 30].map((c) => win(c)), "rapid", classOf)).toBe(8);
    expect(pointsPerWin([win(8), ...[1, 1, 1, 1].map((c) => win(c, "180"))], "rapid", classOf)).toBeNull();
  });
});
