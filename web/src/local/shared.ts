/**
 * Whether this page is the one that opens a shared game (`/partida/#…`). The whole game comes
 * after the `#`, which never reaches the server. Its Teachess is another one, empty and without
 * memory: whoever opens the link keeps their own games as they were.
 */
export const SHARED =
  import.meta.env.MODE === "browser" && window.location.pathname.startsWith(`${import.meta.env.BASE_URL}partida`);
