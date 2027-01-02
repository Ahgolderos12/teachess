import { describe, expect, it } from "vitest";

import { sealPosition } from "./components/BoardArrows";

const seal = (square: string, targets: string[], orientation: "white" | "black" = "white") =>
  sealPosition({ motif: "attack", square, targets }, orientation).map((v) => Math.round(v * 100) / 100);

describe("seal of a tactic", () => {
  it("goes on the top left corner of the piece", () => {
    expect(seal("d4", ["f3", "c2"])).toEqual([3.08, 4.08]);
    expect(seal("d4", ["c2"], "black")).toEqual([4.08, 3.08]);
  });

  it("leaves that corner to an arrow that goes through it", () => {
    expect(seal("h3", ["g4"])).toEqual([7.08, 5.92]);
  });

  it("stays inside the board, off a short arrow", () => {
    expect(seal("a1", ["a2"])).toEqual([0.92, 7.68]);
  });
});
