import { describe, expect, it } from "vitest";

import { BADGES, badgePosition, countBadges } from "./badges";
import type { GameMove } from "./types";

describe("badgePosition", () => {
  it("pins the badge to the square's top-right corner", () => {
    const { left, top } = badgePosition("e4", "white", 6);
    expect(left).toBeCloseTo(5 * 12.5 - 3.9);
    expect(top).toBeCloseTo(4 * 12.5 - 2.1);
  });

  it("follows the orientation and stays inside the board", () => {
    expect(badgePosition("h8", "white", 6)).toEqual({ left: 94, top: 0 });
    expect(badgePosition("a1", "black", 6)).toEqual({ left: 94, top: 0 });
  });
});

describe("BADGES", () => {
  it("draws every badge with a glyph or a path", () => {
    for (const info of Object.values(BADGES)) expect(info.glyph ?? info.path).toBeTruthy();
    expect(BADGES.book.label).toBe("De libro");
  });
});

describe("countBadges", () => {
  it("counts one side and skips moves without analysis", () => {
    const moves = [
      { color: "white", analysis: { badge: "best" } },
      { color: "black", analysis: { badge: "blunder" } },
      { color: "white", analysis: { badge: "best" } },
      { color: "white", analysis: null },
    ] as unknown as GameMove[];
    const counts = countBadges(moves, "white");
    expect(counts.best).toBe(2);
    expect(counts.blunder).toBe(0);
  });
});
