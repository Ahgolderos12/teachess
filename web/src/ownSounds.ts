/**
 * Sound files the player loads in Settings, one per action. They stay in this browser (IndexedDB):
 * nothing is uploaded, and they are not part of the copy of the data.
 */
export const ACTIONS = ["move", "capture", "castle", "check", "promote", "end"] as const;
export type Action = (typeof ACTIONS)[number];
export interface OwnSound {
  name: string; // of the file
  data: ArrayBuffer;
}

/** Usual names of each action, best first. Chess sites call them alike. */
const NAMES: Record<Action, string[]> = {
  move: ["move", "moveself", "moveopponent"],
  capture: ["capture", "take"],
  castle: ["castle", "castling", "enroque"],
  check: ["check", "movecheck"],
  promote: ["promote", "promotion"],
  end: ["gameend", "end", "gameover", "checkmate"],
};

/** "move-self (1).MP3" -> "moveself" */
const plain = (file: string) =>
  file
    .toLowerCase()
    .replace(/\.[^.]*$/, "")
    .replace(/\(\d+\)/g, "")
    .replace(/[^a-z]/g, "");

/** Which file goes with each action, by its name, and the files that go with none. */
export function matchFiles(names: string[]): { found: Map<Action, number>; left: number[] } {
  const clean = names.map(plain);
  const found = new Map<Action, number>();
  for (const action of ACTIONS) {
    const index = NAMES[action].map((name) => clean.indexOf(name)).find((at) => at >= 0);
    if (index !== undefined) found.set(action, index);
  }
  const used = new Set(found.values());
  return { found, left: names.map((_, i) => i).filter((i) => !used.has(i)) };
}

let own: ReadonlyMap<Action, OwnSound> = new Map();
const listeners = new Set<(changed: Action[]) => void>();

export const ownSounds = () => own;

export function onOwnSounds(listener: (changed: Action[]) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const STORE = "sounds";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("teachess-sounds", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Runs one transaction and waits until it is on disk. */
async function transact(mode: IDBTransactionMode, work: (store: IDBObjectStore) => void) {
  const database = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

let reading: Promise<void> | null = null;

/** Reads what was saved, once. Without storage, as in some private windows, there is nothing. */
export function readOwnSounds(): Promise<void> {
  reading ??= (async () => {
    const saved = new Map<Action, OwnSound>();
    try {
      await transact("readonly", (store) => {
        for (const action of ACTIONS) {
          const request = store.get(action);
          request.onsuccess = () => request.result && saved.set(action, request.result as OwnSound);
        }
      });
    } catch {
      return;
    }
    if (saved.size) update(saved, [...saved.keys()]);
  })();
  return reading;
}

function update(next: ReadonlyMap<Action, OwnSound>, changed: Action[]) {
  own = next;
  for (const listener of listeners) listener(changed);
}

export async function saveOwnSounds(sounds: ReadonlyMap<Action, OwnSound>) {
  await readOwnSounds();
  await transact("readwrite", (store) => sounds.forEach((sound, action) => store.put(sound, action)));
  update(new Map([...own, ...sounds]), [...sounds.keys()]);
}

/** Back to the sounds of Teachess, for these actions. */
export async function removeOwnSounds(actions: readonly Action[]) {
  await readOwnSounds();
  await transact("readwrite", (store) => actions.forEach((action) => store.delete(action)));
  update(new Map([...own].filter(([action]) => !actions.includes(action))), [...actions]);
}
