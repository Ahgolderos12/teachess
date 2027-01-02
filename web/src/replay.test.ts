import { expect, test } from "vitest";

import { pace, readyUpTo, seenUpTo } from "./replay";
import type { GameMove, MoveAnalysis } from "./types";

const verdict = { badge: "best" } as MoveAnalysis;
const moves = [1, 2, 3].map((ply) => ({ ply, analysis: null }) as GameMove);

test("a game takes a few seconds whatever its length, and stops at what is worth seeing", () => {
  expect(pace(10, "best")).toBe(160);
  expect(pace(70, "good")).toBe(100);
  expect(pace(400, undefined)).toBe(55);
  expect(pace(70, "blunder")).toBeGreaterThan(pace(70, "inaccuracy"));
});

test("shows the moves in order, never beyond the first one without a verdict", () => {
  const some = new Map([
    [1, verdict],
    [3, verdict],
  ]);
  expect(readyUpTo(moves, some)).toBe(1);
  expect(readyUpTo(moves, some.set(2, verdict))).toBe(3);
  expect(seenUpTo(moves, some, 2).map((m) => m.analysis)).toEqual([verdict, verdict, null]);
});

test("the finished analysis is enough on its own", () => {
  expect(readyUpTo(moves.map((m) => ({ ...m, analysis: verdict })), new Map())).toBe(3);
});
