import type { ReactNode } from "react";

import type { SkillKey } from "../types";

/** Two tones, like the crown: dark green and gold. */
const DRAWINGS: Record<SkillKey, ReactNode> = {
  openings: (
    <>
      <path className="skill-gold" d="M3 24.5V8l13 2.5L29 8v16.5L16 27.5z" />
      <path d="M5 6c4-.8 8 0 10.2 2v16C13 22 9 21.2 5 22zM27 6c-4-.8-8 0-10.2 2v16c2.2-2 6.2-2.8 10.2-2z" />
    </>
  ),
  // A pawn knocked over.
  blunders: (
    <>
      <path
        transform="rotate(68 16 17)"
        d="M16 2a5 5 0 0 1 3.1 8.9h2v2.6h-2.1c.3 4.5 1.500 7 4 9.5v4H9v-4c2.5-2.5 3.7-5 4-9.5h-2.1v-2.6h2A5 5 0 0 1 16 2z"
      />
      <path className="skill-gold" d="M3 26.5h26v3.5H3z" />
    </>
  ),
  tactics: (
    <>
      <path d="M4 10h7.2a3.6 3.6 0 1 1 6.6 0H25v7.2a3.6 3.6 0 1 1 0 6.6V29H4v-6.2a3.4 3.4 0 1 0 0-6.2z" />
      <circle className="skill-gold" cx="15.5" cy="19.5" r="3.2" />
    </>
  ),
  conversion: (
    <>
      <path d="M4 9.5l6.5 5L16 5l5.5 9.5 6.5-5L25.5 22h-19z" />
      <path className="skill-gold" d="M6.5 24h19v4h-19z" />
    </>
  ),
  clock: (
    <>
      <path className="skill-gold" d="M9 7h14c0 5-4.5 6.5-4.5 9S23 20 23 25H9c0-5 4.5-6.5 4.5-9S9 12 9 7z" />
      <path d="M6.5 3h19v4h-19zM6.5 25h19v4h-19z" />
    </>
  ),
};

export const SkillIcon = ({ name }: { name: SkillKey }) => (
  <svg className="skill-icon" viewBox="0 0 32 32" aria-hidden="true">
    {DRAWINGS[name]}
  </svg>
);
