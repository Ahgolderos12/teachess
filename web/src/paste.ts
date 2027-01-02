/** Bringing a game as soon as it ends: what the player has copied and what is being waited for. */

const WAITING_KEY = "teachess.waiting";
export const WAIT_MS = 60 * 60 * 1000; // Chess.com has always published a game before that

/** The link of a game that Chess.com has not listed yet. */
export interface Waiting {
  number: string;
  since: number;
}

/** Whether a text pasted anywhere is a game, to leave alone everything else. */
export function looksLikeGame(text: string): boolean {
  return /^\s*\[\w+ "/m.test(text) || /\bchess\.com\/\S*game\/\S*\d/i.test(text);
}

export const linkOf = ({ number }: Waiting) => `https://www.chess.com/game/${number}`;

export const gaveUp = ({ since }: Waiting, now: number) => now - since > WAIT_MS;

export function readWaiting(): Waiting | null {
  try {
    const saved = JSON.parse(localStorage.getItem(WAITING_KEY) ?? "null") as Waiting | null;
    return saved && /^\d+$/.test(saved.number) && Number.isFinite(saved.since) ? saved : null;
  } catch {
    return null;
  }
}

export function saveWaiting(waiting: Waiting | null) {
  try {
    if (waiting) localStorage.setItem(WAITING_KEY, JSON.stringify(waiting));
    else localStorage.removeItem(WAITING_KEY);
  } catch {
    // Private windows may refuse storage: it lasts until the page is closed.
  }
}
