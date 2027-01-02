import type { Badge, Color, GameMove } from "./types";

interface BadgeInfo {
  label: string;
  meaning: string; // the criterion, in one sentence
  color: string;
  glyph?: string;
  path?: string; // drawn on a 24×24 grid when there is no glyph
}

/** From best to worst. The API decides the badge; this is only how it looks and reads. */
export const BADGES: Record<Badge, BadgeInfo> = {
  brilliant: {
    label: "Brillante",
    meaning: "Un sacrificio de material que funciona.",
    color: "#138a86",
    glyph: "!!",
  },
  great: {
    label: "Genial",
    meaning: "La única buena, o la que mejor castiga un error del rival.",
    color: "#3f6fa8",
    glyph: "!",
  },
  tricky: {
    label: "Astuta",
    meaning: "No era la mejor, pero plantea un problema con una sola buena respuesta.",
    color: "#7d56a8",
    glyph: "!?",
  },
  best: {
    label: "Mejor jugada",
    meaning: "La que elige Stockfish.",
    color: "#155443",
    path: "M12 5.2l2 4.5 4.8.5-3.6 3.2 1 4.8-4.2-2.5-4.2 2.5 1-4.8-3.6-3.2 4.8-.5z",
  },
  excellent: {
    label: "Excelente",
    meaning: "Prácticamente igual de buena que la mejor.",
    color: "#4a8a4f",
    path: "M7 18v-7M10.5 18h5.4l1.8-6.5h-4.4l.6-4.5-3.4 4.6z",
  },
  good: {
    label: "Buena",
    meaning: "Pierde algo, pero menos de 5 puntos de probabilidad de ganar.",
    color: "#7a955f",
    path: "M6.5 12.5l3.7 3.7 7.3-8",
  },
  book: {
    label: "De libro",
    meaning: "Una jugada de apertura conocida.",
    color: "#8a6a4a",
    path: "M12 8c-1.6-1.3-3.6-1.6-6-1.5v9.5c2.4-.1 4.4.2 6 1.5 1.6-1.3 3.6-1.6 6-1.5V6.5c-2.4-.1-4.4.2-6 1.5zM12 8v9.5",
  },
  forced: {
    label: "Forzada",
    meaning: "Era la única jugada legal.",
    color: "#7d8882",
    path: "M6 12h11M12.5 7.5L17 12l-4.5 4.5",
  },
  inaccuracy: {
    label: "Imprecisión",
    meaning: "Pierde entre 5 y 10 puntos de probabilidad de ganar.",
    color: "#c79200",
    glyph: "?!",
  },
  mistake: {
    label: "Error",
    meaning: "Pierde entre 10 y 20 puntos de probabilidad de ganar.",
    color: "#d9691c",
    glyph: "?",
  },
  miss: {
    label: "Oportunidad perdida",
    meaning: "Tu rival acababa de fallar y no se castigó.",
    color: "#b0405f",
    path: "M8 8l8 8M16 8l-8 8",
  },
  blunder: {
    label: "Error grave",
    meaning: "Pierde 20 puntos o más de probabilidad de ganar.",
    color: "#c8371e",
    glyph: "??",
  },
};

export const BADGE_ORDER = Object.keys(BADGES) as Badge[];

/** Half-moves of a side with one badge, in order. */
export function badgePlies(moves: GameMove[], color: Color, badge: Badge): number[] {
  return moves.filter((m) => m.color === color && m.analysis?.badge === badge).map((m) => m.ply);
}

/**
 * Top-left corner (in % of the board) of a badge pinned to a square's top-right corner,
 * kept inside the board on the edges. `clear`, for small boards: mostly out of the square, and
 * of the board if need be, so that the piece can be told.
 */
export function badgePosition(
  square: string,
  orientation: Color,
  size: number,
  clear = false,
): { left: number; top: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const column = orientation === "white" ? file : 7 - file;
  const row = orientation === "white" ? 7 - rank : rank;
  if (clear) return { left: (column + 1) * 12.5 - size * 0.4, top: row * 12.5 - size * 0.6 };
  const clamp = (value: number) => Math.min(100 - size, Math.max(0, value));
  return { left: clamp((column + 1) * 12.5 - size * 0.65), top: clamp(row * 12.5 - size * 0.35) };
}
