import type { BookExit, Classification, Color, ErrorClass, Phase, Platform, ResultRecord, SyncStatus, UserResult, TimeClass } from "./types";

export { openingName } from "./openingNames";

export const ERROR_CLASSES: ErrorClass[] = ["blunder", "mistake", "inaccuracy"];
export const PHASES: Phase[] = ["opening", "middlegame", "endgame"];

export const CLASS_LABELS: Record<Classification, string> = {
  ok: "correcta",
  inaccuracy: "imprecisión",
  mistake: "error",
  blunder: "error grave",
};

export const CLASS_PLURALS: Record<ErrorClass, string> = {
  inaccuracy: "Imprecisiones",
  mistake: "Errores",
  blunder: "Errores graves",
};

export const PHASE_LABELS: Record<Phase, string> = {
  opening: "Apertura",
  middlegame: "Medio juego",
  endgame: "Final",
};

export const RESULT_LABELS: Record<UserResult, string> = {
  win: "Victoria",
  loss: "Derrota",
  draw: "Tablas",
  unknown: "Sin terminar",
};

export const PLATFORM_LABELS: Record<Platform, string> = {
  chesscom: "Chess.com",
  lichess: "Lichess",
  pgn: "PGN",
};

export const TOOL_LABELS: Record<string, string> = {
  get_game_summary: "resumen de la partida",
  get_critical_moments: "momentos críticos",
  get_move: "jugada de la partida",
  evaluate_position: "Stockfish: posición",
  evaluate_move: "Stockfish: jugada",
  list_games: "tus partidas",
  get_player_diagnosis: "cómo juegas últimamente",
  get_player_memory: "lo que recuerdo de ti",
  save_player_thought: "mis notas",
  show_position: "la posición",
};

/** "2026-10-14T13:30:31+00:00" -> "14/10/2026". */
export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" });
}

const OBVIOUS_YEAR_MS = 300 * 86_400_000; // further back "24 dic" could be two different ones

/** "24 dic", with the year when it is not obvious. */
export function formatShortDate(iso: string, now: Date): string {
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const year = now.getTime() - date.getTime() < OBVIOUS_YEAR_MS ? undefined : "numeric";
  return date.toLocaleDateString("es-ES", { day: "numeric", month: "short", year });
}

const CLOCK = { hour: "2-digit", minute: "2-digit" } as const;

/**
 * When a game was played, as Notion writes dates: "Hoy, 14:20", "Ayer, 21:05", "24 dic, 14:20",
 * in the player's own time zone. A game known only by its day has no time.
 */
export function formatWhen(iso: string, now: Date): string {
  const dayOnly = iso.length === 10;
  const date = new Date(dayOnly ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000); // 23 and 25 hour days
  const day = days === 0 ? "Hoy" : days === 1 ? "Ayer" : formatShortDate(iso, now);
  return dayOnly ? day : `${day}, ${date.toLocaleTimeString("es-ES", CLOCK)}`;
}

