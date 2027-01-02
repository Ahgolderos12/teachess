import type { Color, GameRow, Outcome, PlayerStats, TimeClass } from "./types";

type Timeline = PlayerStats["timeline"]; // oldest first

const DAY_MS = 86_400_000;
const CURVE_DAYS = 365;
const CHANGE_DAYS = 30;
const FORM_GAMES = 30; // enough to tell form from luck
const MIN_ESTIMATE = 5;
const MIN_STREAK = 3;

/** Local day of a game, "2027-01-01"; null without a date. */
export function localDay(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(date.getTime()) ? null : dayKey(date);
}

const dayKey = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");

const dayMs = (day: string) => new Date(`${day}T12:00`).getTime();

export interface RatingPoint {
  day: string;
  rating: number; // after the last game of that day
  at: number; // 0-1, position in time
}

/** Rating at the end of each day with games, in the year up to the latest one. */
export const ratingCurve = (timeline: Timeline, timeClass: TimeClass): RatingPoint[] =>
  dailyCurve(timeline.filter((g) => g.time_class === timeClass).map((g) => [g.played_at, g.rating]));

/** The same with the estimated rating: after each game, the average of the last `FORM_GAMES`. */
export function estimateCurve(timeline: Timeline, timeClass: TimeClass): RatingPoint[] {
  const games = timeline.filter((g) => g.time_class === timeClass && g.game_rating !== null);
  return dailyCurve(games.map((g, i) => [g.played_at, estimate(games.slice(Math.max(0, i + 1 - FORM_GAMES), i + 1))]));
}

function estimate(games: Timeline): number | null {
  const values = games.flatMap((g) => g.game_rating ?? []);
  return values.length < MIN_ESTIMATE ? null : Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

function dailyCurve(games: [playedAt: string | null, rating: number | null][]): RatingPoint[] {
  const byDay = new Map<string, number>();
  for (const [playedAt, rating] of games) {
    const day = localDay(playedAt);
    if (day && rating !== null) byDay.set(day, rating);
  }
  const days = [...byDay].sort(([a], [b]) => a.localeCompare(b));
  const last = days.at(-1);
  if (!last) return [];
  const end = dayMs(last[0]);
  const shown = days.filter(([day]) => end - dayMs(day) <= CURVE_DAYS * DAY_MS);
  const start = dayMs(shown[0]![0]);
  return shown.map(([day, rating]) => ({ day, rating, at: end === start ? 1 : (dayMs(day) - start) / (end - start) }));
}

export interface Form {
  games: Timeline; // oldest first
  wins: number;
  draws: number;
  losses: number;
  accuracy: number | null;
  estimate: number | null; // rating the moves were worth, on average
  streak: [from: number, to: number] | null; // the longest run of wins, from `MIN_STREAK` on
}

/** How the player has been doing in the latest games of a time class. */
export function recentForm(timeline: Timeline, timeClass: TimeClass): Form {
  const ofClass = timeline.filter((g) => g.time_class === timeClass);
  const games = ofClass.slice(-FORM_GAMES);
  const count = (outcome: Outcome) => games.filter((g) => g.outcome === outcome).length;
  const accuracies = games.flatMap((g) => g.accuracy ?? []);
  let streak: Form["streak"] = null;
  let from = 0;
  games.forEach((g, i) => {
    if (g.outcome !== "win") from = i + 1;
    else if (i - from + 1 >= (streak ? streak[1] - streak[0] + 1 : MIN_STREAK)) streak = [from, i];
  });
  return {
    games,
    wins: count("win"),
    draws: count("draw"),
    losses: count("loss"),
    accuracy: accuracies.length ? accuracies.reduce((a, b) => a + b, 0) / accuracies.length : null,
    // The same games as the last point of `estimateCurve`.
    estimate: estimate(ofClass.filter((g) => g.game_rating !== null).slice(-FORM_GAMES)),
    streak,
  };
}

/** Rating points won or lost in the last 30 days; null if nothing was played or there is nothing before. */
export function monthChange(curve: RatingPoint[], now: Date): number | null {
  const from = now.getTime() - CHANGE_DAYS * DAY_MS;
  const recent = curve.filter((p) => dayMs(p.day) >= from);
  const before = curve.filter((p) => dayMs(p.day) < from).at(-1);
  return recent.length && before ? recent.at(-1)!.rating - before.rating : null;
}

export interface ActivityDay {
  day: string;
  games: number;
}

/** Games per day in whole weeks from Monday, this week last; days to come are left out. */
export function activity(timeline: Timeline, now: Date, weeks: number): ActivityDay[][] {
  const games = new Map<string, number>();
  for (const { played_at } of timeline) {
    const day = localDay(played_at);
    if (day) games.set(day, (games.get(day) ?? 0) + 1);
  }
  const today = dayKey(now);
  const monday = now.getDate() - ((now.getDay() + 6) % 7);
  return Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (_, day) =>
      dayKey(new Date(now.getFullYear(), now.getMonth(), monday - 7 * (weeks - 1 - week) + day)),
    )
      .filter((day) => day <= today)
      .map((day) => ({ day, games: games.get(day) ?? 0 })),
  );
}

/** Shade of a day, 0 (none) to 4, from how busy the busiest one was. */
export const activityLevel = (games: number, most: number) =>
  games === 0 ? 0 : Math.max(1, Math.ceil((games / most) * 4));

/** The openings most played with each colour. */
export function mainOpenings(openings: PlayerStats["openings"], each: number): PlayerStats["openings"] {
  const most = (color: Color) =>
    openings.filter((o) => o.color === color).sort((a, b) => b.games - a.games).slice(0, each);
  return [...most("white"), ...most("black")];
}

/** The newest games, without the casual ones if the player does not want them counted. */
export const latestGames = (games: GameRow[], limit: number): GameRow[] =>
  games
    .filter((g) => g.counted !== false)
    .sort((a, b) => b.sort_date.localeCompare(a.sort_date) || b.id - a.id)
    .slice(0, limit);
