import { localDay } from "./profile";
import type { GameRow, Goal, PlayerStats } from "./types";

type Game = PlayerStats["timeline"][number];
type Rating = PlayerStats["summary"]["ratings"][number];

const DAYS = 7;
const FEWEST = 3; // analysed games in each week before comparing them

export interface Week {
  days: { day: string; games: Game[] }[]; // the last seven, today last
  games: Game[];
  rating: { time_class: Game["time_class"]; change: number } | null; // of the class most played
  accuracy: { now: number; before: number | null } | null;
  best: Game | null; // the most accurate one
}

/** The last seven days of games (`timeline` oldest first). */
export function weekSummary(timeline: Game[], now: Date): Week {
  const back = (days: number) =>
    localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12).toISOString())!;
  const between = (from: string, to: string) =>
    timeline.filter((g) => {
      const day = localDay(g.played_at);
      return day !== null && day >= from && day <= to;
    });
  const first = back(DAYS - 1);
  const games = between(first, back(0));
  const analysed = games.filter((g) => g.accuracy !== null);
  const before = between(back(2 * DAYS - 1), back(DAYS)).filter((g) => g.accuracy !== null);
  const compared = analysed.length >= FEWEST && before.length >= FEWEST;
  return {
    days: Array.from({ length: DAYS }, (_, i) => back(DAYS - 1 - i)).map((day) => ({
      day,
      games: games.filter((g) => localDay(g.played_at) === day),
    })),
    games,
    rating: ratingChange(timeline, games, first),
    accuracy: analysed.length ? { now: average(analysed), before: compared ? average(before) : null } : null,
    best: analysed.length > 1 ? analysed.reduce((a, b) => (b.accuracy! > a.accuracy! ? b : a)) : null,
  };
}

/** From the last rating before the week to the last one in it, for the class most played. */
function ratingChange(timeline: Game[], week: Game[], first: string): Week["rating"] {
  const counts = new Map<Game["time_class"], number>();
  for (const g of week) if (g.rating !== null) counts.set(g.time_class, (counts.get(g.time_class) ?? 0) + 1);
  const [main] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!main) return null;
  const rated = (games: Game[]) => games.filter((g) => g.time_class === main && g.rating !== null);
  const before = rated(timeline).filter((g) => (localDay(g.played_at) ?? "9999") < first).at(-1);
  return before ? { time_class: main, change: rated(week).at(-1)!.rating! - before.rating! } : null;
}

const average = (games: Game[]) => games.reduce((sum, g) => sum + g.accuracy!, 0) / games.length;

// --- the rating to reach --------------------------------------------------------------------

/** The next round figure, far enough to take some games. */
export const suggestedGoal = (rating: number) => Math.ceil((rating + 25) / 50) * 50;

export interface GoalProgress {
  now: number;
  missing: number;
  share: number; // 0-1, of the way from where it was chosen
  reached: boolean; // also if the rating went down afterwards
}

export function goalProgress(goal: Goal, ratings: Rating[], timeline: Game[]): GoalProgress {
  const now = ratings.find((r) => r.time_class === goal.time_class)?.latest ?? goal.start;
  const since = Date.parse(goal.set_at);
  const reached =
    now >= goal.rating ||
    timeline.some(
      (g) =>
        g.time_class === goal.time_class &&
        (g.rating ?? 0) >= goal.rating &&
        g.played_at !== null &&
        Date.parse(g.played_at) > since,
    );
  const share = (now - goal.start) / (goal.rating - goal.start);
  return { now, missing: Math.max(0, goal.rating - now), share: reached ? 1 : Math.min(1, Math.max(0, share)), reached };
}

const WINS = 30;
const FEWEST_WINS = 5;

/** What a win usually gives: the middle one of the latest wins; null without enough of them. */
export function pointsPerWin(games: GameRow[], timeClass: Game["time_class"], classOf: (g: GameRow) => string | null) {
  const gains = games
    .filter((g) => g.user_result === "win" && (g.rating_change ?? 0) > 0 && classOf(g) === timeClass)
    .sort((a, b) => b.sort_date.localeCompare(a.sort_date))
    .slice(0, WINS)
    .map((g) => g.rating_change!)
    .sort((a, b) => a - b);
  return gains.length < FEWEST_WINS ? null : gains[Math.floor(gains.length / 2)]!;
}
