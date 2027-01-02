/**
 * The arrows that walk through moves, drawn: as characters (⏮ ◀ ▶ ⏭) an iPhone paints some of
 * them as emojis.
 */
const PATHS = {
  first: "M3 3h2v10H3zM13 3v10L5.5 8z",
  previous: "M11.5 3v10L4 8z",
  next: "M4.500 3v10L12 8z",
  last: "M11 3h2v10h-2zM3 3v10l7.500-5z",
};

export function StepIcon({ to }: { to: keyof typeof PATHS }) {
  return (
    <svg className="step-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[to]} />
    </svg>
  );
}
