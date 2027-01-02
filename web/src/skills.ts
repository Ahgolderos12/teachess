import type { Skill } from "./types";

const MIN_SPAN = 200; // rating points above and below the player's own, at least

/** Height (0-1) of a rating in the bars. The player's own is always half way up. */
export function skillScale(areas: Skill[], own: number): (rating: number) => number {
  const furthest = Math.max(0, ...areas.map((a) => (a.rating === null ? 0 : Math.abs(a.rating - own))));
  const span = Math.max(MIN_SPAN, furthest * 1.15);
  return (rating) => (rating - own + span) / (2 * span);
}

/** The area with the lowest rating; undefined if none has one. */
export const weakestSkill = (areas: Skill[]): Skill | undefined =>
  areas.filter((a) => a.rating !== null).sort((a, b) => a.rating! - b.rating!)[0];
