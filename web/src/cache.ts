/**
 * What the pages have already loaded, kept while the app is open: going back to a section
 * shows it at once, and the server is asked again behind it.
 */
interface Entry {
  value?: unknown;
  asked: number; // only the answer to the newest question is kept
  load: () => Promise<unknown>;
}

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
  if (entry.asked === mine && entries.get(key) === entry) entry.value = value;
  return value;
}

/** Drops the answers under a prefix, no longer true, and asks for them again for the next visit. */
export function refreshCached(prefix: string) {
  for (const [key, entry] of entries) {
    if (!key.startsWith(prefix)) continue;
    entry.value = undefined;
    fetchCached(key, entry.load).catch(() => undefined); // the page will ask and show the error
  }
}

/** Another person signed in: nothing of the previous one may stay. */
export function clearCache() {
  entries.clear();
}
