import type { JSX } from "react";

import type { Motif } from "../types";

const LINE = { fill: "none", stroke: "currentColor", strokeWidth: 2.3, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const SIGHT = (
  <>
    <circle cx="12" cy="12" r="6.2" {...LINE} />
    <circle cx="12" cy="12" r="2.3" fill="currentColor" />
    <path d="M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5" {...LINE} />
  </>
);

/** On a 24×24 grid, in one colour; `glyph-gap` parts take the colour of the ground. */
const GLYPHS: Record<Motif, JSX.Element> = {
  // The crown of Teachess' queen.
  mate: (
    <g fill="currentColor">
      <circle cx="12" cy="3.6" r="1.9" />
      <circle cx="2.8" cy="7.2" r="1.9" />
      <circle cx="21.2" cy="7.2" r="1.9" />
      <path
        fillRule="evenodd"
        d="M4.6 17.2L2.6 9.4Q8.4 11.6 11 5.6H13Q15.6 11.6 21.4 9.4L19.4 17.2Q12 15.6 4.6 17.2zM12 8.6L10.7 11.5L12 14L13.3 11.5z"
      />
      <path d="M5.2 20.3Q12 18.9 18.8 20.3" {...LINE} />
    </g>
  ),
  // One piece, two targets.
  fork: (
    <>
      <path d="M12 20v-6.5M12 13.5L5.5 7M12 13.5L18.5 7" {...LINE} />
      <g fill="currentColor">
        <circle cx="5" cy="6.5" r="3" />
        <circle cx="19" cy="6.5" r="3" />
        <circle cx="12" cy="19.5" r="2.6" />
      </g>
    </>
  ),
  attack: SIGHT,
  defender: SIGHT,
  // An eye: the line that opens.
  discovered: (
    <>
      <path d="M2.5 12.5Q12 2.5 21.5 12.5Q12 22.5 2.5 12.5z" {...LINE} />
      <circle cx="12" cy="12.5" r="3.2" fill="currentColor" />
    </>
  ),
  // A padlock: the piece that cannot move.
  pin: (
    <>
      <path d="M7.5 11V8a4.5 4.5 0 0 1 9 0v3" {...LINE} />
      <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5" fill="currentColor" />
      <circle className="glyph-gap" cx="12" cy="15.7" r="1.8" />
    </>
  ),
  // Two pieces on the same stick, the one behind hollow.
  skewer: (
    <>
      <path d="M3 21L21 3" {...LINE} />
      <circle cx="8.7" cy="15.3" r="3.4" fill="currentColor" />
      <circle className="glyph-gap" cx="15.8" cy="8.2" r="3.4" stroke="currentColor" strokeWidth="2.2" />
    </>
  ),
  // Cage.
  trapped: <path d="M4 4.5h16M4 19.5h16M6.5 4.5v15M12 4.5v15M17.5 4.5v15" {...LINE} />,
};

/** What a tactic is, for its seal on the board. */
export function MotifGlyph({ motif }: { motif: Motif }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {GLYPHS[motif]}
    </svg>
  );
}
