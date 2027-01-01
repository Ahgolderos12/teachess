const PATHS = {
  today: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4M12 8a4 4 0 1 0 .01 0z",
  games: "M4 4h16v16H4zM12 4v16M4 12h16M4 8h8M12 16h8M8 12v8M16 4v8",
  openings: "M12 6.5C10 5 7 4.5 3.5 4.5v13c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2v-13c-3.5 0-6.5.5-8.5 2zM12 6.5v13",
  progress: "M4 20h16M5 15l4.5-5 3.5 3L19.5 5M15 5h4.5v4.5",
  account: "M12 4a4 4 0 1 0 .01 0zM4.5 20c.8-4 3.8-6 7.5-6s6.7 2 7.5 6",
  settings: "M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 .01 0zM8 14.5a2.5 2.5 0 1 0 .01 0z",
  feedback: "M4 5h16v11.5h-8.5L7 20v-3.5H4zM8 9h8M8 12.5h5",
  collapse: "M4 4.5h16v15H4zM9.5 4.5v15M16 9l-3 3 3 3",
  expand: "M4 4.5h16v15H4zM9.5 4.5v15M13 9l3 3-3 3",
};

export function NavIcon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
