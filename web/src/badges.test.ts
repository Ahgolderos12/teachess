import { describe, expect, it } from "vitest";

import { BADGES, badgePosition, badgePlies } from "./badges";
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

  it("leaves most of the piece in sight on small boards, also on the edges", () => {
    for (const square of ["e4", "d8", "h8"]) {
      const { left, top } = badgePosition(square, "white", 10, true);
      const right = (square.charCodeAt(0) - 96) * 12.5;
      const upper = (8 - Number(square[1])) * 12.5;
      expect(right - left).toBeLessThan(12.5 / 2);
      expect(top + 10 - upper).toBeLessThan(12.5 / 2);
    }
  });
});

describe("BADGES", () => {
  it("draws every badge with a glyph or a path", () => {
    for (const info of Object.values(BADGES)) expect(info.glyph ?? info.path).toBeTruthy();
    expect(BADGES.book.label).toBe("De libro");
    expect(BADGES.tricky.glyph).toBe("!?");
  });
});

describe("badgePlies", () => {
  it("finds one side's moves with a badge and skips those without analysis", () => {
    const moves = [
      { ply: 1, color: "white", analysis: { badge: "best" } },
      { ply: 2, color: "black", analysis: { badge: "best" } },
      { ply: 3, color: "white", analysis: { badge: "best" } },
      { ply: 5, color: "white", analysis: null },
    ] as unknown as GameMove[];
    expect(badgePlies(moves, "white", "best")).toEqual([1, 3]);
    expect(badgePlies(moves, "white", "blunder")).toEqual([]);
  });
});
