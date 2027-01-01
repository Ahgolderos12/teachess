/** When to tell the player what to learn from the game they have just finished. */
import type { LatestLesson } from "./types";

const SEEN_KEY = "teachess.lesson.seen"; // the last game whose lesson was closed or opened
const FRESH_MS = 24 * 60 * 60 * 1000;

/** Only the last game, and only if it has just been played: an old one is no news. */
export function isNews(latest: LatestLesson | null, seen: number | null, now: Date): boolean {
  const played = latest?.game?.played_at;
  if (!latest?.game || !latest.lesson || !played || latest.game.id === seen) return false;
  // With only the day, it counts until that day ends.
  const end = new Date(played.length === 10 ? `${played}T23:59:59` : played).getTime();
  return now.getTime() - end < FRESH_MS;
}

export function readSeen(): number | null {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) || null;
  } catch {
    return null;
  }
}

export function saveSeen(gameId: number) {
  try {
    localStorage.setItem(SEEN_KEY, String(gameId));
  } catch {
    // Private windows may refuse storage: it lasts until the page is closed.
  }
}
