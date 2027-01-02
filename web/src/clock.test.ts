import { describe, expect, it } from "vitest";

import { clocksAt, formatClock, formatThinking, parseClock, secondsSpent } from "./clock";
import type { GameMove } from "./types";

const move = (ply: number, clock: number | null) =>
  ({ ply, color: ply % 2 ? "white" : "black", clock_seconds: clock }) as GameMove;
const MOVES = [move(1, 598), move(2, 595), move(3, 580), move(4, 594)];

describe("clocks", () => {
  it("reads the pace, but not that of daily games", () => {
    expect(parseClock("600+5")).toEqual({ base: 600, increment: 5 });
    expect(parseClock("1/86400")).toBeNull();
    expect(parseClock(null)).toBeNull();
  });

  it("gives each side the time left at a point of the game", () => {
    expect(clocksAt(MOVES, 0, "600")).toEqual({ white: 600, black: 600 });
    expect(clocksAt(MOVES, 3, "600")).toEqual({ white: 580, black: 595 });
    expect(clocksAt([move(1, null)], 1, "600")).toBeNull();
  });

  it("measures how long a move took, counting the increment", () => {
    expect(secondsSpent(MOVES, 1, "600")).toBe(2);
    expect(secondsSpent(MOVES, 3, "600+2")).toBe(20);
    expect(secondsSpent([move(1, null)], 1, "600")).toBeNull();
  });

  it("writes times", () => {
    expect(formatClock(607.9)).toBe("10:07");
    expect(formatClock(3725)).toBe("1:02:05");
    expect(formatThinking(80)).toBe("1 min 20 s");
    expect(formatThinking(7.6)).toBe("8 s");
  });
});
