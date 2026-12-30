/**
 * Teachess' queen with a mortarboard, the Teacher and the brand. Drawn for a dark ground.
 * Where there is little room (round button, phone tab, favicon) use the crown alone.
 */
export function TeacherIcon() {
  return (
    <svg className="teacher-icon" viewBox="7 6 73 90" aria-hidden="true" focusable="false">
      <g className="icon-light">
        <path d="M32.3 7.7L56.4 8.7Q57.4 8.7 58.2 9.4L78 25.8Q79.2 27.6 77 28.3L72.9 29V23.9C66 18.7 55 14.3 45 14.2H38.9L37.3 18.6H36L37.2 16.7L31.1 10.4Q29.7 8 32.3 7.7z" />
        <path
          fillRule="evenodd"
          d="M21.7 55.6L12.4 37.7A5.8 5.8 0 1 1 20.1 31.4C24.5 31 28 29.4 31.3 27.3A5.9 5.9 0 1 1 41.6 26.6C44.5 32.2 50.5 33.8 55.3 30.9A5.7 5.7 0 1 1 62.7 37.6L54.4 55.6Q38 53.2 21.7 55.6zM24.2 50.9Q38 49.2 51.8 50.9L60.2 34.6A2.1 2.1 0 1 0 58.1 33.3C49 39.2 42 37 38.6 27.2A2.4 2.4 0 1 0 34.7 27.2C32 36 25.5 39 16.8 33.4A2.1 2.1 0 1 0 15.3 34.9z"
        />
        <path d="M23.5 62.9Q38 61.4 52.3 62.9C52.2 76 54.8 84 60 88.7H54.3C49.4 83 47.4 75 47.4 65.5Q38 64.7 28.6 65.5C28.6 75 27 83 22.4 88.7H16.6C21.2 84 23.8 76 23.5 62.9z" />
      </g>
      <g className="icon-gold">
        <path d="M45 14.2C55 14.3 66 18.7 72.9 23.9V36.5C74.4 40.5 75.2 45 75.2 48.5C75.2 52.5 67.4 52.5 67.4 48.5C67.4 45 68 41 69.3 37V25.5C63.5 20 54 15.6 45 14.2z" />
        <path d="M37.2 36.4L39.1 40.4L37.2 44.7L35.3 40.4z" />
        <path d="M22.6 56.7Q38 54.6 53.4 56.7A2.4 2.4 0 0 1 53.4 61.5Q38 59.9 22.6 61.5A2.4 2.4 0 0 1 22.6 56.7z" />
        <path d="M13.4 95.2C13.4 91.8 15.4 90.1 18 90Q38 89 58 90C62 90.2 64 92 64.1 95.2z" />
      </g>
    </svg>
  );
}

/** The minimised brand: the queen's crown. */
export function CrownIcon() {
  return (
    <svg className="teacher-icon" viewBox="7 6 48.4 34" aria-hidden="true" focusable="false">
      <g className="icon-light">
        <circle cx="11.4" cy="17.1" r="3.3" />
        <circle cx="31.2" cy="10.3" r="3.3" />
        <circle cx="51" cy="17.1" r="3.3" />
        <path
          fillRule="evenodd"
          d="M17.2 32.1L11.2 20L14.2 18.6C21 24.4 27 22.6 29.7 13H32.7C35.4 22.6 41.4 24.4 48.2 18.6L51.2 20L45.2 32.1Q31.2 30.2 17.2 32.1zM31.2 18.7L29.1 22.9L31.2 27L33.3 22.9z"
        />
      </g>
      <path
        className="icon-gold"
        d="M18.2 34.9Q31.2 33.5 44.2 34.9A2.2 2.2 0 0 1 44.2 39.3Q31.2 38.1 18.2 39.3A2.2 2.2 0 0 1 18.2 34.9z"
      />
    </svg>
  );
}
