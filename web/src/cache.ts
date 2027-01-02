import { forget, forgetAll, type Kept, keep, readKept } from "./store";

/**
 * What the pages have already loaded, kept while the app is open: going back to a section
 * shows it at once, and the server is asked again behind it.
 */
interface Entry {
  value?: unknown;
  asked: number; // only the answer to the newest question is kept
  load: () => Promise<unknown>;
}

const BUILD = import.meta.url; // carries a hash that changes with each version of the page
const DAILY = "today:";
let keeping = false;

const today = () => new Date().toDateString();

const entries = new Map<string, Entry>();

export function cached<T>(key: string): T | null {
  return (entries.get(key)?.value as T | undefined) ?? null;
}

/** Asks the server and remembers the answer. */
export async function fetchCached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const entry = entries.get(key) ?? { asked: 0, load };
  entries.set(key, entry);
  entry.load = load;
  const mine = ++entry.asked;
  const value = await load();
  if (entry.asked === mine && entries.get(key) === entry) {
    entry.value = value;
    if (keeping) void keep(key, { value, build: BUILD, day: today() });
  }
  return value;
}

/** Drops the answers under a prefix, no longer true, and asks for them again for the next visit. */
export function refreshCached(prefix: string) {
  for (const [key, entry] of entries) {
    if (!key.startsWith(prefix)) continue;
    entry.value = undefined;
    if (keeping) void forget(key);
    fetchCached(key, entry.load).catch(() => undefined); // the page will ask and show the error
  }
}

/** Another person signed in: nothing of the previous one may stay. */
export function clearCache() {
  entries.clear();
}

/** What was kept the last time and can still be shown. */
export const stillGood = ([key, kept]: [string, Kept]) =>
  kept.build === BUILD && (!key.startsWith(DAILY) || kept.day === today());

/**
 * From now on answers are also kept in this browser, and those of the last time are shown until
 * the new ones arrive. Never with accounts: the computer may be someone else's.
 */
export async function keepAnswers(allowed: boolean): Promise<void> {
  keeping = allowed;
  if (!allowed) return forgetAll();
  for (const [key, { value }] of (await readKept()).filter(stillGood)) {
    if (!entries.has(key)) entries.set(key, { value, asked: 0, load: () => Promise.resolve(value) });
  }
}

/** Forgets what was kept of players who are no longer here. */
export async function keepOnly(keys: string[]): Promise<void> {
  if (!keeping) return;
  for (const [key] of await readKept()) if (!keys.includes(key)) void forget(key);
}
