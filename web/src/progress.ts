import { Chess } from "chess.js";

import { formatNumber, openingName } from "./format";
import type { Badge, Color, Finding, PlayerStats } from "./types";

/** The move that shows a pattern, ready for a small board. */
export interface Example {
  gameId: number;
  ply: number;
  move: string; // "32.Qb3"
  opponent: string;
  color: Color;
  fen: string; // after the move
  uci: string;
  badge: Badge;
  before: number; // win probability
  after: number;
}

/** One example per finding; the same game is not shown twice if another one will do. */
export function findingExamples(findings: Finding[]): (Example | null)[] {
  const used = new Set<number>();
  return findings.map(({ evidence }) => {
    const candidates = evidence.filter((e) => e.move && e.fen_before);
    const chosen = candidates.find((e) => !used.has(e.game_id)) ?? candidates[0];
    const parts = chosen?.move?.match(/^(\d+)(\.+)(.+)$/);
    if (!chosen || !parts) return null;
    used.add(chosen.game_id);
    const played = new Chess(chosen.fen_before).move(parts[3]!);
    const after = chosen.win_after_pct ?? 0;
    return {
      gameId: chosen.game_id,
      ply: Number(parts[1]) * 2 - (parts[2] === "." ? 1 : 0),
      move: chosen.move!,
      opponent: chosen.opponent,
      color: chosen.user_color,
      fen: played.after,
      uci: played.lan,
      badge: chosen.classification === "blunder" || chosen.classification === "mistake" ? chosen.classification : "inaccuracy",
      before: Math.round(after + (chosen.win_loss_pct ?? 0)),
      after: Math.round(after),
    };
  });
}

export const examplePath = (example: Example) => `/games/${example.gameId}?ply=${example.ply}`;

export const findingCost = ({ points_lost, games_affected }: Finding) =>
  `${formatNumber(points_lost)} ${points_lost === 1 ? "punto perdido" : "puntos perdidos"} en ${games_affected} ${games_affected === 1 ? "partida" : "partidas"}`;

/** The summary of a pattern, with the openings it lists named as in the rest of the web. */
export function findingText(summary: string): string {
  return summary
    .replace(/(\p{Lu}[^,:()]*?) (con (?:blancas|negras) \()/gu, (_, name: string, rest: string) => `${openingName(name)} ${rest}`)
    .replaceAll(" %", "\u00a0%");
}

const FEWEST = 10; // fewer games on each side say nothing

export interface Change {
  now: number;
  before: number;
}

/**
 * The recent games, the same ones the patterns look at, next to as many just before them;
 * null without enough games.
 */
export function recentChange({ timeline, recent_games }: Pick<PlayerStats, "timeline" | "recent_games">) {
  const analysed = timeline.filter((g) => g.accuracy !== null);
  const games = Math.min(recent_games, Math.floor(analysed.length / 2));
  if (games < FEWEST) return null;
  const now = analysed.slice(-games);
  const before = analysed.slice(-2 * games, -games);
  const compare = (value: (g: (typeof analysed)[number]) => number): Change => ({
    now: average(now.map(value)),
    before: average(before.map(value)),
  });
  return {
    games,
    accuracy: compare((g) => g.accuracy ?? 0),
    errors: compare((g) => g.blunders ?? 0),
  };
}

const average = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
