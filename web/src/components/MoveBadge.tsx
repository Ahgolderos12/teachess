import { BADGES } from "../badges";
import type { Badge } from "../types";

/** Round icon that sums up the engine's verdict on a move, as on chess sites. */
export function MoveBadge({ badge, size = 18 }: { badge: Badge; size?: number }) {
  const { label, color, glyph, path } = BADGES[badge];
  return (
    <svg className="move-badge" viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx="12" cy="12" r="12" fill={color} />
      {path ? (
        <path d={path} fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <text x="12" y="17" textAnchor="middle" fontSize="14.5" fontWeight="800" fill="#fff" letterSpacing="-0.5">
          {glyph}
        </text>
      )}
    </svg>
  );
}
