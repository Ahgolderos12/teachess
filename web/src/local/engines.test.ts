import { expect, test } from "vitest";

import { parseLines, poolSize } from "./engines";

test("keeps the last exact score of each line, best first", () => {
  const said = [
    "info string NNUE evaluation",
    "info depth 11 seldepth 14 multipv 1 score cp 20 nodes 9 pv d2d4",
    "info depth 12 seldepth 15 multipv 1 score cp 31 nodes 10 pv e2e4 e7e5",
    "info depth 12 multipv 1 score cp 60 lowerbound nodes 12 pv g1f3",
    "info depth 12 seldepth 15 multipv 2 score mate -3 nodes 11 pv f2f3 e7e5",
    "info depth 12 currmove e2e4 currmovenumber 1",
    "bestmove e2e4 ponder e7e5",
  ];
  expect(parseLines(said)).toEqual([
    { depth: 12, cp: 31, mate: null, pv: ["e2e4", "e7e5"] },
    { depth: 12, cp: null, mate: -3, pv: ["f2f3", "e7e5"] },
  ]);
});

test("leaves half the processors free", () => {
  expect([undefined, 1, 4, 32].map(poolSize)).toEqual([1, 1, 2, 4]);
});
