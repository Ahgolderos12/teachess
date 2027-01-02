import { describe, expect, it } from "vitest";

import { skillScale, weakestSkill } from "./skills";
import type { Skill } from "./types";

const areas = (...ratings: (number | null)[]) => ratings.map((rating) => ({ rating }) as Skill);

describe("skillScale", () => {
  it("keeps the player's rating half way up and every area inside", () => {
    const scale = skillScale(areas(1000, 1400, null), 1100);
    expect(scale(1100)).toBe(0.5);
    expect(scale(1400)).toBeLessThan(1);
    expect(scale(1400)).toBeGreaterThan(0.9);
  });

  it("does not blow up small differences", () => {
    expect(skillScale(areas(1110), 1100)(1110)).toBeCloseTo(0.525);
  });
});

it("weakestSkill skips the areas without data", () => {
  expect(weakestSkill(areas(1000, null, 900))?.rating).toBe(900);
  expect(weakestSkill(areas(null))).toBeUndefined();
});
