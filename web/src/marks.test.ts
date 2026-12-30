import { describe, expect, it } from "vitest";

import { BEST_ARROW, drawableMarks, drawAnswer, drawMarks, PLAYED_ARROW } from "./marks";
import type { Explanation, ExplanationMarks } from "./types";

const HANGING: ExplanationMarks = {
  position: "after",
  fen: "4k3/1p3ppp/p7/1N6/8/8/PP3PPP/4K3 b - - 1 1",
  path: "",
  arrows: [{ from: "a6", to: "b5", role: "reply" }],
  squares: [{ square: "b5", role: "target" }],
};

const explain = (changes: Partial<Explanation> = {}): Explanation => ({
  reason: "hangs_moved_piece",
  text: "Deja el caballo de b5 sin defensa: lo aprovecha axb5.",
  line: "1... axb5",
  moves: 1,
  reveals_best: false,
  marks: HANGING,
  ...changes,
});

describe("explanation marks", () => {
  it("draws the reply in red and rings the piece that falls", () => {
    const { arrows, squareStyles } = drawMarks(HANGING, false);
    expect(arrows).toEqual([{ startSquare: "a6", endSquare: "b5", color: PLAYED_ARROW }]);
    expect(Object.keys(squareStyles)).toEqual(["b5"]);
    expect(squareStyles.b5!.boxShadow).toContain(PLAYED_ARROW);
  });

  it("shows a missed chance in green", () => {
    const { arrows, squareStyles } = drawMarks(
      { ...HANGING, position: "before", arrows: [{ from: "a6", to: "b5", role: "best" }] },
      true,
    );
    expect(arrows[0]!.color).toBe(BEST_ARROW);
    expect(squareStyles.b5!.boxShadow).toContain(BEST_ARROW);
  });

  it("draws nothing when no motive was found", () => {
    expect(drawableMarks(explain({ reason: "positional" }))).toBeNull();
    expect(drawableMarks(null)).toBeNull();
    expect(drawableMarks(explain())).toBe(HANGING);
  });

  it("only draws on a tried move what belongs to that board and spoils nothing", () => {
    expect(drawAnswer(explain())?.arrows).toHaveLength(1);
    expect(drawAnswer(explain({ reveals_best: true }))).toBeNull();
    expect(drawAnswer(explain({ marks: { ...HANGING, position: "line" } }))).toBeNull();
  });
});
