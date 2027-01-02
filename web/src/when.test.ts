import { describe, expect, it } from "vitest";

import type { PlayerStats } from "./types";
import { whenViews } from "./when";

const record = (games: number, points: number) => ({ games, points, score_pct: games ? Math.round((100 * points) / games) : null });
const form = (afternoon: [number, number], night: [number, number]) =>
  ({
    games: 100,
    by_time_of_day: [
      { key: "", value: 0, ...record(0, 0) },
      { key: "", value: 6, ...record(12, 3) },
      { key: "", value: 12, ...record(...afternoon) },
      { key: "", value: 18, ...record(...night) },
    ],
    by_color: { white: record(50, 30), black: record(50, 27) },
    by_session_place: [
      { key: "1", ...record(15, 7) },
      { key: "2", ...record(11, 8) },
    ],
    by_rating_diff: [],
  }) as unknown as PlayerStats["form"];

describe("whenViews", () => {
  it("says what goes better only when it is more than luck", () => {
    const [hour, color, session] = whenViews(form([52, 35.5], [34, 12.5]));
    expect(hour!.verdict).toBe("Te va mucho mejor por la tarde que por la noche.");
    expect(hour!.advice).toContain("elige la tarde");
    // The morning is lower still, but with 12 games it may be luck.
    expect(hour!.rows.map((r) => [r.name, r.enough, r.worst])).toEqual([
      ["Mañana", false, false],
      ["Tarde", true, false],
      ["Noche", true, true],
    ]);
    expect(color!.verdict).toContain("parecido");
    expect(session!.verdict).toContain("Aún no hay partidas suficientes");
  });

  it("does not call a small difference one, and leaves out questions without games", () => {
    const views = whenViews(form([52, 30], [34, 17]));
    expect(views.map((v) => v.key)).toEqual(["hour", "color", "session"]);
    expect(views[0]!.rows.some((r) => r.worst)).toBe(false);
  });
});