/** The whole date, for a tooltip: "jueves, 24 de diciembre de 2026, 14:20". */
export function formatFullDate(iso: string): string {
  const dayOnly = iso.length === 10;
  const date = new Date(dayOnly ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const day = date.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return dayOnly ? day : `${day}, ${date.toLocaleTimeString("es-ES", CLOCK)}`;
}

/** "2026-12-31" -> "31 de diciembre". */
export function formatDay(iso: string | null): string {
  if (!iso) return "fecha desconocida";
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toLocaleDateString("es-ES", { day: "numeric", month: "long" });
}

/** PGN TimeControl -> "10+5", "3 min", "Diaria 3 días"… */
export function formatTimeControl(tc: string | null): string {
  if (!tc || tc === "-" || tc === "?") return "—";
  if (tc.includes("/")) {
    const days = Number(tc.split("/")[1]) / 86400; // "1/259200": three days for each move
    return days >= 1 ? `Diaria ${formatNumber(days, 0)} ${days === 1 ? "día" : "días"}` : "Diaria";
  }
  const [baseText, incrementText] = tc.split("+");
  const base = Number(baseText);
  const increment = Number(incrementText ?? 0);
  if (!Number.isFinite(base) || !Number.isFinite(increment)) return tc;
  const baseLabel = base >= 60 ? `${+(base / 60).toFixed(1)}` : `${base}s`;
  if (increment) return `${baseLabel}+${increment}`;
  return base >= 60 ? `${baseLabel} min` : baseLabel;
}

/** Speed of a PGN TimeControl, as `time_class` in src/teachess/patterns/facts.py; null if unknown. */
export function timeClassOf(tc: string | null): TimeClass | null {
  if (tc?.includes("/")) return "daily";
  const [, base, increment = "0"] = tc?.match(/^(\d+)(?:\+(\d+))?$/) ?? [];
  if (!base) return null;
  const estimate = Number(base) + 40 * Number(increment);
  return estimate < 180 ? "bullet" : estimate < 600 ? "blitz" : "rapid";
}

export function formatAcpl(acpl: number | null | undefined): string {
  return acpl === null || acpl === undefined ? "—" : String(Math.round(acpl));
}

export function formatPct(value: number): string {
  return `${value.toLocaleString("es-ES", { maximumFractionDigits: 1 })} %`;
}

/** Share of games won, not of points: a draw is not half a win here. */
export function winPct({ wins, games }: Pick<ResultRecord, "wins" | "games">): number {
  return games ? Math.round((100 * wins) / games) : 0;
}

/** Split a UCI move into board squares for arrows: "e2e4" -> ["e2", "e4"]. */
export function uciSquares(uci: string | null | undefined): [string, string] | null {
  if (!uci || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  return [uci.slice(0, 2), uci.slice(2, 4)];
}

/** Share of the evaluation bar for White (0-100), clamped so both sides stay visible. */
export function evalBarShare(whiteWinPct: number): number {
  return Math.min(97, Math.max(3, whiteWinPct));
}

/** Scroll `container` so `element` is visible, without scrolling the page itself. */
export function scrollWithin(container: HTMLElement | null, element: HTMLElement | null): void {
  if (!container || !element) return;
  const box = container.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  const top = rect.top - box.top + container.scrollTop;
  const bottom = top + rect.height;
  if (top < container.scrollTop) container.scrollTop = top;
  else if (bottom > container.scrollTop + container.clientHeight) {
    container.scrollTop = bottom - container.clientHeight;
  }
}

export const TIME_CLASS_LABELS: Record<string, string> = {
  bullet: "Bala",
  blitz: "Blitz",
  rapid: "Rápidas",
  daily: "Diarias",
};

export const TERMINATION_LABELS: Record<string, string> = {
  checkmate: "jaque mate",
  resignation: "abandono",
  time: "tiempo",
  abandoned: "partida abandonada",
  agreement: "acuerdo",
  repetition: "repetición",
  stalemate: "ahogado",
  insufficient: "material insuficiente",
  other: "otro motivo",
};

export const COLOR_LABELS: Record<"white" | "black", string> = { white: "Blancas", black: "Negras" };

/** Number with Spanish formatting, or a dash when missing. */
export function formatNumber(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("es-ES", { maximumFractionDigits: digits });
}

/** Moving average over the last `size` values, skipping nulls. */
export function movingAverage(values: (number | null)[], size: number): (number | null)[] {
  return values.map((_, index) => {
    const window = values.slice(Math.max(0, index - size + 1), index + 1).filter(
      (v): v is number => v !== null,
    );
    return window.length ? window.reduce((a, b) => a + b, 0) / window.length : null;
  });
}

/** Marker in the move list: "Con 6... h6 te sales del libro". */
export function bookExitLabel(book: BookExit, move: { label: string; san: string }): string {
  const who = book.exit_by_user ? "te sales" : "tu rival se sale";
  return `Con ${move.label}${move.san} ${who} del libro`;
}

const SHOWN_ALTERNATIVES = 4;

/** What the book had instead. Leaving it is not a mistake, so the text does not say so. */
export function bookExitText(book: BookExit): string {
  const who = book.exit_by_user ? "Te sales" : "Tu rival se sale";
  const known = book.alternatives.slice(0, SHOWN_ALTERNATIVES);
  if (known.length === 0) return `${who} del libro: la línea conocida acababa aquí.`;
  const list = new Intl.ListFormat("es", { type: "disjunction" }).format(known);
  return `${who} del libro de aperturas. Lo conocido era ${list}.`;
}

/** How the player stood before a move, from their win probability (0-100). */
export function standing(winPct: number): string {
  if (winPct >= 75) return "ibas ganando";
  if (winPct >= 57) return "estabas mejor";
  if (winPct > 43) return "la partida estaba igualada";
  if (winPct > 25) return "estabas algo peor";
  return "estabas perdiendo";
}

/** The piece on a square, as in the FEN ("N" white, "n" black); null if it is empty. */
export function pieceAt(fen: string, square: string): string | null {
  const row = fen.split(" ")[0]!.split("/")[8 - Number(square[1])] ?? "";
  const piece = row.replace(/\d/g, (n) => " ".repeat(Number(n)))[square.charCodeAt(0) - 97];
  return piece && piece !== " " ? piece : null;
}

export function sideToMove(fen: string): "w" | "b" {
  return fen.split(" ")[1] === "b" ? "b" : "w";
}

export function colorToMove(fen: string): Color {
  return sideToMove(fen) === "b" ? "black" : "white";
}

/** The moves of a line one by one, numbered as in `lineText`. */
export function lineSteps(fen: string, sans: string[]): { label: string; color: Color }[] {
  let black = sideToMove(fen) === "b";
  let number = Number(fen.split(" ")[5] ?? 1);
  return sans.map((san, index) => {
    const prefix = !black ? `${number}. ` : index === 0 ? `${number}... ` : "";
    const color: Color = black ? "black" : "white";
    if (black) number += 1;
    black = !black;
    return { label: `${prefix}${san}`, color };
  });
}

/** Numbered SAN line from a position: "20... Qd6 21. Qxd6 Bxd6". */
export function lineText(fen: string, sans: string[]): string {
  return lineSteps(fen, sans)
    .map((move) => move.label)
    .join(" ");
}

/**
 * Changes whenever the sync job moves on or another game is refined. Null until the first answer
 * of the server. `every`: with a long queue, only after that many games (lists of all the games
 * are too much to ask for again after each one).
 */
export function syncProgressKey(sync: SyncStatus | null, every = 1): string | null {
  if (!sync) return null;
  const job = sync.job ? `${sync.job.id}:${sync.job.status}:${sync.job.current}` : "";
  const left = sync.refining > every ? Math.ceil(sync.refining / every) * every : sync.refining;
  const older = sync.history === null ? "" : `+${Math.floor(sync.history / 100)}`;
  return (left ? `${job}:${left}` : job) + older;
}

const RUNNING_POLL_MS = 1_500;
const IDLE_POLL_MS = 60_000;

/** Time until the next sync poll; an idle page wakes up just after the next scheduled sync. */
export function nextSyncPollMs(sync: SyncStatus | null, nowSeconds: number): number {
  const status = sync?.job?.status;
  if (status === "running" || status === "queued" || sync?.refining || typeof sync?.history === "number") {
    return RUNNING_POLL_MS;
  }
  if (!sync?.next_run_at) return IDLE_POLL_MS;
  const untilNextRun = (sync.next_run_at - nowSeconds) * 1000 + 500;
  return Math.min(IDLE_POLL_MS, Math.max(RUNNING_POLL_MS, untilNextRun));
}
