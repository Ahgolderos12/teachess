import type { Color, GameRow, Outcome, PlayerStats, TimeClass } from "./types";

type Timeline = PlayerStats["timeline"]; // oldest first

export const FORM_GAMES = 30; // enough to tell form from luck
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

export interface RatingPoint {
  game: Timeline[number];
  rating: number; // after that game
  at: number; // 0-1, position among the games shown
}

const ofTimeClass = (timeline: Timeline, timeClass: TimeClass) => timeline.filter((g) => g.time_class === timeClass);

/** Rating after each of the latest games. By games and not by dates: months without playing say nothing. */
export const ratingCurve = (timeline: Timeline, timeClass: TimeClass): RatingPoint[] =>
  latestPoints(ofTimeClass(timeline, timeClass), (game) => game.rating);

/** The same with the estimated rating: after each game, the average of the last `FORM_GAMES`. */
export function estimateCurve(timeline: Timeline, timeClass: TimeClass): RatingPoint[] {
  const games = ofTimeClass(timeline, timeClass);
  return latestPoints(games, (_, i) => recentEstimate(games.slice(0, i + 1)));
}

function latestPoints(games: Timeline, rate: (game: Timeline[number], index: number) => number | null): RatingPoint[] {
  const first = Math.max(0, games.length - FORM_GAMES);
  const last = Math.max(1, games.length - 1 - first);
  return games.slice(first).flatMap((game, i) => {
    const rating = rate(game, first + i);
    return rating === null ? [] : [{ game, rating, at: i / last }];
  });
}

const recentEstimate = (games: Timeline) => estimate(games.filter((g) => g.game_rating !== null).slice(-FORM_GAMES));

function estimate(games: Timeline): number | null {
  const values = games.flatMap((g) => g.game_rating ?? []);
  return values.length < MIN_ESTIMATE ? null : Math.round(values.reduce((a, b) => a + b, 0) / values.length);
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
  const ofClass = ofTimeClass(timeline, timeClass);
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
    estimate: recentEstimate(ofClass),
    streak,
  };
}

/** Rating points won or lost in the games of `recentForm`; null if there is no game before them. */
export function formChange(timeline: Timeline, timeClass: TimeClass): number | null {
  const games = ofTimeClass(timeline, timeClass).filter((g) => g.rating !== null);
  const before = games.at(-FORM_GAMES - 1);
  return before ? games.at(-1)!.rating! - before.rating! : null;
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
