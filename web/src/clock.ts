import type { Color, GameMove } from "./types";

/** "600+5" -> 600 s and 5 s; null when the pace has no clock per game (daily). */
export function parseClock(timeControl: string | null): { base: number; increment: number } | null {
  const match = /^(\d+)(?:\+(\d+))?$/.exec(timeControl?.trim() ?? "");
  return match && { base: Number(match[1]), increment: Number(match[2] ?? 0) };
}

/** Time each side has left once `ply` half-moves are played; null without clocks in the game. */
export function clocksAt(
  moves: GameMove[],
  ply: number,
  timeControl: string | null,
): Record<Color, number | null> | null {
  if (!moves.some((m) => m.clock_seconds !== null)) return null;
  const base = parseClock(timeControl)?.base ?? null;
  const left = (color: Color) =>
    moves.filter((m) => m.ply <= ply && m.color === color && m.clock_seconds !== null).at(-1)
      ?.clock_seconds ?? base;
  return { white: left("white"), black: left("black") };
}

/** Seconds a move took, from the mover's clock before and after it. */
export function secondsSpent(moves: GameMove[], ply: number, timeControl: string | null): number | null {
  const pace = parseClock(timeControl);
  const move = moves[ply - 1];
  if (!pace || !move || move.clock_seconds === null) return null;
  const previous = ply > 2 ? moves[ply - 3]!.clock_seconds : pace.base;
  if (previous === null) return null;
  return Math.max(0, previous - move.clock_seconds + pace.increment);
}

/** 607 -> "10:07"; from one hour, "1:02:05". */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`;
}

/** Thinking time in words: "8 s", "1 min 20 s". */
export function formatThinking(seconds: number): string {
  const total = Math.round(seconds);
  if (total < 60) return `${total} s`;
  const rest = total % 60;
  return `${Math.floor(total / 60)} min${rest ? ` ${rest} s` : ""}`;
}
