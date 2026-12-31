import type { JSX } from "react";

import type { Motif } from "../types";

const LINE = { fill: "none", stroke: "#fff", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const SWORD = (
  <>
    <path d="M12 3l2.2 3v8h-4.4V6z" fill="#fff" />
    <path d="M7.5 15h9M12 15v5.5" {...LINE} />
  </>
);

/** On a 24×24 grid. */
const GLYPHS: Record<Motif, JSX.Element> = {
  // Crown: the king is about to fall.
  mate: <path d="M4 8l4 4 4-6 4 6 4-4-1.6 10H5.6z" fill="#fff" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />,
  fork: <path d="M8 3.5v5.2a4 4 0 0 0 8 0V3.5M12 3.5V20.5" {...LINE} strokeWidth={2.4} />,
  attack: SWORD,
  defender: SWORD,
  // Torch: the line that was covered.
  discovered: (
    <g transform="rotate(-45 12 12)">
      <path d="M14 8h3l3.5-2.5v13L17 16h-3z" fill="#fff" />
      <path d="M3.5 9.5H14v5H3.5z" fill="#1f4fa3" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
    </g>
  ),
  pin: (
    <g transform="rotate(35 12 12)">
      <path d="M8 3.5h8l-1.3 2v4.2L18 13H6l3.3-3.3V5.5z" fill="#fff" />
      <path d="M12 13v7.5" {...LINE} />
    </g>
  ),
  // Two pieces on the same stick.
  skewer: (
    <>
      <path d="M4 20L20 4" {...LINE} />
      <circle cx="9.2" cy="14.8" r="3.2" fill="#fff" />
      <circle cx="15" cy="9" r="3.2" fill="#fff" />
    </>
  ),
  // Cage.
  trapped: <path d="M5 20V10a7 7 0 0 1 14 0v10zM9.7 4.5V20M14.3 4.5V20" {...LINE} />,
};

/** What an arrow of the board shows, drawn in white to go on its colour. */
export function MotifGlyph({ motif }: { motif: Motif }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {GLYPHS[motif]}
    </svg>
  );
}
