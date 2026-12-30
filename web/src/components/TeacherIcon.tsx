/** Teachess' pawn with a mortarboard. Always on a dark ground, or in one ink on the gold tab. */
export function TeacherIcon({ size }: { size?: number }) {
  return (
    <svg
      className="teacher-icon"
      viewBox="11 11 49 60"
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <g className="teacher-icon-cap" strokeWidth="1.6" strokeLinejoin="round">
        <path d="M35.7 12.8L57.5 23.5L47.5 30.2A14.8 14.8 0 0 0 25.3 30L11.8 25.7z" />
        <path d="M16 27.5V36" strokeWidth="3" fill="none" />
        <path d="M14.8 36h2.5l1.7 7.5a3 2.7 0 0 1-6 0z" />
      </g>
      <g className="teacher-icon-pawn">
        <ellipse cx="36" cy="37.6" rx="10.9" ry="8.2" />
        <path d="M27.6 47q8.4 3.6 16.8 0a1.7 1.7 0 0 1 1.1 3.1l-2.3 1.3c.2 4.2 2.8 7.6 6.5 10.6H22.3c3.7-3 6.3-6.4 6.5-10.6l-2.3-1.3a1.7 1.7 0 0 1 1.1-3.1z" />
        <rect x="17.7" y="65" width="36.6" height="5.8" rx="2.9" />
      </g>
    </svg>
  );
}
