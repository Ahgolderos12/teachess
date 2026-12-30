import { describe, expect, it } from "vitest";

import { material, materialLead, materialPeaks } from "./material";

describe("material", () => {
  it("is even at the start", () => {
    const start = material("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    expect(start.points).toEqual({ white: 39, black: 39 });
    expect(start.captured).toEqual({ white: [], black: [] });
  });

  it("lists what each side has captured", () => {
    // White took a knight and a pawn; Black took the queen.
    const m = material("r1bqkbnr/ppppppp1/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 9");
    expect(m.points).toEqual({ white: 30, black: 35 });
    expect(m.captured).toEqual({ white: ["n", "p"], black: ["q"] });
  });

  it("counts promoted pieces", () => {
    const m = material("4k3/8/8/8/8/8/8/QQ2K3 w - - 0 60");
    expect(m.points.white).toBe(18);
    expect(m.captured.black).not.toContain("q");
  });

  it("leaves out of the lead the trades that are halfway through", () => {
    const even = "4k3/8/8/8/8/8/8/R3K3 w - - 0 1";
    const up = "4k3/8/8/8/8/8/8/RN2K3 w - - 0 1";
    const queen = "4k3/8/8/8/8/8/8/QN2K3 w - - 0 1";
    const lead = materialLead([even, queen, up, up, up], "black");
    expect(lead).toEqual([-5, -8, -8, -8, -8]);
    expect(materialPeaks(lead)).toEqual({ best: null, worst: { ply: 1, points: -8 } });
    expect(materialPeaks([0, 0, 3, 3])).toEqual({ best: { ply: 2, points: 3 }, worst: null });
  });
});
